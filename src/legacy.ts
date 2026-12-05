import { normalizeWhitespace } from "./text";
import { join } from "node:path";

export const stripRTF = (value: string) => {
  const withoutBinary = value.replace(/\\bin\d+ [\s\S]*?(?=[\\}])/g, " ");
  const withoutControls = withoutBinary
    .replace(/\\par[d]?/g, "\n")
    .replace(/\\tab/g, "\t")
    .replace(/\\'[0-9a-fA-F]{2}/g, (match) =>
      String.fromCharCode(parseInt(match.slice(2), 16)),
    )
    .replace(/\\[a-zA-Z]+\d* ?/g, " ")
    .replace(/[{}]/g, " ");

  return normalizeWhitespace(withoutControls);
};

export const extractOrderedPrintableStrings = (data: Uint8Array) => {
  const text = Buffer.from(data).toString("latin1");
  const asciiMatches =
    text.match(
      /[A-Za-z0-9][A-Za-z0-9 ,.;:!?@#$%^&*()[\]_\-+/\\'"`~|=<>]{3,}/g,
    ) ?? [];
  const utf16Matches =
    Buffer.from(data)
      .toString("utf16le")
      .match(/[A-Za-z0-9][A-Za-z0-9 ,.;:!?@#$%^&*()[\]_\-+/\\'"`~|=<>]{3,}/g) ??
    [];

  const values = [...asciiMatches, ...utf16Matches].map((entry) =>
    normalizeWhitespace(entry),
  );
  return values.filter((entry) => entry.length >= 4).join("\n");
};

export const extractPrintableStrings = (data: Uint8Array) => {
  const values = extractOrderedPrintableStrings(data)
    .split("\n")
    .filter(Boolean);
  const unique = [...new Set(values)].filter((entry) => entry.length >= 4);
  return unique.join("\n");
};
