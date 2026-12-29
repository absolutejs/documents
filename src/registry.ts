import {
  createArchiveFileExtractor,
  createBuiltinArchiveExpander,
} from "./extractors/archive";
import { createEmailExtractor } from "./extractors/email";
import { createEPUBExtractor } from "./extractors/epub";
import { createLegacyDocumentExtractor } from "./extractors/legacy";
import { createMailboxContainerExtractor } from "./extractors/mailbox";
import { createOfficeDocumentExtractor } from "./extractors/office";
import { createPDFFileExtractor } from "./extractors/pdf";
import { createTextFileExtractor } from "./extractors/text";
import {
  inferExtensionFromInput,
  inferFormatFromContentType,
  inferFormatFromName,
  inferNameFromInput,
  mediaTypeOf,
} from "./formats";
import {
  type DocumentContent,
  type ExtractedDocument,
  type ExtractionInput,
  type ExtractorRegistration,
  type ExtractorRegistryInput,
  type ExtractorRegistryLike,
  type FileExtractor,
} from "./types";

export const DEFAULT_FILE_EXTRACTORS = [
  createOfficeDocumentExtractor(),
  createMailboxContainerExtractor(),
  createLegacyDocumentExtractor(),
  createEPUBExtractor(),
  createEmailExtractor(),
  createArchiveFileExtractor(createBuiltinArchiveExpander()),
  createPDFFileExtractor(),
  createTextFileExtractor(),
] satisfies FileExtractor[];

const resolveExtractorRegistry = (
  registry?: ExtractorRegistryLike,
): {
  defaultOrder: "registry_first" | "defaults_first";
  includeDefaults: boolean;
  registrations: ExtractorRegistration[];
} => {
  if (!registry) {
    return {
      defaultOrder: "registry_first",
      includeDefaults: true,
      registrations: [],
    };
  }

  if (Array.isArray(registry)) {
    return {
      defaultOrder: "registry_first",
      includeDefaults: true,
      registrations: registry,
    };
  }

  return {
    defaultOrder: registry.defaultOrder ?? "registry_first",
    includeDefaults: registry.includeDefaults ?? true,
    registrations: registry.registrations,
  };
};

const createExtractorRegistryInput = (
  input: ExtractionInput,
): ExtractorRegistryInput => ({
  ...input,
  inferredContentType: input.contentType ?? null,
  inferredExtension: inferExtensionFromInput(input) || null,
  inferredFormat:
    input.format ??
    inferFormatFromContentType(input.contentType ?? null) ??
    inferFormatFromName(
      input.path ?? input.source ?? input.name ?? input.title,
    ),
});

const registrationMatches = async (
  registration: ExtractorRegistration,
  input: ExtractorRegistryInput,
) => {
  const normalizedContentType = input.inferredContentType?.trim().toLowerCase();
  const mediaType = mediaTypeOf(normalizedContentType);
  const normalizedExtension = input.inferredExtension?.toLowerCase();
  const normalizedName = (
    input.path ??
    input.source ??
    input.name ??
    input.title ??
    ""
  ).toLowerCase();

  if (
    registration.contentTypes?.length &&
    !registration.contentTypes.some((entry) => {
      const expected = entry.trim().toLowerCase();
      return (
        expected === normalizedContentType ||
        (mediaType !== "" && expected === mediaType)
      );
    })
  ) {
    return false;
  }

  if (
    registration.extensions?.length &&
    !registration.extensions.some(
      (entry) => normalizedExtension === entry.toLowerCase(),
    )
  ) {
    return false;
  }

  if (
    registration.formats?.length &&
    (!input.inferredFormat ||
      !registration.formats.includes(input.inferredFormat))
  ) {
    return false;
  }

  if (
    registration.names?.length &&
    !registration.names.some((entry) =>
      normalizedName.includes(entry.toLowerCase()),
    )
  ) {
    return false;
  }

  if (registration.match) {
    return registration.match(input);
  }

  return true;
};

const dedupeExtractors = (extractors: FileExtractor[]) => {
  const seen = new Set<string>();
  const ordered: FileExtractor[] = [];

  for (const extractor of extractors) {
    if (seen.has(extractor.name)) {
      continue;
    }
    seen.add(extractor.name);
    ordered.push(extractor);
  }

  return ordered;
};

