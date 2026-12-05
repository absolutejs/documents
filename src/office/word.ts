import { decodeUtf8 } from "../binary";
import { decodeHtmlEntities } from "../html";
import { normalizeWhitespace } from "../text";
import { type ArchiveEntry } from "../types";
import { join } from "node:path";

type OfficeDocumentBlock = {
  blockNumber: number;
  blockKind: "title" | "heading" | "paragraph" | "list" | "table";
  text: string;
  style?: string;
  headingLevel?: number;
  listLevel?: number;
  tableBodyRowCount?: number;
  tableColumnCount?: number;
  tableHeaderText?: string;
  tableHeaders?: string[];
  tableRowCount?: number;
  tableSignature?: string;
};

export const extractXmlText = (value: string) =>
  normalizeWhitespace(
    decodeHtmlEntities(value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")),
  );

const extractOfficeParagraphText = (value: string) =>
  normalizeWhitespace(
    decodeHtmlEntities(
      value
        .replace(/<w:tab\b[^>]*\/>/gi, "\t")
        .replace(/<w:br\b[^>]*\/>/gi, "\n")
        .replace(/<[^>]+>/g, " "),
    ),
  );

export const officeDocumentBlocks = (
  entries: ArchiveEntry[],
): OfficeDocumentBlock[] => {
  const documentEntry = entries.find(
    (entry) => entry.path === "word/document.xml",
  );
  if (!documentEntry) {
    return [];
  }

  const xml = decodeUtf8(documentEntry.data);
  const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i);
  const body = bodyMatch?.[1] ?? xml;
  const blocks: OfficeDocumentBlock[] = [];
  const blockPattern = /<(w:p|w:tbl)\b[\s\S]*?<\/\1>/g;

  for (const match of body.matchAll(blockPattern)) {
    const blockXml = match[0] ?? "";
    if (blockXml.startsWith("<w:tbl")) {
      const tableRows = [...blockXml.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)]
        .map((rowMatch) =>
          [...(rowMatch[0] ?? "").matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)]
            .map((cellMatch) => extractOfficeParagraphText(cellMatch[0] ?? ""))
            .filter(Boolean),
        )
        .filter((cells) => cells.length > 0);
      const rows = tableRows
        .map((cells, rowIndex) => {
          return `Row ${rowIndex + 1}. ${cells
            .map(
              (cell, cellIndex) =>
                `${String.fromCharCode(65 + cellIndex)}: ${cell}`,
            )
            .join(" | ")}`;
        })
        .filter(Boolean);
      const text = normalizeWhitespace(rows.join("\n"));
      if (!text) {
        continue;
      }
      const tableHeaders = tableRows[0];
      const tableRowCount = tableRows.length;
      const tableBodyRowCount =
        tableRowCount > 0 ? Math.max(0, tableRowCount - 1) : undefined;
      const tableColumnCount =
        Array.isArray(tableHeaders) && tableHeaders.length > 0
          ? tableHeaders.length
          : tableRows.reduce((max, row) => Math.max(max, row.length), 0) ||
            undefined;
      const tableHeaderText =
        Array.isArray(tableHeaders) && tableHeaders.length > 0
          ? tableHeaders.join(" | ")
          : undefined;
      const tableSignature =
        Array.isArray(tableHeaders) && tableHeaders.length > 0
          ? tableHeaders.join(" | ")
          : undefined;

      blocks.push({
        blockKind: "table",
        blockNumber: blocks.length + 1,
        ...(typeof tableBodyRowCount === "number" ? { tableBodyRowCount } : {}),
        ...(typeof tableColumnCount === "number" ? { tableColumnCount } : {}),
        ...(typeof tableHeaderText === "string" ? { tableHeaderText } : {}),
        ...(Array.isArray(tableHeaders) && tableHeaders.length > 0
          ? { tableHeaders }
          : {}),
        ...(typeof tableRowCount === "number" ? { tableRowCount } : {}),
        ...(typeof tableSignature === "string" ? { tableSignature } : {}),
        text,
      });
      continue;
    }

    const text = extractOfficeParagraphText(blockXml);
    if (!text) {
      continue;
    }

    const styleMatch = blockXml.match(
      /<w:pStyle\b[^>]*w:val="([^"]+)"[^>]*\/?>/i,
    );
    const style = (styleMatch?.[1] ?? "").toLowerCase();
    const headingMatch = style.match(/^heading([1-6])$/);
    const isListParagraph =
      /<w:numPr\b/i.test(blockXml) ||
      style.includes("list") ||
      style.includes("bullet");
    const listLevelMatch = blockXml.match(
      /<w:ilvl\b[^>]*w:val="(\d+)"[^>]*\/?>/i,
    );
    const listLevel = listLevelMatch
      ? Number.parseInt(listLevelMatch[1] ?? "0", 10)
      : undefined;
    const blockKind: OfficeDocumentBlock["blockKind"] =
      style === "title"
        ? "title"
        : headingMatch
          ? "heading"
          : isListParagraph
            ? "list"
            : "paragraph";
    const listPrefix =
      blockKind === "list"
        ? `${"  ".repeat(Math.max(0, listLevel ?? 0))}- `
        : "";
    const decoratedText =
      blockKind === "list" && !/^[-*]\s/.test(text)
        ? `${listPrefix}${text}`
        : text;

    blocks.push({
      blockKind,
      blockNumber: blocks.length + 1,
      headingLevel: headingMatch
        ? Number.parseInt(headingMatch[1] ?? "1", 10)
        : undefined,
      listLevel:
        blockKind === "list" && Number.isFinite(listLevel ?? NaN)
          ? listLevel
          : undefined,
      style: style || undefined,
      text: decoratedText,
    });
  }

  return blocks;
};

const officeDocumentParagraphs = (entries: ArchiveEntry[]) => {
  return officeDocumentBlocks(entries)
    .map((block) => block.text)
    .filter(Boolean);
};

export const officeDocumentText = (entries: ArchiveEntry[]) => {
  const blocks = officeDocumentBlocks(entries);
  if (blocks.length > 0) {
    return normalizeWhitespace(blocks.map((block) => block.text).join("\n\n"));
  }

  const documentEntry = entries.find(
    (entry) => entry.path === "word/document.xml",
  );
  if (!documentEntry) {
    return "";
  }

  return extractXmlText(decodeUtf8(documentEntry.data));
};

export const officeDocumentSectionCount = (entries: ArchiveEntry[]) => {
  const count = officeDocumentBlocks(entries).length;

  return count > 0 ? count : undefined;
};
