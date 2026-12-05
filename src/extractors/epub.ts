import { unzipEntries } from "../archive/containers";
import { epubText } from "../epub";
import { DEFAULT_BINARY_NAME, inferNameFromInput } from "../formats";
import { slugify } from "../identity";
import { type FileExtractor } from "../types";
import { epubExtractorSupports } from "./supports";

export const createEPUBExtractor = (): FileExtractor => ({
  name: "absolute_epub",
  supports: epubExtractorSupports,
  extract: (input) => {
    const text = epubText(unzipEntries(input.data));
    if (!text) {
      throw new Error(
        `AbsoluteJS could not extract readable text from ${inferNameFromInput(input)}`,
      );
    }

    return {
      contentType: input.contentType,
      format: "text",
      metadata: {
        ...(input.metadata ?? {}),
        fileKind: "epub",
      },
      source:
        input.source ??
        input.path ??
        input.name ??
        `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.epub`,
      text,
      title: input.title,
    };
  },
});
