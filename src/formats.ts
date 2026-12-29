import { type DocumentUpload } from "./types";
import { extname } from "node:path";

export const DEFAULT_BINARY_NAME = "document";

export const TEXT_FILE_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".mdx",
  ".html",
  ".htm",
  ".json",
  ".jsonl",
  ".ndjson",
  ".csv",
  ".tsv",
  ".xml",
  ".yaml",
  ".yml",
  ".log",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
]);

const OFFICE_MIME_EXTENSIONS: Record<string, string> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    ".docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    ".pptx",
  "application/vnd.oasis.opendocument.text": ".odt",
  "application/vnd.oasis.opendocument.spreadsheet": ".ods",
  "application/vnd.oasis.opendocument.presentation": ".odp",
};

export const officeExtension = (input: {
  contentType?: string;
  path?: string;
  name?: string;
  source?: string;
}) =>
  OFFICE_MIME_EXTENSIONS[
    (input.contentType ?? "").split(";", 1)[0]!.trim().toLowerCase()
  ] ?? inferExtensionFromInput(input);

export const OFFICE_FILE_EXTENSIONS = new Set([
  ".docx",
  ".xlsx",
  ".pptx",
  ".odt",
  ".ods",
  ".odp",
]);

export const LEGACY_DOCUMENT_FILE_EXTENSIONS = new Set([
  ".rtf",
  ".doc",
  ".xls",
  ".ppt",
  ".msg",
]);

export const MAILBOX_CONTAINER_FILE_EXTENSIONS = new Set([".pst", ".ost"]);

export const EMAIL_FILE_EXTENSIONS = new Set([
  ".eml",
  ".emlx",
  ".mbox",
  ".mbx",
]);

export const EPUB_FILE_EXTENSIONS = new Set([".epub"]);

export const PDF_FILE_EXTENSIONS = new Set([".pdf"]);

export const AUDIO_FILE_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".m4a",
  ".aac",
  ".flac",
  ".ogg",
  ".opus",
]);

export const VIDEO_FILE_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".mkv",
  ".webm",
  ".avi",
  ".m4v",
]);

export const IMAGE_FILE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".tiff",
  ".tif",
  ".bmp",
  ".gif",
  ".heic",
]);

export const ARCHIVE_FILE_EXTENSIONS = new Set([
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
]);

export const TAR_FILE_EXTENSIONS = new Set([".tar"]);

export const GZIP_FILE_EXTENSIONS = new Set([".gz", ".tgz"]);

const inferFormatFromPath = (path: string) => {
  const extension = extname(path).toLowerCase();
  if (extension === ".jsonl" || extension === ".ndjson") {
    return "jsonl";
  }
  if (extension === ".xml") {
    return "xml";
  }
  if (extension === ".yaml" || extension === ".yml") {
    return "yaml";
  }
  if (extension === ".csv") {
    return "csv";
  }
  if (extension === ".tsv") {
    return "tsv";
  }
  if (extension === ".md" || extension === ".mdx") {
    return "markdown";
  }
  if (extension === ".html" || extension === ".htm") {
    return "html";
  }

  return "text";
};

export const inferFormatFromUrl = (input: string) => {
  try {
    return inferFormatFromPath(new URL(input).pathname);
  } catch {
    return "text";
  }
};

export const inferFormatFromName = (value: string | undefined) => {
  if (!value) {
    return "text";
  }

  return inferFormatFromPath(value);
};

export const mediaTypeOf = (contentType?: string | null) =>
  (contentType ?? "").split(";", 1)[0]!.trim().toLowerCase();

export const inferFormatFromContentType = (contentType: string | null) => {
  const normalizedType = mediaTypeOf(contentType);
  if (OFFICE_MIME_EXTENSIONS[normalizedType]) return undefined;
  if (normalizedType.includes("html")) {
    return "html";
  }
  if (normalizedType.includes("xml")) {
    return "xml";
  }
  if (normalizedType.includes("yaml") || normalizedType.includes("yml")) {
    return "yaml";
  }
  if (
    normalizedType.includes("text/csv") ||
    normalizedType.includes("application/csv") ||
    normalizedType.includes("comma-separated-values")
  ) {
    return "csv";
  }
  if (
    normalizedType.includes("tab-separated-values") ||
    normalizedType.includes("text/tsv") ||
    normalizedType.includes("text/tab-separated-values")
  ) {
    return "tsv";
  }
  if (
    normalizedType.includes("x-ndjson") ||
    normalizedType.includes("ndjson") ||
    normalizedType.includes("jsonl")
  ) {
    return "jsonl";
  }
  if (normalizedType.includes("text/markdown")) {
    return "markdown";
  }
  if (normalizedType.includes("text/html")) {
    return "html";
  }
  if (
    normalizedType.startsWith("text/") ||
    normalizedType.includes("json") ||
    normalizedType.includes("xml") ||
    normalizedType.includes("yaml")
  ) {
    return "text";
  }

  return undefined;
};

export const decodeUploadContent = (input: DocumentUpload) => {
  if (input.encoding === "base64") {
    return Buffer.from(input.content, "base64");
  }

  return Buffer.from(input.content, "utf8");
};

export const inferNameFromInput = (input: {
  path?: string;
  name?: string;
  source?: string;
  title?: string;
}) =>
  input.name ??
  input.path?.split(/[\\/]/).at(-1) ??
  input.source?.split("/").at(-1) ??
  input.title ??
  DEFAULT_BINARY_NAME;

export const inferExtensionFromInput = (input: {
  path?: string;
  name?: string;
  source?: string;
}) => {
  const candidate = input.path ?? input.name ?? input.source ?? "";

  return extname(candidate).toLowerCase();
};

export const isLikelyTextData = (data: Uint8Array) => {
  if (data.length === 0) {
    return true;
  }

  const sample = data.subarray(0, Math.min(512, data.length));
  let suspicious = 0;
  for (const byte of sample) {
    if (byte === 9 || byte === 10 || byte === 13) {
      continue;
    }

    if (byte < 32 || byte === 127) {
      suspicious += 1;
    }
  }

  return suspicious / sample.length < 0.1;
};
