/** The text formats a document can be read as. */
export type DocumentFormat =
  | "text"
  | "markdown"
  | "html"
  | "jsonl"
  | "tsv"
  | "csv"
  | "xml"
  | "yaml";

/** Text read from a file, with where it came from. */
export type DocumentContent = {
  text: string;
  id?: string;
  title?: string;
  source?: string;
  format?: DocumentFormat;
  metadata?: Record<string, unknown>;
};

/** A file to read: its bytes, and whatever is known about it. */
export type ExtractionInput = {
  data: Uint8Array;
  path?: string;
  name?: string;
  source?: string;
  title?: string;
  format?: DocumentFormat;
  contentType?: string;
  metadata?: Record<string, unknown>;
  extractorRegistry?: ExtractorRegistryLike;
};

export type ExtractedDocument = DocumentContent & {
  contentType?: string;
  extractor?: string;
};

/**
 * What extractDocuments hands every extractor it runs. An extractor that reads
 * nested files (archive entries, email attachments, mailbox messages) recurses
 * through it, so no extractor imports the registry: the registry builds its
 * default extractors from the extractor modules, and an import back would be a
 * cycle that breaks whichever module loads first.
 */
export type ExtractionContext = {
  defaultExtractors: FileExtractor[];
  extractDocuments: (
    input: ExtractionInput,
    extractors?: FileExtractor[],
    registry?: ExtractorRegistryLike,
  ) => Promise<DocumentContent[]>;
};

export type FileExtractor = {
  name: string;
  supports: (input: ExtractionInput) => boolean | Promise<boolean>;
  extract: (
    input: ExtractionInput,
    context?: ExtractionContext,
  ) =>
    | ExtractedDocument
    | ExtractedDocument[]
    | Promise<ExtractedDocument | ExtractedDocument[]>;
};

export type ExtractorRegistryInput = ExtractionInput & {
  inferredContentType?: string | null;
  inferredExtension?: string | null;
  inferredFormat?: DocumentFormat;
};

export type ExtractorRegistration = {
  extractor: FileExtractor;
  name?: string;
  priority?: number;
  contentTypes?: string[];
  extensions?: string[];
  formats?: DocumentFormat[];
  names?: string[];
  match?: (input: ExtractorRegistryInput) => boolean | Promise<boolean>;
};

export type ExtractorRegistry = {
  registrations: ExtractorRegistration[];
  includeDefaults?: boolean;
  defaultOrder?: "registry_first" | "defaults_first";
};

export type ExtractorRegistryLike = ExtractorRegistry | ExtractorRegistration[];

export type TranscriptSegment = {
  text: string;
  startMs?: number;
  endMs?: number;
  speaker?: string;
  channel?: string;
};

export type TranscriptionResult = {
  text: string;
  title?: string;
  metadata?: Record<string, unknown>;
  segments?: TranscriptSegment[];
};

/** Turns audio or video into text; the host supplies the model. */
export type MediaTranscriber = {
  name: string;
  transcribe: (
    input: ExtractionInput,
  ) => TranscriptionResult | Promise<TranscriptionResult>;
};

export type OCRRegion = {
  text: string;
  confidence?: number;
  page?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

export type OCRResult = {
  text: string;
  title?: string;
  metadata?: Record<string, unknown>;
  confidence?: number;
  regions?: OCRRegion[];
};

/** Reads text from images; the host supplies the model or service. */
export type OCRProvider = {
  name: string;
  extractText: (input: ExtractionInput) => OCRResult | Promise<OCRResult>;
};

export type PDFOCRExtractorOptions = {
  trust: "local";
  provider: OCRProvider;
  alwaysOCR?: boolean;
  minExtractedTextLength?: number;
};

export type ArchiveEntry = {
  data: Uint8Array;
  path: string;
  contentType?: string;
  format?: DocumentFormat;
  metadata?: Record<string, unknown>;
};

export type ArchiveExpansionResult = {
  entries: ArchiveEntry[];
  metadata?: Record<string, unknown>;
};

export type ArchiveExpander = {
  name: string;
  expand: (
    input: ExtractionInput,
  ) => ArchiveExpansionResult | Promise<ArchiveExpansionResult>;
};

/** A file sent as text: base64 or UTF-8 content with its name. */
export type DocumentUpload = {
  name: string;
  content: string;
  contentType?: string;
  encoding?: "base64" | "utf8";
  format?: DocumentFormat;
  source?: string;
  title?: string;
  metadata?: Record<string, unknown>;
};
