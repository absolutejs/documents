import { DEFAULT_BINARY_NAME } from "./formats";
import { slugify } from "./identity";
import {
  OCR_SUMMARY_CONFIDENCE_THRESHOLD,
  OCR_SUMMARY_MIN_STRONG_TEXT_RATIO,
} from "./pdf/native";
import { normalizeWhitespace } from "./text";
import {
  type ExtractedDocument,
  type ExtractionInput,
  type OCRResult,
} from "./types";
import { join } from "node:path";

export const ocrMetadata = (result: OCRResult) => {
  const regions = result.regions?.filter(
    (region) => normalizeWhitespace(region.text ?? "").length > 0,
  );
  const pageNumbers = [
    ...new Set(
      (regions ?? [])
        .map((region) =>
          typeof region.page === "number" && region.page > 0
            ? region.page
            : undefined,
        )
        .filter((value): value is number => value !== undefined),
    ),
  ].sort((left, right) => left - right);
  const confidenceValues = [
    typeof result.confidence === "number" ? result.confidence : undefined,
    ...(regions ?? []).map((region) =>
      typeof region.confidence === "number" ? region.confidence : undefined,
    ),
  ].filter((value): value is number => value !== undefined);

  const averageConfidence =
    confidenceValues.length > 0
      ? confidenceValues.reduce((sum, value) => sum + value, 0) /
        confidenceValues.length
      : undefined;
  const minConfidence =
    confidenceValues.length > 0 ? Math.min(...confidenceValues) : undefined;
  const maxConfidence =
    confidenceValues.length > 0 ? Math.max(...confidenceValues) : undefined;
  const pageStart = pageNumbers[0];
  const pageEnd = pageNumbers.at(-1);

  return {
    ...(result.metadata ?? {}),
    ocrConfidence: result.confidence,
    ocrPageCount: pageNumbers.length,
    ...(typeof pageStart === "number" ? { ocrPageStart: pageStart } : {}),
    ...(typeof pageEnd === "number" ? { ocrPageEnd: pageEnd } : {}),
    ocrPageNumbers: pageNumbers,
    ocrRegionCount: regions?.length,
    ocrRegions: regions,
    ocrAverageConfidence: averageConfidence,
    ...(typeof minConfidence === "number"
      ? { ocrMinConfidence: minConfidence }
      : {}),
    ...(typeof maxConfidence === "number"
      ? { ocrMaxConfidence: maxConfidence }
      : {}),
  };
};

const toOCRReadingOrder = (regions: NonNullable<OCRResult["regions"]>) =>
  [...regions].sort((left, right) => {
    const leftY =
      typeof left.y === "number" && Number.isFinite(left.y) ? left.y : 0;
    const rightY =
      typeof right.y === "number" && Number.isFinite(right.y) ? right.y : 0;
    const leftHeight =
      typeof left.height === "number" && Number.isFinite(left.height)
        ? left.height
        : 0;
    const rightHeight =
      typeof right.height === "number" && Number.isFinite(right.height)
        ? right.height
        : 0;
    const lineThreshold = Math.max(leftHeight, rightHeight, 12) * 0.6;
    if (Math.abs(leftY - rightY) > lineThreshold) {
      return leftY - rightY;
    }

    const leftX =
      typeof left.x === "number" && Number.isFinite(left.x) ? left.x : 0;
    const rightX =
      typeof right.x === "number" && Number.isFinite(right.x) ? right.x : 0;
    if (leftX !== rightX) {
      return leftX - rightX;
    }

    return normalizeWhitespace(left.text ?? "").localeCompare(
      normalizeWhitespace(right.text ?? ""),
    );
  });

const buildOCRReadingLinesText = (
  regions: NonNullable<OCRResult["regions"]>,
) => {
  const ordered = toOCRReadingOrder(regions);
  const lines: Array<{
    y: number;
    height: number;
    segments: typeof ordered;
  }> = [];

  for (const region of ordered) {
    const text = normalizeWhitespace(region.text ?? "");
    if (!text) {
      continue;
    }
    const y =
      typeof region.y === "number" && Number.isFinite(region.y) ? region.y : 0;
    const height =
      typeof region.height === "number" && Number.isFinite(region.height)
        ? region.height
        : 12;
    const line = lines.at(-1);
    const threshold = Math.max(line?.height ?? 0, height, 12) * 0.6;
    if (line && Math.abs(y - line.y) <= threshold) {
      line.segments.push(region);
      line.y = Math.min(line.y, y);
      line.height = Math.max(line.height, height);
      continue;
    }

    lines.push({ height, segments: [region], y });
  }

  return normalizeWhitespace(
    lines
      .map((line) =>
        toOCRReadingOrder(line.segments)
          .map((segment) => normalizeWhitespace(segment.text ?? ""))
          .filter(Boolean)
          .join(" "),
      )
      .filter(Boolean)
      .join("\n"),
  );
};

