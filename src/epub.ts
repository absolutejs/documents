import { decodeUtf8 } from "./binary";
import { stripHtml } from "./html";
import { normalizeWhitespace } from "./text";
import { type ArchiveEntry } from "./types";
import { join } from "node:path";

export const epubText = (entries: ArchiveEntry[]) => {
  const htmlEntries = entries.filter((entry) =>
    /\.(xhtml|html|htm)$/i.test(entry.path),
  );

  return normalizeWhitespace(
    htmlEntries.map((entry) => stripHtml(decodeUtf8(entry.data))).join("\n\n"),
  );
};
