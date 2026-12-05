import { normalizeWhitespace } from "../text";
import { join } from "node:path";

type PDFNativeTextBlock = {
  blockNumber: number;
  lineCount: number;
  pageNumber: number;
  semanticRole?: "figure_caption" | "figure_body";
  text: string;
  textKind: "paragraph" | "table_like";
};

type PDFNativeTextBlockSeed = Omit<PDFNativeTextBlock, "blockNumber">;

export type PDFNativeStructureBlockEntry = {
  baseSectionTitle: string;
  pageNumber?: number;
  pdfBlockNumber?: number;
  pdfFigureCaptionBlockNumber?: number;
  pdfFigureLabel?: string;
  pdfSemanticRole?: "figure_caption" | "figure_body";
  pdfTableBodyRowEnd?: number;
  pdfTableBodyRowCount?: number;
  pdfTableBodyRowStart?: number;
  pdfTableChunkKind?: "full_table" | "table_slice";
  pdfTableColumnCount?: number;
  pdfTableHeaderText?: string;
  pdfTableHeaders?: string[];
  pdfTableRowCount?: number;
  pdfTableSignature?: string;
  pdfTextKind: "paragraph" | "table_like";
  text: string;
};

type PDFNativeTextExtraction = {
  pageCount: number;
  text: string;
  textBlockCount: number;
  textBlocks: PDFNativeTextBlock[];
};

const PDF_CHROME_LINE_MAX_LENGTH = 80;

const PDF_LINK_CLUSTER_LINE_MAX_LENGTH = 120;

const PDF_FIGURE_LABEL_PATTERN =
  /^(?:figure|fig\.)\s*\d+[A-Za-z]?(?:\s*[:.-]\s*|\s+|$)/i;

const PDF_LINK_CLUSTER_HEADING_PATTERN =
  /^(?:related|quick|useful|reference|references|resources|links|see also)\b/i;

const PDF_PROMO_HEADING_PATTERN =
  /^(?:start|free trial|upgrade|subscribe|newsletter|contact sales|book demo|try|learn more)\b/i;

const PDF_PROMO_BODY_PATTERN =
  /\b(?:free trial|upgrade|subscribe|newsletter|contact sales|book demo|learn more|pricing|enterprise|demo)\b/i;

export const OCR_SUMMARY_CONFIDENCE_THRESHOLD = 0.75;

export const OCR_SUMMARY_MIN_STRONG_TEXT_RATIO = 0.6;

const buildPDFNativeTextBlockSeed = (
  lines: string[],
  pageNumber: number,
): PDFNativeTextBlockSeed | undefined => {
  const normalizedLines = lines
    .map((line) => normalizeWhitespace(line))
    .filter(Boolean);
  if (normalizedLines.length === 0) {
    return undefined;
  }
  const text = normalizedLines.join("\n");
  const semanticRole =
    normalizedLines.length >= 2 &&
    PDF_FIGURE_LABEL_PATTERN.test(normalizedLines[0] ?? "")
      ? "figure_caption"
      : undefined;

  return {
    lineCount: normalizedLines.length,
    pageNumber,
    ...(semanticRole ? { semanticRole } : {}),
    text,
    textKind: normalizedLines.some((line) => line.includes(" | "))
      ? "table_like"
      : "paragraph",
  };
};

export const inferPDFBlockHeading = (text: string) => {
  const lines = text
    .split("\n")
    .map((line) => normalizeWhitespace(line))
    .filter(Boolean);
  const candidate = lines[0];
  if (
    !candidate ||
    candidate.length > 80 ||
    candidate.includes(" | ") ||
    /[.!?]$/.test(candidate)
  ) {
    return undefined;
  }

  return candidate;
};

export const extractPDFFigureLabel = (text: string) => {
  const lines = text
    .split("\n")
    .map((line) => normalizeWhitespace(line))
    .filter(Boolean);
  const candidate = lines[0];
  return candidate && PDF_FIGURE_LABEL_PATTERN.test(candidate)
    ? candidate
    : undefined;
};

const splitPDFNativeTextBlocks = (
  text: string,
  pageNumber: number,
): PDFNativeTextBlockSeed[] => {
  const lines = text
    .split("\n")
    .map((line) => normalizeWhitespace(line))
    .filter(Boolean);
  if (lines.length === 0) {
    return [];
  }

  const blocks: PDFNativeTextBlockSeed[] = [];
  let currentLines: string[] = [];
  let currentKind: PDFNativeTextBlock["textKind"] | undefined;
  let currentSemanticRole: PDFNativeTextBlock["semanticRole"] | undefined;

  const flush = () => {
    if (currentLines.length === 0) {
      return;
    }

    const block = buildPDFNativeTextBlockSeed(currentLines, pageNumber);
    if (block) {
      blocks.push(block);
    }
    currentLines = [];
    currentKind = undefined;
    currentSemanticRole = undefined;
  };

  for (const [index, line] of lines.entries()) {
    const lineKind: PDFNativeTextBlock["textKind"] = line.includes(" | ")
      ? "table_like"
      : "paragraph";
    const isFigureLabel = PDF_FIGURE_LABEL_PATTERN.test(line);

    if (isFigureLabel) {
      flush();
      currentKind = "paragraph";
      currentSemanticRole = "figure_caption";
      currentLines.push(line);
      continue;
    }

    if (currentSemanticRole === "figure_caption") {
      if (lineKind === "paragraph" && currentLines.length < 2) {
        currentLines.push(line);
        continue;
      }
      flush();
    }

    if (currentKind && lineKind !== currentKind) {
      flush();
    }

    currentKind = lineKind;
    currentLines.push(line);
  }

  flush();

  return blocks;
};

