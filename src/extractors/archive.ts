import { requireExtractionContext } from "../context";
import {
  decodeGzipEntries,
  isZipData,
  untarEntries,
  unzipEntries,
} from "../archive/containers";
import {
  GZIP_FILE_EXTENSIONS,
  TAR_FILE_EXTENSIONS,
  inferExtensionFromInput,
  inferNameFromInput,
} from "../formats";
import { normalizeWhitespace } from "../text";
import {
  type ArchiveEntry,
  type ArchiveExpander,
  type ExtractionContext,
  type ExtractionInput,
  type ExtractorRegistryLike,
  type FileExtractor,
} from "../types";
import { archiveExtractorSupports } from "./supports";
import { basename } from "node:path";

export const createBuiltinArchiveExpander = (): ArchiveExpander => ({
  name: "builtin_archive",
  expand: (input) => {
    const extension = inferExtensionFromInput(input);
    if (isZipData(input.data) || extension === ".zip") {
      return {
        entries: unzipEntries(input.data),
        metadata: { archiveType: "zip" },
      };
    }

    if (TAR_FILE_EXTENSIONS.has(extension)) {
      return {
        entries: untarEntries(input.data),
        metadata: { archiveType: "tar" },
      };
    }

    if (GZIP_FILE_EXTENSIONS.has(extension)) {
      return {
        entries: decodeGzipEntries(input.data, input),
        metadata: {
          archiveType:
            extension === ".tgz" ||
            (input.name ?? input.path ?? "").toLowerCase().endsWith(".tar.gz")
              ? "tgz"
              : "gzip",
        },
      };
    }

    throw new Error(
      `Builtin archive expander does not support ${inferNameFromInput(input)}`,
    );
  },
});

const expandArchiveEntry = async (
  extractDocuments: ExtractionContext["extractDocuments"],
  entry: ArchiveEntry,
  archiveInput: ExtractionInput,
  extractors?: FileExtractor[],
  registry?: ExtractorRegistryLike,
) => {
  const parentArchiveLineage = Array.isArray(
    archiveInput.metadata?.archiveLineage,
  )
    ? archiveInput.metadata.archiveLineage.filter(
        (value): value is string =>
          typeof value === "string" && value.trim().length > 0,
      )
    : [];
  const entryArchiveLineage = entry.path
    .split(/[\\/]/)
    .map((segment) => normalizeWhitespace(segment))
    .filter(Boolean);
  const archiveLineage = [...parentArchiveLineage, ...entryArchiveLineage];
  const parentArchivePath =
    typeof archiveInput.metadata?.archivePath === "string" &&
    archiveInput.metadata.archivePath.trim().length > 0
      ? archiveInput.metadata.archivePath.trim()
      : undefined;
  const archiveFullPath = parentArchivePath
    ? `${parentArchivePath}!${entry.path}`
    : entry.path;
  const archiveRootName =
    (typeof archiveInput.metadata?.archiveRootName === "string" &&
    archiveInput.metadata.archiveRootName.trim().length > 0
      ? archiveInput.metadata.archiveRootName.trim()
      : undefined) ??
    archiveInput.name ??
    archiveInput.path?.split(/[/\\]/).pop() ??
    archiveInput.source;
  const archiveRootSource =
    (typeof archiveInput.metadata?.archiveRootSource === "string" &&
    archiveInput.metadata.archiveRootSource.trim().length > 0
      ? archiveInput.metadata.archiveRootSource.trim()
      : undefined) ??
    archiveInput.source ??
    archiveInput.path ??
    archiveInput.name;
  const documents = await extractDocuments(
    {
      contentType: entry.contentType,
      data: entry.data,
      extractorRegistry: archiveInput.extractorRegistry,
      format: entry.format,
      metadata: {
        ...(archiveInput.metadata ?? {}),
        ...(entry.metadata ?? {}),
        archiveEntryName: basename(entry.path),
        archiveParentName:
          archiveInput.name ??
          archiveInput.path?.split(/[/\\]/).pop() ??
          archiveInput.source,
        archiveParentSource:
          archiveInput.source ?? archiveInput.path ?? archiveInput.name,
        archiveContainerPath: parentArchivePath,
        archiveDepth: archiveLineage.length,
        archiveFullPath,
        archiveLineage,
        archivePath: entry.path,
        archiveRootName,
        archiveRootSource,
        archiveNestedDepth: parentArchiveLineage.length + 1,
        fileKind: "archive_entry",
      },
      name: basename(entry.path),
      source:
        archiveInput.source && !archiveInput.source.startsWith("http")
          ? `${archiveInput.source}#${entry.path}`
          : entry.path,
      title: basename(entry.path),
    },
    extractors,
    registry,
  );

  return documents;
};

export const createArchiveFileExtractor = (
  expander: ArchiveExpander,
  options: {
    entryExtractors?: FileExtractor[];
  } = {},
): FileExtractor => ({
  name: `absolute_archive:${expander.name}`,
  supports: archiveExtractorSupports,
  extract: async (input, context) => {
    const { defaultExtractors, extractDocuments } = requireExtractionContext(
      context,
      `absolute_archive:${expander.name}`,
    );
    const expanded = await expander.expand(input);
    const documents = await Promise.all(
      expanded.entries.map((entry) =>
        expandArchiveEntry(
          extractDocuments,
          entry,
          input,
          options.entryExtractors ?? defaultExtractors,
        ),
      ),
    );

    return documents.flat().map((document) => ({
      ...document,
      metadata: {
        ...(expanded.metadata ?? {}),
        ...(document.metadata ?? {}),
        fileKind: "archive",
      },
    }));
  },
});
