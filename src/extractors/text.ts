import { inferFormatFromContentType, inferFormatFromName } from "../formats";
import { validateStructuredTextInput } from "../structured";
import { type FileExtractor } from "../types";
import { textExtractorSupports } from "./supports";

export const createTextFileExtractor = (): FileExtractor => ({
  name: "absolute_text",
  supports: textExtractorSupports,
  extract: (input) => {
    const format =
      input.format ??
      inferFormatFromContentType(input.contentType ?? null) ??
      inferFormatFromName(
        input.path ?? input.source ?? input.name ?? input.title,
      );
    const text = Buffer.from(input.data).toString("utf8");

    validateStructuredTextInput(text, format);

    return {
      contentType: input.contentType,
      format,
      metadata: input.metadata,
      source: input.source ?? input.path ?? input.name,
      text,
      title: input.title,
    };
  },
});
