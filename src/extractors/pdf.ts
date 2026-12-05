import { DEFAULT_BINARY_NAME } from "../formats";
import { slugify } from "../identity";
import { extractNativePDFText } from "../pdf/native";
import { type FileExtractor } from "../types";
import { pdfExtractorSupports } from "./supports";

export const createPDFFileExtractor = (): FileExtractor => ({
  name: "absolute_pdf",
  supports: pdfExtractorSupports,
  extract: async (input) => {
    const extracted = await extractNativePDFText(input.data);
    if (!extracted.text) {
      throw new Error(
        "AbsoluteJS could not extract readable text from this PDF. Supply a custom extractor for scanned or image-only PDFs.",
      );
    }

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
      },
      source:
        input.source ??
        input.path ??
        input.name ??
        `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.pdf`,
      text: extracted.text,
      title: input.title,
    };
  },
});
