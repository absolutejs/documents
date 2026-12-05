import { decodeUtf8 } from "../binary";
import { decodeHtmlEntities } from "../html";
import { normalizeWhitespace } from "../text";
import { type ArchiveEntry } from "../types";
import { join } from "node:path";

const spreadsheetSharedStrings = (entries: ArchiveEntry[]) =>
  entries
    .filter((entry) => entry.path === "xl/sharedStrings.xml")
    .flatMap((entry) =>
      [...decodeUtf8(entry.data).matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(
        (match) => decodeHtmlEntities(match[1] ?? ""),
      ),
    );

const spreadsheetColumnLabel = (reference: string | undefined) => {
  const match = reference?.match(/([A-Z]+)/i);
  return match?.[1]?.toUpperCase() ?? "";
};

const spreadsheetColumnIndex = (label: string | undefined) => {
  if (typeof label !== "string" || label.length === 0) {
    return undefined;
  }

  let index = 0;
  for (const character of label.toUpperCase()) {
    const code = character.charCodeAt(0);
    if (code < 65 || code > 90) {
      return undefined;
    }
    index = index * 26 + (code - 64);
  }

  return index > 0 ? index : undefined;
};

const spreadsheetColumnLabelFromIndex = (index: number | undefined) => {
  if (typeof index !== "number" || !Number.isFinite(index) || index < 1) {
    return undefined;
  }

  let remaining = Math.floor(index);
  let label = "";
  while (remaining > 0) {
    const offset = (remaining - 1) % 26;
    label = String.fromCharCode(65 + offset) + label;
    remaining = Math.floor((remaining - 1) / 26);
  }

  return label || undefined;
};

const spreadsheetColumnRange = (
  rows: Array<{ column: string; reference?: string; value: string }[]>,
) => {
  let spreadsheetColumnStart: string | undefined;
  let spreadsheetColumnEnd: string | undefined;
  let startIndex: number | undefined;
  let endIndex: number | undefined;

  for (const row of rows) {
    for (const cell of row) {
      const columnIndex = spreadsheetColumnIndex(cell.column);
      if (typeof columnIndex !== "number" || !Number.isFinite(columnIndex)) {
        continue;
      }

      if (typeof startIndex !== "number" || columnIndex < startIndex) {
        startIndex = columnIndex;
        spreadsheetColumnStart = cell.column;
      }

      if (typeof endIndex !== "number" || columnIndex > endIndex) {
        endIndex = columnIndex;
        spreadsheetColumnEnd = cell.column;
      }
    }
  }

  return {
    spreadsheetColumnEnd,
    spreadsheetColumnStart,
  };
};

const sortSpreadsheetCellsByColumn = <
  TCell extends { column: string; reference?: string },
>(
  cells: TCell[],
) =>
  [...cells].sort((left, right) => {
    const leftIndex = spreadsheetColumnIndex(left.column);
    const rightIndex = spreadsheetColumnIndex(right.column);
    if (
      typeof leftIndex === "number" &&
      Number.isFinite(leftIndex) &&
      typeof rightIndex === "number" &&
      Number.isFinite(rightIndex) &&
      leftIndex !== rightIndex
    ) {
      return leftIndex - rightIndex;
    }

    return (left.reference ?? left.column).localeCompare(
      right.reference ?? right.column,
    );
  });

export type SpreadsheetTableColumnRange = {
  tableIndex: number;
  spreadsheetColumnStart?: string;
  spreadsheetColumnEnd?: string;
};

export type SpreadsheetTableHeaders = {
  tableIndex: number;
  spreadsheetHeaders: string[];
};

type SpreadsheetWorksheetCell = {
  column: string;
  reference?: string;
  value: string;
};

type SpreadsheetWorksheetRow = {
  cells: SpreadsheetWorksheetCell[];
  rowNumber: number;
};

type SpreadsheetSheetText = {
  headers: string[];
  name: string;
  repeatedHeaderRowNumbers: number[];
  rowCount: number;
  sheetTableHeaders: SpreadsheetTableHeaders[];
  sheetTableColumnRanges: SpreadsheetTableColumnRange[];
  spreadsheetColumnEnd?: string;
  spreadsheetColumnStart?: string;
  tableCount: number;
  text: string;
};

const spreadsheetResolveCellValue = (
  cellXml: string,
  sharedStrings: string[],
) => {
  const inlineMatch = cellXml.match(
    /<is\b[^>]*>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/i,
  );
  if (inlineMatch?.[1]) {
    return normalizeWhitespace(decodeHtmlEntities(inlineMatch[1]));
  }

  const valueMatch = cellXml.match(/<v>([\s\S]*?)<\/v>/i);
  if (!valueMatch?.[1]) {
    return "";
  }

  const rawValue = decodeHtmlEntities(valueMatch[1]);
  const typeMatch = cellXml.match(/\bt="([^"]+)"/i);
  if (typeMatch?.[1] === "s") {
    const index = Number(rawValue);
    return Number.isInteger(index) && sharedStrings[index]
      ? sharedStrings[index]!
      : rawValue;
  }

  return normalizeWhitespace(rawValue);
};

