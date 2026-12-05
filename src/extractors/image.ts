import { DEFAULT_BINARY_NAME } from "../formats";
import { slugify } from "../identity";
import { buildOCRSummaryText, ocrMetadata } from "../ocr";
import { type FileExtractor, type OCRProvider } from "../types";
import { imageExtractorSupports } from "./supports";

export const createImageOCRExtractor = (
  provider: OCRProvider,
): FileExtractor => ({
  name: `absolute_image_ocr:${provider.name}`,
  supports: imageExtractorSupports,
  extract: async (input) => {
    const result = await provider.extractText(input);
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
});
