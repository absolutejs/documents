import { type ExtractionContext } from "./types";

/** The context an extractor that reads nested files needs; extractDocuments
 *  always passes one. */
export const requireExtractionContext = (
  context: ExtractionContext | undefined,
  extractorName: string,
) => {
  if (!context) {
    throw new Error(
      `${extractorName} reads nested files, so run it through extractDocuments rather than calling its extract() directly`,
    );
  }

  return context;
};
