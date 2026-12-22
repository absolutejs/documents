import { DEFAULT_BINARY_NAME } from "../formats";
import { slugify } from "../identity";
import { buildOCRSummaryText, ocrMetadata } from "../ocr";
import { type FileExtractor, type OCRProvider } from "../types";
import { imageExtractorSupports } from "./supports";
import { recordDocumentsCall } from "../healthLog";

export const createImageOCRExtractor = (
  provider: OCRProvider & { trust: "local" },
): FileExtractor => {
  if (provider.trust !== "local")
    throw new Error(
      "Explicit local OCR trust required. Use durable admission for paid work.",
    );
  return {
    name: `absolute_image_ocr:${provider.name}`,
    supports: imageExtractorSupports,
    extract: async (input) => {
      const result = await recordDocumentsCall(
        "recognition",
        provider.name,
        () => provider.extractText(input),
        (result) => typeof result?.text === "string",
      );
      const summary = buildOCRSummaryText(result);

      return {
        contentType: input.contentType,
        format: "text",
        metadata: {
          ...(input.metadata ?? {}),
          ...ocrMetadata(result),
          ocrLowConfidenceRegionCount: summary.lowConfidenceRegionCount,
          ocrStrongRegionCount: summary.strongRegionCount,
          ocrSummaryConfidenceThreshold: summary.summaryConfidenceThreshold,
          ocrSummaryUsedStrongRegionsOnly: summary.usedStrongRegionsOnly,
          fileKind: "image",
          sourceNativeKind: "image_ocr",
        },
        source:
          input.source ??
          input.path ??
          input.name ??
          `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.image.txt`,
        text: summary.text,
        title: result.title ?? input.title,
      };
    },
  };
};
