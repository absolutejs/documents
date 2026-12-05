import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { reconcileLoadedEmailThreads } from "./email/threads";
import {
  decodeUploadContent,
  inferFormatFromContentType,
  inferFormatFromUrl,
} from "./formats";
import { extractDocuments, getFirstExtractedDocument } from "./registry";
import type {
  DocumentContent,
  DocumentUpload,
  ExtractionInput,
  ExtractorRegistryLike,
  FileExtractor,
} from "./types";

/** Which extractors to try, beyond (or instead of) the built-in ones. */
export type ReadOptions = {
  extractors?: FileExtractor[];
  registry?: ExtractorRegistryLike;
};

/** Every document a file holds: one for most files, one per message for a
 *  mailbox, one per entry for an archive. */
export const readDocuments = (
  input: ExtractionInput,
  options: ReadOptions = {},
) =>
  extractDocuments(
    input,
    options.extractors,
    options.registry ?? input.extractorRegistry,
  );

/** The document a file holds (the first, for a file that holds several). */
export const readDocument = async (
  input: ExtractionInput,
  options: ReadOptions = {},
) =>
  getFirstExtractedDocument(
    await readDocuments(input, options),
    "for this file",
  );

/** Read a file from disk. */
export const readDocumentFile = async (
  path: string,
  input: Omit<ExtractionInput, "data" | "path"> = {},
  options: ReadOptions = {},
) => readDocument({ ...input, data: await readFile(path), path }, options);

/** Read uploaded files, linking replies across them into email threads. */
export const readDocumentUploads = async (
  uploads: DocumentUpload[],
  options: ReadOptions = {},
) => {
  const documents: DocumentContent[] = (
    await Promise.all(
      uploads.map((upload) =>
        readDocuments(
          {
            contentType: upload.contentType,
            data: decodeUploadContent(upload),
            format: upload.format,
            metadata: upload.metadata,
            name: upload.name,
            source: upload.source ?? upload.name,
            title: upload.title,
          },
          options,
        ),
      ),
    )
  ).flat();

  return reconcileLoadedEmailThreads(documents);
};

/** A document reader for @absolutejs/search: pass it as `readDocument` and
 *  PDFs, Office files and the rest behind a URL are read too. */
export const readWebDocument = async (input: {
  body: Uint8Array;
  contentType: string;
  url: string;
}) => {
  const document = await readDocument({
    contentType: input.contentType || undefined,
    data: input.body,
    format:
      inferFormatFromContentType(input.contentType || null) ??
      inferFormatFromUrl(input.url),
    name: basename(new URL(input.url).pathname) || undefined,
    source: input.url,
  });

  return { text: document.text, title: document.title ?? null };
};