const assignPDFBlockNumbers = (blocks: PDFNativeTextBlockSeed[]) =>
  blocks.map((block, index) => ({
    ...block,
    blockNumber: index + 1,
  }));

const isLikelyPDFPageLabel = (value: string) =>
  /^page\s+\d+(?:\s+of\s+\d+)?$/i.test(value.trim());

const isLikelyPDFChromeLine = (value: string) => {
  const normalized = value.trim();
  if (!normalized) {
    return false;
  }

  return (
    isLikelyPDFPageLabel(normalized) ||
    /\b(?:header|footer)\s*$/i.test(normalized)
  );
};

const isLikelyPDFLinkLine = (value: string) => {
  const normalized = value.trim();
  if (!normalized || normalized.length > PDF_LINK_CLUSTER_LINE_MAX_LENGTH) {
    return false;
  }

  return (
    /^https?:\/\//i.test(normalized) ||
    /^www\./i.test(normalized) ||
    /^\/[A-Za-z0-9/_#?&=%.-]+$/.test(normalized) ||
    /\((?:https?:\/\/|\/)[^)]+\)/i.test(normalized)
  );
};

const isLikelyPDFLinkClusterBlock = (block: PDFNativeTextBlock) => {
  if (block.semanticRole || block.textKind !== "paragraph") {
    return false;
  }

  const lines = block.text
    .split("\n")
    .map((line) => normalizeWhitespace(line))
    .filter(Boolean);
  if (lines.length === 1) {
    return isLikelyPDFLinkLine(lines[0] ?? "");
  }
  if (lines.length < 2) {
    return false;
  }

  const heading = lines[0] ?? "";
  const bodyLines = lines.slice(1);
  const linkLikeCount = bodyLines.filter((line) =>
    isLikelyPDFLinkLine(line),
  ).length;
  if (
    bodyLines.length > 0 &&
    linkLikeCount === bodyLines.length &&
    PDF_LINK_CLUSTER_HEADING_PATTERN.test(heading)
  ) {
    return true;
  }

  return linkLikeCount >= 2 && linkLikeCount >= Math.ceil(lines.length * 0.6);
};

const isLikelyPDFPromoBlock = (block: PDFNativeTextBlock) => {
  if (block.semanticRole || block.textKind !== "paragraph") {
    return false;
  }

  const lines = block.text
    .split("\n")
    .map((line) => normalizeWhitespace(line))
    .filter(Boolean);
  if (lines.length === 1) {
    return PDF_PROMO_HEADING_PATTERN.test(lines[0] ?? "");
  }
  if (lines.length < 2 || lines.length > 4) {
    return false;
  }

  const heading = lines[0] ?? "";
  const bodyLines = lines.slice(1);
  const promoLikeCount = bodyLines.filter(
    (line) =>
      line.length <= PDF_LINK_CLUSTER_LINE_MAX_LENGTH &&
      (PDF_PROMO_BODY_PATTERN.test(line) || isLikelyPDFLinkLine(line)),
  ).length;

  if (
    PDF_PROMO_HEADING_PATTERN.test(heading) &&
    promoLikeCount >= Math.max(1, bodyLines.length - 1)
  ) {
    return true;
  }

  return false;
};

const suppressRepeatedPDFChrome = (blocks: PDFNativeTextBlock[]) => {
  const linePages = new Map<string, Set<number>>();

  for (const block of blocks) {
    for (const line of block.text.split("\n")) {
      const normalized = normalizeWhitespace(line);
      if (!normalized || normalized.length > PDF_CHROME_LINE_MAX_LENGTH) {
        continue;
      }

      const pages = linePages.get(normalized) ?? new Set<number>();
      pages.add(block.pageNumber);
      linePages.set(normalized, pages);
    }
  }

  return blocks
    .map((block) => {
      const keptLines = block.text
        .split("\n")
        .map((line) => normalizeWhitespace(line))
        .filter((line) => {
          if (!line) {
            return false;
          }

          if (isLikelyPDFChromeLine(line)) {
            return false;
          }

          const repeatedPages = linePages.get(line);
          if (
            line.length <= PDF_CHROME_LINE_MAX_LENGTH &&
            repeatedPages &&
            repeatedPages.size > 1
          ) {
            return false;
          }

          return true;
        });
      const text = keptLines.join("\n");
      if (!text) {
        return undefined;
      }

      return {
        ...block,
        lineCount: text.split("\n").filter(Boolean).length,
        text,
        textKind: text.includes(" | ") ? "table_like" : "paragraph",
      };
    })
    .filter((value): value is PDFNativeTextBlock => Boolean(value));
};

