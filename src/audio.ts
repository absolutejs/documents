import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boundedTool } from "./boundedTool";

export type AudioLimits = {
  maxFileBytes: number;
  maxSeconds: number;
  signal?: AbortSignal;
};
export function validateAudioLimits({ maxFileBytes, maxSeconds }: AudioLimits) {
  if (
    !Number.isSafeInteger(maxFileBytes) ||
    maxFileBytes < 1 ||
    maxFileBytes > 32 * 1024 * 1024 ||
    !Number.isSafeInteger(maxSeconds) ||
    maxSeconds < 1 ||
    maxSeconds > 600
  )
    throw RangeError("Explicit byte and duration limits required");
}
// Canonical mono s16le at 16 kHz. Duration comes from actual samples.
export function audioChunks(pcm: Uint8Array) {
  const stride = 32000 * 60;
  if (
    !(pcm instanceof Uint8Array) ||
    !pcm.length ||
    pcm.length % 2 ||
    pcm.length > 32000 * 600
  )
    throw Error("Invalid PCM");
  return Array.from({ length: Math.ceil(pcm.length / stride) }, (_, index) => {
    const start = index * stride;
    const data = pcm.subarray(start, start + stride);
    const wav = Buffer.alloc(44 + data.length);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(data.length, 40);
    wav.set(data, 44);
    return {
      wav,
      startMs: start / 32,
      endMs: (start + data.length) / 32,
      samples: data.length / 2,
    };
  });
}
export async function prepareAudio(bytes: Uint8Array, options: AudioLimits) {
  const limits = { ...options };
  validateAudioLimits(limits);
  if (
    !(bytes instanceof Uint8Array) ||
    !bytes.length ||
    bytes.length > limits.maxFileBytes
  )
    throw Error("Media exceeds input limits");
  limits.signal?.throwIfAborted();
  const snapshot = new Uint8Array(bytes);
  const dir = await mkdtemp(join(tmpdir(), "abs-audio-"));
  try {
    const file = join(dir, "upload");
    await writeFile(file, snapshot, { mode: 0o600, flag: "wx" });
    const run = boundedTool({
      signal: limits.signal,
      executableDirectory: "/usr/bin",
    });
    const flags = [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "wav,mp3,flac,ogg,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,aac",
      "-threads",
      "1",
    ];
    const info = await run(
      "ffprobe",
      [
        ...flags,
        "-select_streams",
        "a",
        "-show_entries",
        "stream=index,channels",
        "-of",
        "json",
        file,
      ],
      65536,
    );
    const { streams } = JSON.parse(info.toString());
    if (
      !Array.isArray(streams) ||
      streams.length !== 1 ||
      ![1, 2].includes(streams[0]?.channels)
    )
      throw Error("Expected one mono or stereo audio track");
    const pcm = await run(
      "ffmpeg",
      [
        "-nostdin",
        "-xerror",
        ...flags,
        "-i",
        file,
        "-map",
        "0:a:0",
        "-vn",
        "-sn",
        "-dn",
        "-map_metadata",
        "-1",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-threads",
        "1",
        "-f",
        "s16le",
        "pipe:1",
      ],
      limits.maxSeconds * 32000,
    );
    return audioChunks(pcm);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
