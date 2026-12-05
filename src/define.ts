import {
  type ArchiveExpander,
  type ExtractorRegistryLike,
  type FileExtractor,
  type MediaTranscriber,
  type OCRProvider,
} from "./types";

export const createArchiveExpander = (expander: ArchiveExpander) => expander;

export const createFileExtractor = (extractor: FileExtractor) => extractor;

export const createExtractorRegistry = (registry: ExtractorRegistryLike) =>
  registry;

export const createMediaTranscriber = (transcriber: MediaTranscriber) =>
  transcriber;

export const createOCRProvider = (provider: OCRProvider) => provider;