const suppressNonContentPDFBlocks = (blocks: PDFNativeTextBlock[]) =>
  blocks.filter(
    (block) =>
      !isLikelyPDFLinkClusterBlock(block) && !isLikelyPDFPromoBlock(block),
  );

const mergePDFHeadingContinuationBlocks = (blocks: PDFNativeTextBlock[]) => {
  const merged: PDFNativeTextBlock[] = [];

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (!block) {
      continue;
    }

    const lines = block.text
      .split("\n")
      .map((line) => normalizeWhitespace(line))
      .filter(Boolean);
    const nextBlock = blocks[index + 1];
    const isHeadingOnlyBlock =
      !block.semanticRole &&
      block.textKind === "paragraph" &&
      lines.length === 1 &&
      inferPDFBlockHeading(block.text) === lines[0];
    const canMergeWithNext =
      isHeadingOnlyBlock &&
      nextBlock &&
      nextBlock.pageNumber === block.pageNumber &&
      !nextBlock.semanticRole &&
      nextBlock.textKind === "paragraph" &&
      inferPDFBlockHeading(nextBlock.text) === undefined;

    if (canMergeWithNext) {
      const text = [block.text, nextBlock.text]
        .flatMap((value) => value.split("\n"))
        .map((line) => normalizeWhitespace(line))
        .filter(Boolean)
        .join("\n");
      merged.push({
        ...block,
        lineCount: text.split("\n").filter(Boolean).length,
        text,
      });
      index += 1;
      continue;
    }

    merged.push(block);
  }

  return merged;
};

const associatePDFNativeFigureBodies = (blocks: PDFNativeTextBlock[]) =>
  blocks.map((block, index) => {
    if (
      block.semanticRole ||
      block.textKind !== "paragraph" ||
      inferPDFBlockHeading(block.text)
    ) {
      return block;
    }

    const previousBlock = index > 0 ? blocks[index - 1] : undefined;
    if (
      !previousBlock ||
      previousBlock.pageNumber !== block.pageNumber ||
      previousBlock.semanticRole !== "figure_caption"
    ) {
      return block;
    }

    return {
      ...block,
      semanticRole: "figure_body" as const,
    };
  });

export const extractNativePDFText = async (
  data: Uint8Array,
): Promise<PDFNativeTextExtraction> => {
  // Bundle the worker alongside the reader so compiled Bun applications do not
  // need to locate a separate worker file on disk.
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: Uint8Array.from(data),
    disableFontFace: true,
    useSystemFonts: true,
    stopAtErrors: true,
  });
  try {
    const pdf = await task.promise;
    const seeds: PDFNativeTextBlockSeed[] = [];
    // Read sequentially and release each page; there is no model-context or
    // application-intake character/page cap on an indexed document.
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        let block = "";
        let previousY: number | undefined;
        let previousHeight = 0;
        const flush = () => {
          seeds.push(...splitPDFNativeTextBlocks(block, pageNumber));
          block = "";
        };
        for (const item of content.items) {
          if (!("str" in item)) continue;
          const y = item.transform[5] as number;
          const height = Math.abs(item.height) || previousHeight || 1;
          if (previousY !== undefined && Math.abs(y - previousY) > 0.5) {
            // A larger vertical gap separates paragraphs; ordinary line spacing
            // stays within a block so tables and figure captions retain context.
            if (
              Math.abs(y - previousY) >
              Math.max(height, previousHeight) * 1.8
            ) {
              flush();
            } else if (block && !block.endsWith("\n")) {
              block += "\n";
            }
          }
          block += item.str;
          if (item.hasEOL) block += "\n";
          previousY = y;
          previousHeight = height;
        }
        flush();
      } finally {
        page.cleanup();
      }
    }
    const blocks = assignPDFBlockNumbers(seeds);
    const visibleBlocks = assignPDFBlockNumbers(
      associatePDFNativeFigureBodies(
        mergePDFHeadingContinuationBlocks(
          suppressNonContentPDFBlocks(suppressRepeatedPDFChrome(blocks)),
        ),
      ),
    );
    return {
      pageCount: pdf.numPages,
      text: normalizeWhitespace(
        visibleBlocks.map((block) => block.text).join("\n\n"),
      ),
      textBlockCount: visibleBlocks.length,
      textBlocks: visibleBlocks,
    };
  } finally {
    await task.destroy();
  }
};