type ResolvedFileExtractor = {
  extractor: FileExtractor;
  registryMatchName?: string;
};

const dedupeResolvedExtractors = (extractors: ResolvedFileExtractor[]) => {
  const seen = new Set<string>();
  const ordered: ResolvedFileExtractor[] = [];

  for (const entry of extractors) {
    if (seen.has(entry.extractor.name)) {
      continue;
    }
    seen.add(entry.extractor.name);
    ordered.push(entry);
  }

  return ordered;
};

const resolveFileExtractors = async (
  input: ExtractionInput,
  extractors?: FileExtractor[],
  registry?: ExtractorRegistryLike,
): Promise<ResolvedFileExtractor[]> => {
  const explicit = extractors ?? [];
  const resolvedRegistry = resolveExtractorRegistry(registry);
  const registryInput = createExtractorRegistryInput(input);
  const matchedRegistrations = (
    await Promise.all(
      resolvedRegistry.registrations.map(async (registration) => ({
        matches: await registrationMatches(registration, registryInput),
        priority: registration.priority ?? 0,
        registration,
      })),
    )
  )
    .filter((entry) => entry.matches)
    .sort((left, right) => right.priority - left.priority)
    .map((entry) => ({
      extractor: entry.registration.extractor,
      registryMatchName:
        entry.registration.name ?? entry.registration.extractor.name,
    }));
  const defaults = resolvedRegistry.includeDefaults
    ? DEFAULT_FILE_EXTRACTORS.map((extractor) => ({ extractor }))
    : [];
  const explicitResolved = explicit.map((extractor) => ({ extractor }));

  return dedupeResolvedExtractors(
    resolvedRegistry.defaultOrder === "defaults_first"
      ? [...explicitResolved, ...defaults, ...matchedRegistrations]
      : [...explicitResolved, ...matchedRegistrations, ...defaults],
  );
};

const applyExtractorDefaults = (
  document: ExtractedDocument,
  input: ExtractionInput,
  extractorName: string,
  registryMatchName?: string,
): DocumentContent => {
  // A custom extractor's own fields (rag's per-document chunking) pass through.
  const {
    contentType: _contentType,
    extractor: _extractor,
    ...extra
  } = document;
  return {
    ...extra,
    format:
      document.format ??
      input.format ??
      inferFormatFromContentType(
        document.contentType ?? input.contentType ?? null,
      ) ??
      inferFormatFromName(
        document.source ?? input.source ?? input.path ?? input.name,
      ),
    id: document.id,
    metadata: {
      ...(input.metadata ?? {}),
      ...(document.metadata ?? {}),
      contentType: document.contentType ?? input.contentType,
      extractor: document.extractor ?? extractorName,
      ...(registryMatchName
        ? { extractorRegistryMatch: registryMatchName }
        : {}),
    },
    source: document.source ?? input.source ?? input.path ?? input.name,
    text: document.text,
    title: document.title ?? input.title,
  };
};

export const extractDocuments = async (
  input: ExtractionInput,
  extractors?: FileExtractor[],
  registry?: ExtractorRegistryLike,
) => {
  for (const resolvedExtractor of await resolveFileExtractors(
    input,
    extractors,
    registry,
  )) {
    const { extractor, registryMatchName } = resolvedExtractor;
    if (!(await extractor.supports(input))) {
      continue;
    }

    const extracted = await extractor.extract(input, {
      defaultExtractors: DEFAULT_FILE_EXTRACTORS,
      extractDocuments,
    });
    const documents = Array.isArray(extracted) ? extracted : [extracted];

    return documents.map((document) =>
      applyExtractorDefaults(
        document,
        input,
        extractor.name,
        registryMatchName,
      ),
    );
  }

  throw new Error(
    `No document extractor matched ${inferNameFromInput(input)}. Register a custom extractor for this file type.`,
  );
};

export const getFirstExtractedDocument = (
  documents: DocumentContent[],
  label: string,
) => {
  const document = documents[0];
  if (!document) {
    throw new Error(`Document extractor ${label} did not return a document`);
  }

  return document;
};

export const loadExtractedDocuments = async (
  input: ExtractionInput,
  extractors?: FileExtractor[],
  registry?: ExtractorRegistryLike,
) => extractDocuments(input, extractors, registry);
