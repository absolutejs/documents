import { decodeUtf8, readUInt16LE, readUInt32LE } from "../binary";
import { inferNameFromInput } from "../formats";
import { type ArchiveEntry, type ExtractionInput } from "../types";
import { gunzipSync, inflateRawSync } from "node:zlib";

export const isZipData = (data: Uint8Array) =>
  data.length >= 4 &&
  data[0] === 0x50 &&
  data[1] === 0x4b &&
  data[2] === 0x03 &&
  data[3] === 0x04;

// Resolve central-directory offsets rather than scanning compressed bytes for
// header-like signatures. Retain support for local-header-only archive inputs.
const zipDirectory = (
  data: Uint8Array,
): { offset: number; size: number }[] | undefined => {
  for (
    let end = data.length - 22;
    end >= Math.max(0, data.length - 22 - 65535);
    end--
  ) {
    if (
      readUInt32LE(data, end) !== 0x06054b50 ||
      end + 22 + readUInt16LE(data, end + 20) !== data.length
    )
      continue;
    const count = readUInt16LE(data, end + 10);
    const size = readUInt32LE(data, end + 12);
    let cursor = readUInt32LE(data, end + 16);
    if (count === 0xffff || cursor === 0xffffffff || size === 0xffffffff)
      throw new Error("ZIP64 archives are unsupported");
    if (
      readUInt16LE(data, end + 4) ||
      readUInt16LE(data, end + 6) ||
      readUInt16LE(data, end + 8) !== count
    )
      throw new Error("Multi-disk ZIP archives are unsupported");
    const limit = cursor + size;
    if (limit > end) throw new Error("Truncated ZIP central directory");
    const result: { offset: number; size: number }[] = [];
    for (let index = 0; index < count; index++) {
      if (cursor + 46 > limit || readUInt32LE(data, cursor) !== 0x02014b50)
        throw new Error("Invalid ZIP central directory");
      const offset = readUInt32LE(data, cursor + 42);
      const compressedSize = readUInt32LE(data, cursor + 20);
      if (offset === 0xffffffff || compressedSize === 0xffffffff)
        throw new Error("ZIP64 entries are unsupported");
      if (
        offset + 30 > data.length ||
        readUInt32LE(data, offset) !== 0x04034b50
      )
        throw new Error("Invalid ZIP local header offset");
      result.push({ offset, size: compressedSize });
      cursor +=
        46 +
        readUInt16LE(data, cursor + 28) +
        readUInt16LE(data, cursor + 30) +
        readUInt16LE(data, cursor + 32);
      if (cursor > limit) throw new Error("Truncated ZIP directory entry");
    }
    return result;
  }
  return undefined;
};

export const unzipEntries = (data: Uint8Array): ArchiveEntry[] => {
  const entries: ArchiveEntry[] = [];
  // Streaming ZIP writers leave sizes zero in local headers and append data
  // descriptors. The central directory is authoritative for those entries.
  const directory = zipDirectory(data);
  let entryIndex = 0;
  let offset = directory?.[0]?.offset ?? 0;

  while (offset + 30 <= data.length) {
    const signature = readUInt32LE(data, offset);
    if (signature !== 0x04034b50) {
      break;
    }

    const compressionMethod = readUInt16LE(data, offset + 8);
    const flags = readUInt16LE(data, offset + 6);
    if (flags & 1) throw new Error("Encrypted ZIP entries are unsupported");
    if (flags & 8 && !directory)
      throw new Error("ZIP data descriptor requires a central directory");
    const compressedSize =
      directory?.[entryIndex]?.size ?? readUInt32LE(data, offset + 18);
    const fileNameLength = readUInt16LE(data, offset + 26);
    const extraFieldLength = readUInt16LE(data, offset + 28);
    const fileNameStart = offset + 30;
    const fileNameEnd = fileNameStart + fileNameLength;
    const fileName = decodeUtf8(data.subarray(fileNameStart, fileNameEnd));
    const dataStart = fileNameEnd + extraFieldLength;
    const dataEnd = dataStart + compressedSize;
    if (
      fileNameEnd > data.length ||
      dataStart > data.length ||
      dataEnd > data.length
    )
      throw new Error("Truncated ZIP entry");
    const raw = data.subarray(dataStart, dataEnd);
    let entryData: Uint8Array;

    if (compressionMethod === 0) {
      entryData = raw;
    } else if (compressionMethod === 8) {
      entryData = inflateRawSync(Buffer.from(raw));
    } else {
      throw new Error(
        `Unsupported ZIP compression method ${compressionMethod} for ${fileName}`,
      );
    }

    if (!fileName.endsWith("/")) {
      entries.push({
        data: entryData,
        path: fileName,
      });
    }

    if (directory) {
      entryIndex += 1;
      if (entryIndex === directory.length) break;
      offset = directory[entryIndex]!.offset;
    } else offset = dataEnd;
  }

  return entries;
};

export const untarEntries = (data: Uint8Array): ArchiveEntry[] => {
  const entries: ArchiveEntry[] = [];
  let offset = 0;

  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      break;
    }

    const name = decodeUtf8(header.subarray(0, 100)).replace(/\0.*$/, "");
    const sizeText = decodeUtf8(header.subarray(124, 136))
      .replace(/\0.*$/, "")
      .trim();
    const size = sizeText ? parseInt(sizeText, 8) : 0;
    const typeFlag = header[156];
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;

    if (typeFlag !== 53 && typeFlag !== 0 && typeFlag !== 48) {
      offset = dataStart + Math.ceil(size / 512) * 512;
      continue;
    }

    if (name) {
      entries.push({
        data: data.subarray(dataStart, dataEnd),
        path: name,
      });
    }

    offset = dataStart + Math.ceil(size / 512) * 512;
  }

  return entries;
};

export const decodeGzipEntries = (
  data: Uint8Array,
  input: ExtractionInput,
): ArchiveEntry[] => {
  const ungzipped = gunzipSync(Buffer.from(data));
  const sourceName = inferNameFromInput(input);
  const stripped = sourceName.replace(/\.t?gz$/i, "").replace(/\.gz$/i, "");

  if (
    sourceName.toLowerCase().endsWith(".tgz") ||
    sourceName.toLowerCase().endsWith(".tar.gz")
  ) {
    return untarEntries(ungzipped);
  }

  return [
    {
      data: ungzipped,
      path: stripped || "archive-entry",
    },
  ];
};
