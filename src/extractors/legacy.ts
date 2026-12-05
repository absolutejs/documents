import {
  DEFAULT_BINARY_NAME,
  inferExtensionFromInput,
  inferNameFromInput,
} from "../formats";
import { slugify } from "../identity";
import { extractPrintableStrings, stripRTF } from "../legacy";
import { type FileExtractor } from "../types";
import { legacyExtractorSupports } from "./supports";

export const createLegacyDocumentExtractor = (): FileExtractor => ({
  name: "absolute_legacy_document",
  supports: legacyExtractorSupports,
  extract: (input) => {
    const extension = inferExtensionFromInput(input);
    const raw =
      extension === ".rtf"
        ? stripRTF(Buffer.from(input.data).toString("latin1"))
        : extractPrintableStrings(input.data);

    if (!raw) {
      throw new Error(
        `AbsoluteJS could not extract readable text from ${inferNameFromInput(input)}`,
      );
    }

    const fileKind =
      extension === ".msg"
        ? "email"
        : extension === ".rtf"
          ? "rtf"
          : "legacy_office";

    return {
      contentType: input.contentType,
      format: "text",
      metadata: {
        ...(input.metadata ?? {}),
        fileKind,
        legacyFormat: extension.replace(/^\./, ""),
      },
      source:
        input.source ??
        input.path ??
        input.name ??
        `${slugify(input.title ?? DEFAULT_BINARY_NAME)}${extension || ".legacy"}`,
      text: raw,
      title: input.title,
    };
  },
});