const splitOCRColumns = (regions: NonNullable<OCRResult["regions"]>) => {
  if (regions.length < 4) {
    return [regions];
  }

  const xAnchors = regions
    .map((region) =>
      typeof region.x === "number" && Number.isFinite(region.x)
        ? region.x
        : undefined,
    )
    .filter((value): value is number => typeof value === "number")
    .sort((left, right) => left - right);
  if (xAnchors.length < 4) {
    return [regions];
  }

  let largestGap = 0;
  let splitX: number | undefined;
  for (let index = 1; index < xAnchors.length; index += 1) {
    const gap = xAnchors[index]! - xAnchors[index - 1]!;
    if (gap > largestGap) {
      largestGap = gap;
      splitX = xAnchors[index - 1]! + gap / 2;
    }
  }

  if (!(largestGap >= 80) || typeof splitX !== "number") {
    return [regions];
  }

  const leftColumn = regions.filter((region) => {
    const x =
      typeof region.x === "number" && Number.isFinite(region.x) ? region.x : 0;
    return x < splitX;
  });
  const rightColumn = regions.filter((region) => {
    const x =
      typeof region.x === "number" && Number.isFinite(region.x) ? region.x : 0;
    return x >= splitX;
  });

  if (leftColumn.length < 2 || rightColumn.length < 2) {
    return [regions];
  }

  const yRange = (column: NonNullable<OCRResult["regions"]>) => {
    const ys = column
      .map((region) =>
        typeof region.y === "number" && Number.isFinite(region.y)
          ? region.y
          : undefined,
      )
      .filter((value): value is number => typeof value === "number");
    return ys.length > 0
      ? { max: Math.max(...ys), min: Math.min(...ys) }
      : undefined;
  };
  const leftRange = yRange(leftColumn);
  const rightRange = yRange(rightColumn);
  const overlapsVertically =
    leftRange &&
    rightRange &&
    Math.min(leftRange.max, rightRange.max) >=
      Math.max(leftRange.min, rightRange.min);
  if (!overlapsVertically) {
    return [regions];
  }

  return [leftColumn, rightColumn];
};

const buildOCRReadingText = (regions: NonNullable<OCRResult["regions"]>) =>
  normalizeWhitespace(
    splitOCRColumns(regions)
      .map((column) => buildOCRReadingLinesText(column))
      .filter(Boolean)
      .join("\n\n"),
  );

const getOCRPrimaryText = (result: OCRResult) => {
  const regions = result.regions?.filter(
    (region) => normalizeWhitespace(region.text ?? "").length > 0,
  );
  const reconstructed =
    regions && regions.length > 0 ? buildOCRReadingText(regions) : "";

  return reconstructed || result.text;
};

export const buildOCRSummaryText = (result: OCRResult) => {
  const regions =
    result.regions?.filter(
      (region) => normalizeWhitespace(region.text ?? "").length > 0,
    ) ?? [];
  if (regions.length === 0) {
    return {
      lowConfidenceRegionCount: 0,
      strongRegionCount: 0,
      summaryConfidenceThreshold: OCR_SUMMARY_CONFIDENCE_THRESHOLD,
      text: result.text,
      usedStrongRegionsOnly: false,
    };
  }

  const strongRegions = regions.filter(
    (region) =>
      typeof region.confidence !== "number" ||
      region.confidence >= OCR_SUMMARY_CONFIDENCE_THRESHOLD,
  );
  const lowConfidenceRegionCount = regions.length - strongRegions.length;
  const strongTextLength = strongRegions.reduce(
    (sum, region) => sum + normalizeWhitespace(region.text ?? "").length,
    0,
  );
  const totalTextLength = regions.reduce(
    (sum, region) => sum + normalizeWhitespace(region.text ?? "").length,
    0,
  );
  const strongCoverageRatio =
    totalTextLength > 0 ? strongTextLength / totalTextLength : 0;
  const useStrongRegionsOnly =
    strongRegions.length > 0 &&
    lowConfidenceRegionCount > 0 &&
    strongCoverageRatio >= OCR_SUMMARY_MIN_STRONG_TEXT_RATIO;
  const strongReconstructed = buildOCRReadingText(strongRegions);
  const allReconstructed = buildOCRReadingText(regions);

  return {
    lowConfidenceRegionCount,
    strongRegionCount: strongRegions.length,
    summaryConfidenceThreshold: OCR_SUMMARY_CONFIDENCE_THRESHOLD,
    text:
      (useStrongRegionsOnly ? strongReconstructed : allReconstructed) ||
      result.text,
    usedStrongRegionsOnly: useStrongRegionsOnly,
  };
};

