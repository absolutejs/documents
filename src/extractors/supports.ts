import { decodeUtf8 } from "../binary";
import { isLikelyRawEmailData, parseMaildirMetadata } from "../email/maildir";
import {
  ARCHIVE_FILE_EXTENSIONS,
  AUDIO_FILE_EXTENSIONS,
  EMAIL_FILE_EXTENSIONS,
  EPUB_FILE_EXTENSIONS,
  IMAGE_FILE_EXTENSIONS,
  LEGACY_DOCUMENT_FILE_EXTENSIONS,
  MAILBOX_CONTAINER_FILE_EXTENSIONS,
  OFFICE_FILE_EXTENSIONS,
  mediaTypeOf,
  PDF_FILE_EXTENSIONS,
  TEXT_FILE_EXTENSIONS,
  VIDEO_FILE_EXTENSIONS,
  inferExtensionFromInput,
  isLikelyTextData,
  officeExtension,
} from "../formats";
import { type ExtractionInput } from "../types";

export const textExtractorSupports = (input: ExtractionInput) => {
  // URL format inference may default to text for an opaque signed URL. That
  // default must never authorize decoding an image/archive/media payload.
  const mediaType = mediaTypeOf(input.contentType);
  if (
    /^(image|audio|video)\//u.test(mediaType) ||
    [
      "application/pdf",
      "application/zip",
      "application/gzip",
      "application/postscript",
      "application/vnd.ms-office",
    ].includes(mediaType) ||
    mediaType.startsWith("application/vnd.openxmlformats-officedocument.") ||
    !isLikelyTextData(input.data)
  )
    return false;
  if (input.format) {
    return true;
  }

  const contentType = (input.contentType ?? "").toLowerCase();
  if (
    contentType.startsWith("text/") ||
    contentType.includes("json") ||
    contentType.includes("xml") ||
    contentType.includes("yaml") ||
    contentType.includes("javascript")
  ) {
    return true;
  }

  if (TEXT_FILE_EXTENSIONS.has(inferExtensionFromInput(input))) {
    return true;
  }

  return isLikelyTextData(input.data);
};

export const pdfExtractorSupports = (input: ExtractionInput) =>
  mediaTypeOf(input.contentType) === "application/pdf" ||
  [
    input.path,
    input.name,
    input.path || input.name ? undefined : input.source,
  ].some(
    (value) =>
      value !== undefined &&
      PDF_FILE_EXTENSIONS.has(
        inferExtensionFromInput({ name: value.split(/[?#]/u, 1)[0]! }),
      ),
  );

export const mediaExtractorSupports = (input: ExtractionInput) => {
  const contentType = (input.contentType ?? "").toLowerCase();
  if (contentType.startsWith("audio/") || contentType.startsWith("video/")) {
    return true;
  }

  const extension = inferExtensionFromInput(input);

  return (
    AUDIO_FILE_EXTENSIONS.has(extension) || VIDEO_FILE_EXTENSIONS.has(extension)
  );
};

export const officeExtractorSupports = (input: ExtractionInput) => {
  const extension = officeExtension(input);

  return OFFICE_FILE_EXTENSIONS.has(extension);
};

export const legacyExtractorSupports = (input: ExtractionInput) =>
  LEGACY_DOCUMENT_FILE_EXTENSIONS.has(inferExtensionFromInput(input));

export const epubExtractorSupports = (input: ExtractionInput) =>
  EPUB_FILE_EXTENSIONS.has(inferExtensionFromInput(input));

export const emailExtractorSupports = (input: ExtractionInput) => {
  const contentType = (input.contentType ?? "").toLowerCase();
  if (
    contentType.includes("message/rfc822") ||
    contentType.includes("application/eml") ||
    contentType.includes("application/emlx") ||
    contentType.includes("application/x-emlx") ||
    contentType.includes("application/mbox") ||
    contentType.includes("application/x-mbox")
  ) {
    return true;
  }

  const extension = inferExtensionFromInput(input);
  if (EMAIL_FILE_EXTENSIONS.has(extension)) {
    return true;
  }

  if (
    parseMaildirMetadata(input.source ?? input.path ?? input.name) &&
    isLikelyRawEmailData(decodeUtf8(input.data))
  ) {
    return true;
  }

  return false;
};

export const mailboxContainerExtractorSupports = (input: ExtractionInput) => {
  const extension = inferExtensionFromInput(input);
  return MAILBOX_CONTAINER_FILE_EXTENSIONS.has(extension);
};

export const imageExtractorSupports = (input: ExtractionInput) => {
  const contentType = (input.contentType ?? "").toLowerCase();
  if (contentType.startsWith("image/")) {
    return true;
  }

  return IMAGE_FILE_EXTENSIONS.has(inferExtensionFromInput(input));
};

export const archiveExtractorSupports = (input: ExtractionInput) => {
  const contentType = (input.contentType ?? "").toLowerCase();
  if (
    contentType.includes("zip") ||
    contentType.includes("tar") ||
    contentType.includes("gzip") ||
    contentType.includes("x-gzip")
  ) {
    return true;
  }

  return ARCHIVE_FILE_EXTENSIONS.has(inferExtensionFromInput(input));
};
