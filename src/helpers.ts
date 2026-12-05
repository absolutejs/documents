/* Lower-level pieces for packages that build on documents (rag's chunker
 * reuses these to keep a document's structure). Not needed to read files. */
export { reconcileLoadedEmailThreads } from "./email/threads";
export type { EmailBodySection } from "./email/body";
export { parseMaildirMetadata } from "./email/maildir";
export {
  decodeUploadContent,
  inferFormatFromContentType,
  inferFormatFromName,
  inferFormatFromUrl,
} from "./formats";
export { extractMainHtmlContent, stripHtml, stripHtmlTags } from "./html";
export { documentIdentity, slugify } from "./identity";
export { extractPDFFigureLabel, inferPDFBlockHeading } from "./pdf/native";
export type { PDFNativeStructureBlockEntry } from "./pdf/native";
export type {
  SpreadsheetTableColumnRange,
  SpreadsheetTableHeaders,
} from "./office/spreadsheet";
export {
  DEFAULT_FILE_EXTRACTORS,
  extractDocuments,
  getFirstExtractedDocument,
} from "./registry";
export { normalizeWhitespace } from "./text";
