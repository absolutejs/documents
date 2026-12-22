import { DEFAULT_BINARY_NAME } from "../formats";
import { slugify } from "../identity";
import {
  buildOCRSummaryText,
  ocrMetadata,
  ocrPageDocuments,
  ocrRegionDocuments,
} from "../ocr";
import { extractNativePDFText } from "../pdf/native";
import {
  type ExtractedDocument,
  type FileExtractor,
  type PDFOCRExtractorOptions,
} from "../types";
import { pdfExtractorSupports } from "./supports";
import { recordDocumentsCall } from "../healthLog";

export const createPDFOCRExtractor = (
  options: PDFOCRExtractorOptions,
): FileExtractor => {
  if (options.trust !== "local")
    throw new Error(
      "Explicit local OCR trust required. Use durable admission for paid work.",
    );
  return {
    name: `absolute_pdf_ocr:${options.provider.name}`,
    supports: pdfExtractorSupports,
    extract: async (input) => {
      const extracted = await extractNativePDFText(input.data);
      const nativeText = extracted.text;
      const minLength = options.minExtractedTextLength ?? 80;
      const shouldUseNativeText =
        !options.alwaysOCR && nativeText.length >= minLength;
      const shouldUseHybridText =
        !options.alwaysOCR &&
        nativeText.length > 0 &&
        nativeText.length < minLength;

      if (shouldUseNativeText) {
        return {
          contentType: input.contentType ?? "application/pdf",
          format: "text",
          metadata: {
            ...(input.metadata ?? {}),
            fileKind: "pdf",
            pageCount: extracted.pageCount,
            pdfEvidenceMode: "native",
            pdfEvidenceOrigin: "native",
            pdfTextBlockCount: extracted.textBlockCount,
            pdfTextBlocks: extracted.textBlocks,
            pdfTextMode: "native",
          },
          source:
            input.source ??
            input.path ??
            input.name ??
            `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.pdf`,
          text: nativeText,
          title: input.title,
        };
      }

      const ocr = await recordDocumentsCall(
        "recognition",
        options.provider.name,
        () =>
          options.provider.extractText({
            ...input,
            contentType: input.contentType ?? "application/pdf",
          }),
        (result) => typeof result?.text === "string",
      );
      const summary = buildOCRSummaryText(ocr);
      const baseMetadata = {
        ...ocrMetadata(ocr),
        ocrLowConfidenceRegionCount: summary.lowConfidenceRegionCount,
        ocrStrongRegionCount: summary.strongRegionCount,
        ocrSummaryConfidenceThreshold: summary.summaryConfidenceThreshold,
        ocrSummaryUsedStrongRegionsOnly: summary.usedStrongRegionsOnly,
        fileKind: "pdf",
        pageCount: extracted.pageCount,
        pdfEvidenceMode: "ocr",
        pdfEvidenceOrigin: "ocr",
        pdfTextMode: "ocr",
      };

      if (shouldUseHybridText) {
        const hybridMetadata = {
          ...(input.metadata ?? {}),
          ...baseMetadata,
          pageCount: extracted.pageCount,
          pdfEvidenceMode: "hybrid",
          pdfEvidenceOrigin: "native",
          pdfEvidenceSupplement: "ocr",
          pdfHybridOCRSupplement: true,
          pdfNativeTextBlockCount: extracted.textBlockCount,
          pdfNativeTextLength: nativeText.length,
          pdfOCRFallbackReason: "native_below_min_length",
          pdfOCRTextLength: summary.text.length,
          pdfTextBlockCount: extracted.textBlockCount,
          pdfTextBlocks: extracted.textBlocks,
          pdfTextMode: "hybrid",
        };
        const hybridDocument: ExtractedDocument = {
          contentType: input.contentType ?? "application/pdf",
          format: "text",
          metadata: hybridMetadata,
          source:
            input.source ??
            input.path ??
            input.name ??
            `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.pdf`,
          text: nativeText,
          title: input.title,
        };
        const pageDocuments = ocrPageDocuments(ocr, input, baseMetadata);
        const regionDocuments = ocrRegionDocuments(ocr, input, baseMetadata);

        return [hybridDocument, ...pageDocuments, ...regionDocuments];
      }

      const summaryDocument: ExtractedDocument = {
        contentType: input.contentType ?? "application/pdf",
        format: "text",
        metadata: {
          ...(input.metadata ?? {}),
          ...baseMetadata,
        },
        source:
          input.source ??
          input.path ??
          input.name ??
          `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.pdf`,
        text: summary.text,
        title: ocr.title ?? input.title,
      };
      const pageDocuments = ocrPageDocuments(ocr, input, baseMetadata);
      const regionDocuments = ocrRegionDocuments(ocr, input, baseMetadata);

      return [summaryDocument, ...pageDocuments, ...regionDocuments];
    },
  };
};
