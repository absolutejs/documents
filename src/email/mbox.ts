import { join } from "node:path";

export const splitEmailMessage = (raw: string) => {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const separator = normalized.indexOf("\n\n");
  if (separator < 0) {
    return {
      body: "",
      headerBlock: normalized,
    };
  }

  return {
    body: normalized.slice(separator + 2),
    headerBlock: normalized.slice(0, separator),
  };
};

const EMAIL_MBOX_BOUNDARY_PATTERN = /^From [^\s]+ .+$/;

const looksLikeMboxBoundary = (lines: string[], index: number) => {
  const line = lines[index];
  if (!EMAIL_MBOX_BOUNDARY_PATTERN.test(line ?? "")) {
    return false;
  }

  for (let offset = index + 1; offset < lines.length; offset += 1) {
    const candidate = lines[offset]?.trim() ?? "";
    if (!candidate) {
      return false;
    }
    if (/^[A-Za-z-]+:\s+\S+/.test(candidate)) {
      return true;
    }
    if (EMAIL_MBOX_BOUNDARY_PATTERN.test(candidate)) {
      return false;
    }
  }

  return false;
};

export const splitMboxMessages = (raw: string) => {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const messages: string[] = [];
  let currentLines: string[] = [];

  const pushCurrent = () => {
    const text = currentLines.join("\n").trim();
    if (text) {
      messages.push(text);
    }
    currentLines = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (looksLikeMboxBoundary(lines, index)) {
      pushCurrent();
      continue;
    }

    currentLines.push(line.replace(/^>(>*From )/, "$1"));
  }

  pushCurrent();

  return messages;
};
