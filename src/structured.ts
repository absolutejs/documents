import { type DocumentFormat } from "./types";

const validateJSONLText = (value: string) => {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    try {
      JSON.parse(trimmed);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `AbsoluteJS detected malformed JSONL at line ${index + 1}: ${reason}`,
      );
    }
  }
};

const validateDelimitedText = (
  value: string,
  formatLabel: "CSV" | "TSV",
  delimiter: string,
) => {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) {
      continue;
    }
    let inQuotes = false;
    for (
      let characterIndex = 0;
      characterIndex < line.length;
      characterIndex += 1
    ) {
      const char = line[characterIndex];
      const next =
        characterIndex + 1 < line.length ? line[characterIndex + 1] : "";
      if (char === '"') {
        if (inQuotes && next === '"') {
          characterIndex += 1;
          continue;
        }
        inQuotes = !inQuotes;
        continue;
      }
      if (char === delimiter && !inQuotes) {
        continue;
      }
    }
    if (inQuotes) {
      throw new Error(
        `AbsoluteJS detected malformed ${formatLabel} at line ${index + 1}: unclosed quoted field`,
      );
    }
  }
};

const validateXMLText = (value: string) => {
  const normalized = value
    .replace(/<\?xml[\s\S]*?\?>/gi, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const tokenPattern = /<\/?([A-Za-z_][\w:.-]*)\b[^>]*\/?>/g;
  const stack: string[] = [];

  for (const match of normalized.matchAll(tokenPattern)) {
    const token = match[0] ?? "";
    const name = match[1] ?? "";
    if (!name) {
      continue;
    }
    const selfClosing =
      token.endsWith("/>") || token.startsWith("<?") || token.startsWith("<!");
    if (selfClosing) {
      continue;
    }
    if (token.startsWith("</")) {
      const expected = stack.pop();
      if (expected !== name) {
        throw new Error(
          `AbsoluteJS detected malformed XML: expected closing tag for <${expected ?? "none"}> but found </${name}>`,
        );
      }
      continue;
    }
    stack.push(name);
  }

  if (stack.length > 0) {
    throw new Error(
      `AbsoluteJS detected malformed XML: unclosed tag <${stack[stack.length - 1]}>`,
    );
  }
};

const validateYAMLText = (value: string) => {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  let seenTopLevelKey = false;

  for (const [index, line] of lines.entries()) {
    if (!line.trim() || line.trim().startsWith("#")) {
      continue;
    }
    if (/^\t+/.test(line)) {
      throw new Error(
        `AbsoluteJS detected malformed YAML at line ${index + 1}: tab indentation is not supported`,
      );
    }
    if (/^\s+/.test(line) && !seenTopLevelKey) {
      throw new Error(
        `AbsoluteJS detected malformed YAML at line ${index + 1}: nested content appears before any top-level key`,
      );
    }
    if (/^[A-Za-z0-9_.-]+:\s*(.*)?$/.test(line)) {
      seenTopLevelKey = true;
    }
  }
};

export const validateStructuredTextInput = (
  value: string,
  format: DocumentFormat,
) => {
  switch (format) {
    case "jsonl":
      validateJSONLText(value);
      return;
    case "csv":
      validateDelimitedText(value, "CSV", ",");
      return;
    case "tsv":
      validateDelimitedText(value, "TSV", "\t");
      return;
    case "xml":
      validateXMLText(value);
      return;
    case "yaml":
      validateYAMLText(value);
      return;
    default:
      return;
  }
};