export const ocrPageDocuments = (
  result: OCRResult,
  input: ExtractionInput,
  baseMetadata: Record<string, unknown>,
): ExtractedDocument[] => {
  const grouped = new Map<number, NonNullable<OCRResult["regions"]>>();
  for (const region of result.regions ?? []) {
    const text = normalizeWhitespace(region.text ?? "");
    if (!text || typeof region.page !== "number" || region.page < 1) {
      continue;
    }

    const bucket = grouped.get(region.page) ?? [];
    bucket.push({ ...region, text });
    grouped.set(region.page, bucket);
  }

  return [...grouped.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([pageNumber, regions]) => {
      const orderedRegions = toOCRReadingOrder(regions);
      const confidenceValues = regions
        .map((region) =>
          typeof region.confidence === "number" ? region.confidence : undefined,
        )
        .filter((value): value is number => value !== undefined);
      const averageConfidence =
        confidenceValues.length > 0
          ? confidenceValues.reduce((sum, value) => sum + value, 0) /
            confidenceValues.length
          : undefined;
      const minConfidence =
        confidenceValues.length > 0 ? Math.min(...confidenceValues) : undefined;
      const maxConfidence =
        confidenceValues.length > 0 ? Math.max(...confidenceValues) : undefined;

      return {
        contentType: input.contentType,
        format: "text",
        metadata: {
          ...(input.metadata ?? {}),
          ...baseMetadata,
          ocrPageAverageConfidence: averageConfidence,
          ocrPageConfidence: averageConfidence,
          ...(typeof minConfidence === "number"
            ? { ocrPageMinConfidence: minConfidence }
            : {}),
          ...(typeof maxConfidence === "number"
            ? { ocrPageMaxConfidence: maxConfidence }
            : {}),
          ocrRegionCount: regions.length,
          ocrRegionNumbers: regions.map((_region, index) => index + 1),
          ocrRegions: regions,
          pageNumber,
          pageIndex: pageNumber - 1,
          sourceNativeKind: "pdf_page",
        },
        source:
          input.source ??
          input.path ??
          input.name ??
          `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.pdf`,
        text: normalizeWhitespace(
          `PDF page ${pageNumber} from ${
            input.title ?? input.name ?? input.path ?? DEFAULT_BINARY_NAME
          }.\n${buildOCRReadingText(orderedRegions)}`,
        ),
        title: input.title
          ? `${input.title} · Page ${pageNumber}`
          : `Page ${pageNumber}`,
      };
    });
};

export const ocrRegionDocuments = (
  result: OCRResult,
  input: ExtractionInput,
  baseMetadata: Record<string, unknown>,
): ExtractedDocument[] => {
  const documents: ExtractedDocument[] = [];

  for (const [index, region] of (result.regions ?? []).entries()) {
    const text = normalizeWhitespace(region.text ?? "");
    if (!text || typeof region.page !== "number" || region.page < 1) {
      continue;
    }

    const pageNumber = region.page;
    const regionNumber = index + 1;

    documents.push({
      contentType: input.contentType,
      format: "text",
      metadata: {
        ...(input.metadata ?? {}),
        ...baseMetadata,
        ocrPageCount: 1,
        ocrPageNumbers: [pageNumber],
        ocrRegionConfidence: region.confidence,
        ocrRegionHeight: region.height,
        ocrRegionWidth: region.width,
        ocrRegionX: region.x,
        ocrRegionY: region.y,
        pageNumber,
        pageIndex: pageNumber - 1,
        regionIndex: index,
        regionNumber,
        sourceNativeKind: "pdf_region",
      },
      source:
        input.source ??
        input.path ??
        input.name ??
        `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.pdf`,
      text: normalizeWhitespace(
        `PDF page ${pageNumber} region ${regionNumber} from ${
          input.title ?? input.name ?? input.path ?? DEFAULT_BINARY_NAME
        }.\n${text}`,
      ),
      title: input.title
        ? `${input.title} · Page ${pageNumber} Region ${regionNumber}`
        : `Page ${pageNumber} Region ${regionNumber}`,
    });
  }

  return documents;
};