const spreadsheetWorksheetRows = (
  worksheetXml: string,
  sharedStrings: string[],
) =>
  [...worksheetXml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/gi)]
    .map((rowMatch) => {
      const rowAttributes = rowMatch[1] ?? "";
      const rowXml = rowMatch[2] ?? "";
      const cells = sortSpreadsheetCellsByColumn(
        [...rowXml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)]
          .map((cellMatch) => {
            const attributes = cellMatch[1] ?? "";
            const cellBody = cellMatch[2] ?? "";
            const referenceMatch = attributes.match(/\br="([^"]+)"/i);
            const reference = referenceMatch?.[1];
            const value = spreadsheetResolveCellValue(
              `<c${attributes}>${cellBody}</c>`,
              sharedStrings,
            );

            return {
              column: spreadsheetColumnLabel(reference),
              reference,
              value,
            };
          })
          .filter((cell) => cell.value),
      );
      const explicitRowNumber = Number.parseInt(
        rowAttributes.match(/\br="(\d+)"/i)?.[1] ?? "",
        10,
      );
      const fallbackRowNumber = Number.parseInt(
        cells[0]?.reference?.match(/\d+/)?.[0] ?? "",
        10,
      );

      return {
        cells,
        rowNumber: Number.isInteger(explicitRowNumber)
          ? explicitRowNumber
          : Number.isInteger(fallbackRowNumber)
            ? fallbackRowNumber
            : 0,
      };
    })
    .filter((row) => row.cells.length > 0)
    .map((row, index) => ({
      ...row,
      rowNumber: row.rowNumber > 0 ? row.rowNumber : index + 1,
    }));

const spreadsheetRowText = (
  row: { column: string; reference?: string; value: string }[],
  headers: string[],
  headerColumns?: string[],
) => {
  const entries = row.map((cell, index) => {
    const exactHeaderIndex = Array.isArray(headerColumns)
      ? headerColumns.findIndex((column) => column === cell.column)
      : -1;
    const headerIndex = exactHeaderIndex >= 0 ? exactHeaderIndex : index;
    const header = headers[headerIndex];
    if (header) {
      return `${header}: ${cell.value}`;
    }

    return cell.column ? `${cell.column}: ${cell.value}` : cell.value;
  });

  return normalizeWhitespace(entries.join(" | "));
};

const normalizeSpreadsheetHeaderValue = (value: string) =>
  normalizeWhitespace(value).toLowerCase();

const isSpreadsheetHeaderRow = (row: { value: string }[], headers: string[]) =>
  row.length === headers.length &&
  row.every(
    (cell, index) =>
      normalizeSpreadsheetHeaderValue(cell.value) ===
      normalizeSpreadsheetHeaderValue(headers[index] ?? ""),
  );

const isSpreadsheetHeaderLikeRow = (row: { value: string }[]) =>
  row.length > 0 &&
  row.every((cell) => {
    const normalized = normalizeSpreadsheetHeaderValue(cell.value);
    return (
      normalized.length > 0 &&
      /[a-z]/i.test(normalized) &&
      !/^\d+(?:\.\d+)?$/.test(normalized)
    );
  });

const isSpreadsheetWeakHeaderRestartRow = (
  row: { value: string }[],
  headers: string[],
) => {
  if (row.length === 0 || row.length !== headers.length) {
    return false;
  }

  const normalizedRow = row.map((cell) =>
    normalizeSpreadsheetHeaderValue(cell.value),
  );
  const normalizedHeaders = headers.map((value) =>
    normalizeSpreadsheetHeaderValue(value),
  );
  if (
    normalizedRow.every(
      (value, index) => value === (normalizedHeaders[index] ?? ""),
    )
  ) {
    return false;
  }

  const overlappingHeaderCount = normalizedRow.filter((value, index) => {
    const currentHeader = normalizedHeaders[index] ?? "";
    return value.length > 0 && value === currentHeader;
  }).length;
  const alphaishCellCount = normalizedRow.filter(
    (value) => value.length > 0 && /[a-z]/i.test(value),
  ).length;

  return (
    overlappingHeaderCount > 0 &&
    alphaishCellCount > 0 &&
    overlappingHeaderCount + alphaishCellCount >=
      Math.max(1, Math.ceil(row.length / 2))
  );
};

const isSpreadsheetSparseHeaderRestartRow = (
  row: { column: string; value: string }[],
  headers: string[],
  headerColumns: string[],
) => {
  if (
    row.length === 0 ||
    row.length >= headers.length ||
    headerColumns.length !== headers.length
  ) {
    return false;
  }

  const headerColumnSet = new Set(headerColumns);
  if (!row.every((cell) => headerColumnSet.has(cell.column))) {
    return false;
  }

  return row.every((cell) => {
    const normalized = normalizeSpreadsheetHeaderValue(cell.value);
    return (
      normalized.length > 0 &&
      /[a-z]/i.test(normalized) &&
      !/^\d+(?:\.\d+)?$/.test(normalized)
    );
  });
};

const isSpreadsheetSparseShiftedHeaderRestartRow = (
  row: { value: string }[],
  headers: string[],
) => {
  if (row.length === 0 || row.length >= headers.length) {
    return false;
  }

  return row.every((cell) => {
    const normalized = normalizeSpreadsheetHeaderValue(cell.value);
    return (
      normalized.length > 0 &&
      /[a-z]/i.test(normalized) &&
      !/^\d+(?:\.\d+)?$/.test(normalized)
    );
  });
};

const buildSpreadsheetShiftedHeaderColumns = (
  row: { column: string; value: string }[],
  headerWidth: number,
) => {
  const startIndex = spreadsheetColumnIndex(row[0]?.column);
  if (
    typeof startIndex !== "number" ||
    !Number.isFinite(startIndex) ||
    headerWidth < 1
  ) {
    return row.map((cell) => cell.column);
  }

  return Array.from({ length: headerWidth }, (_, index) =>
    spreadsheetColumnLabelFromIndex(startIndex + index),
  ).filter((value): value is string => typeof value === "string");
};

const mergeSpreadsheetRestartHeaders = (
  row: { column: string; value: string }[],
  previousHeaders: string[],
  previousHeaderColumns: string[],
) =>
  previousHeaderColumns.map((column, index) => {
    const currentCell = row.find((cell) => cell.column === column);
    const normalized = normalizeSpreadsheetHeaderValue(
      currentCell?.value ?? "",
    );
    if (normalized.length > 0) {
      return currentCell!.value;
    }

    return previousHeaders[index] ?? currentCell?.value ?? "";
  });

export const spreadsheetSheetTexts = (
  entries: ArchiveEntry[],
): SpreadsheetSheetText[] => {
  const sharedStrings = spreadsheetSharedStrings(entries);
  const sheetNames = spreadsheetSheetNames(entries);
  const sheetEntries = entries
    .filter(
      (entry) =>
        entry.path.startsWith("xl/worksheets/") && entry.path.endsWith(".xml"),
    )
    .sort((left, right) => left.path.localeCompare(right.path));

  const sheets = sheetEntries.map<SpreadsheetSheetText | null>(
    (entry, index) => {
      const rows = spreadsheetWorksheetRows(
        decodeUtf8(entry.data),
        sharedStrings,
      );
      if (rows.length === 0) {
        return null;
      }

      const headers = rows[0]!.cells.map((cell) => cell.value);
      const { spreadsheetColumnEnd, spreadsheetColumnStart } =
        spreadsheetColumnRange(rows.map((row) => row.cells));
      const repeatedHeaderRowNumbers: number[] = [];
      const sheetTableHeaders: SpreadsheetTableHeaders[] = [];
      let tableCount = 1;
      const tableRows: Array<{
        rows: SpreadsheetWorksheetCell[][];
        tableIndex: number;
      }> = [];
      let currentTableRows: SpreadsheetWorksheetCell[][] | undefined;
      let currentTableIndex = 1;
      let currentTableHeaders = headers;
      let currentTableHeaderColumns = rows[0]!.cells.map((cell) => cell.column);
      let currentTableColumnStart = spreadsheetColumnRange([
        rows[0]!.cells,
      ]).spreadsheetColumnStart;
      let currentTableColumnEnd = spreadsheetColumnRange([
        rows[0]!.cells,
      ]).spreadsheetColumnEnd;
      const rowTexts = rows.map((rowEntry, rowIndex) => {
        const row = rowEntry.cells;
        const rowNumber = rowEntry.rowNumber;
        const rowColumnRange = spreadsheetColumnRange([row]);
        const previousRowNumber = rows[rowIndex - 1]?.rowNumber;
        const hasBlankRowGap =
          typeof previousRowNumber === "number" &&
          rowNumber > previousRowNumber + 1;
        const isShiftedHeaderRow =
          rowIndex > 0 &&
          row.length === currentTableHeaders.length &&
          isSpreadsheetHeaderLikeRow(row) &&
          (rowColumnRange.spreadsheetColumnStart !== currentTableColumnStart ||
            rowColumnRange.spreadsheetColumnEnd !== currentTableColumnEnd);
        const isBlankGapShiftedTableRestart =
          rowIndex > 0 &&
          hasBlankRowGap &&
          (rowColumnRange.spreadsheetColumnStart !== currentTableColumnStart ||
            rowColumnRange.spreadsheetColumnEnd !== currentTableColumnEnd);
        const isBlankGapHeaderRestart =
          rowIndex > 0 &&
          hasBlankRowGap &&
          rowColumnRange.spreadsheetColumnStart === currentTableColumnStart &&
          rowColumnRange.spreadsheetColumnEnd === currentTableColumnEnd &&
          ((isSpreadsheetHeaderLikeRow(row) &&
            !isSpreadsheetHeaderRow(row, currentTableHeaders)) ||
            isSpreadsheetWeakHeaderRestartRow(row, currentTableHeaders));
        const isBlankGapSparseHeaderRestart =
          rowIndex > 0 &&
          hasBlankRowGap &&
          isSpreadsheetSparseHeaderRestartRow(
            row,
            currentTableHeaders,
            currentTableHeaderColumns,
          );
        const isShiftedSparseHeaderRestart =
          rowIndex > 0 &&
          hasBlankRowGap &&
          (rowColumnRange.spreadsheetColumnStart !== currentTableColumnStart ||
            rowColumnRange.spreadsheetColumnEnd !== currentTableColumnEnd) &&
          isSpreadsheetSparseShiftedHeaderRestartRow(row, currentTableHeaders);
        const isAnySparseHeaderRestart =
          isBlankGapSparseHeaderRestart || isShiftedSparseHeaderRestart;
        const isHeaderRow =
          rowIndex === 0 ||
          isSpreadsheetHeaderRow(row, currentTableHeaders) ||
          isShiftedHeaderRow ||
          isBlankGapShiftedTableRestart ||
          isBlankGapHeaderRestart ||
          isAnySparseHeaderRestart;
        if (rowIndex > 0 && isHeaderRow) {
          repeatedHeaderRowNumbers.push(rowNumber);
          tableCount += 1;
          if (currentTableRows && currentTableRows.length > 0) {
            tableRows.push({
              rows: currentTableRows,
              tableIndex: currentTableIndex,
            });
            sheetTableHeaders.push({
              spreadsheetHeaders: currentTableHeaders,
              tableIndex: currentTableIndex,
            });
          }
          currentTableIndex = tableCount;
          const nextTableHeaderColumns = isShiftedSparseHeaderRestart
            ? buildSpreadsheetShiftedHeaderColumns(
                row,
                currentTableHeaderColumns.length,
              )
            : isBlankGapSparseHeaderRestart
              ? currentTableHeaderColumns
              : row.map((cell) => cell.column);
          currentTableHeaders = isAnySparseHeaderRestart
            ? mergeSpreadsheetRestartHeaders(
                row,
                currentTableHeaders,
                nextTableHeaderColumns,
              )
            : row.map((cell) => cell.value);
          currentTableHeaderColumns = nextTableHeaderColumns;
          currentTableColumnStart = isShiftedSparseHeaderRestart
            ? nextTableHeaderColumns[0]
            : isBlankGapSparseHeaderRestart
              ? currentTableColumnStart
              : rowColumnRange.spreadsheetColumnStart;
          currentTableColumnEnd = isShiftedSparseHeaderRestart
            ? nextTableHeaderColumns.at(-1)
            : isBlankGapSparseHeaderRestart
              ? currentTableColumnEnd
              : rowColumnRange.spreadsheetColumnEnd;
          currentTableRows = [row];
        } else {
          currentTableRows = [...(currentTableRows ?? []), row];
        }

        return normalizeWhitespace(
          `Row ${rowNumber}. ${spreadsheetRowText(
            row,
            isHeaderRow ? [] : currentTableHeaders,
            isHeaderRow ? [] : currentTableHeaderColumns,
          )}`,
        );
      });
      if (currentTableRows && currentTableRows.length > 0) {
        tableRows.push({
          rows: currentTableRows,
          tableIndex: currentTableIndex,
        });
        sheetTableHeaders.push({
          spreadsheetHeaders: currentTableHeaders,
          tableIndex: currentTableIndex,
        });
      }
      const sheetTableColumnRanges = tableRows.map(
        ({ rows, tableIndex }): SpreadsheetTableColumnRange => ({
          tableIndex,
          ...spreadsheetColumnRange(rows),
        }),
      );
      const text = normalizeWhitespace(rowTexts.join("\n"));
      if (!text) {
        return null;
      }

      return {
        headers,
        name: sheetNames[index] ?? `Sheet ${index + 1}`,
        repeatedHeaderRowNumbers,
        rowCount: rowTexts.length,
        sheetTableHeaders,
        sheetTableColumnRanges,
        spreadsheetColumnEnd,
        spreadsheetColumnStart,
        tableCount,
        text,
      };
    },
  );

  return sheets.filter(
    (entry): entry is SpreadsheetSheetText => entry !== null,
  );
};

export const spreadsheetText = (entries: ArchiveEntry[]) =>
  normalizeWhitespace(
    spreadsheetSheetTexts(entries)
      .map((sheet) => `Sheet ${sheet.name}\n${sheet.text}`)
      .join("\n\n"),
  );

export const spreadsheetSheetNames = (entries: ArchiveEntry[]) =>
  entries
    .filter((entry) => entry.path === "xl/workbook.xml")
    .flatMap((entry) =>
      [...decodeUtf8(entry.data).matchAll(/<sheet[^>]*name="([^"]+)"/g)].map(
        (match) => match[1] ?? "",
      ),
    )
    .filter(Boolean);
