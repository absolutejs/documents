import { unzipEntries } from "../archive/containers";
import {
  DEFAULT_BINARY_NAME,
  inferNameFromInput,
  officeExtension,
} from "../formats";
import { slugify } from "../identity";
import {
  presentationSlideCount,
  presentationSlides,
  presentationText,
} from "../office/presentation";
import {
  spreadsheetSheetNames,
  spreadsheetSheetTexts,
  spreadsheetText,
} from "../office/spreadsheet";
import {
  officeDocumentBlocks,
  officeDocumentSectionCount,
  officeDocumentText,
} from "../office/word";
import { normalizeWhitespace } from "../text";
import { type ExtractedDocument, type FileExtractor } from "../types";
import { officeExtractorSupports } from "./supports";

export const createOfficeDocumentExtractor = (): FileExtractor => ({
  name: "absolute_office_document",
  supports: officeExtractorSupports,
  extract: (input) => {
    const extension = officeExtension(input);
    const entries = unzipEntries(input.data);
    let text = "";
    let officeMetadata: Record<string, unknown> = {};
    let structuredDocuments: ExtractedDocument[] = [];
    if (extension === ".docx" || extension === ".odt") {
      const officeBlocks = officeDocumentBlocks(entries);
      text = officeDocumentText(entries);
      officeMetadata = {
        officeBlocks,
        sectionCount: officeDocumentSectionCount(entries),
      };
    } else if (extension === ".xlsx" || extension === ".ods") {
      text = spreadsheetText(entries);
      const sheets = spreadsheetSheetTexts(entries);
      const workbookLabel =
        input.title ??
        input.name ??
        input.path ??
        input.source ??
        DEFAULT_BINARY_NAME;
      officeMetadata = {
        sheetNames: spreadsheetSheetNames(entries),
      };
      structuredDocuments = sheets.map((sheet, index) => ({
        contentType: input.contentType,
        format: "text",
        metadata: {
          ...(input.metadata ?? {}),
          fileKind: "office",
          ...officeMetadata,
          repeatedHeaderRowNumbers: sheet.repeatedHeaderRowNumbers,
          sheetColumnEnd: sheet.spreadsheetColumnEnd,
          sheetColumnStart: sheet.spreadsheetColumnStart,
          sheetHeaders: sheet.headers,
          sheetTableHeaders: sheet.sheetTableHeaders,
          sheetTableColumnRanges: sheet.sheetTableColumnRanges,
          sourceNativeKind: "spreadsheet_sheet",
          sheetIndex: index,
          sheetName: sheet.name,
          sheetRowCount: sheet.rowCount,
          sheetTableCount: sheet.tableCount,
        },
        source:
          input.source ??
          input.path ??
          input.name ??
          `${slugify(input.title ?? DEFAULT_BINARY_NAME)}${extension || ".office"}`,
        text: normalizeWhitespace(
          `Spreadsheet workbook ${workbookLabel}. ` +
            `Worksheet ${index + 1}. ` +
            `Workbook sheet named ${sheet.name}. ` +
            `Sheet ${sheet.name} from spreadsheet workbook ${workbookLabel}.` +
            `\n${sheet.text}`,
        ),
        title: input.title
          ? `${input.title} · Sheet ${sheet.name}`
          : `Sheet ${sheet.name}`,
      }));
    } else if (extension === ".pptx" || extension === ".odp") {
      text = presentationText(entries);
      const slides = presentationSlides(entries);
      officeMetadata = {
        slideCount: presentationSlideCount(entries),
      };
      structuredDocuments = slides.map((slide) => ({
        contentType: input.contentType,
        format: "text",
        metadata: {
          ...(input.metadata ?? {}),
          fileKind: "office",
          ...officeMetadata,
          ...(slide.slideBodyText
            ? { slideBodyText: slide.slideBodyText }
            : {}),
          ...(slide.notesText ? { slideNotesText: slide.notesText } : {}),
          ...(slide.slideTitle ? { slideTitle: slide.slideTitle } : {}),
          sourceNativeKind: "presentation_slide",
          slideIndex: slide.index,
          slideNumber: slide.index + 1,
        },
        source:
          input.source ??
          input.path ??
          input.name ??
          `${slugify(input.title ?? DEFAULT_BINARY_NAME)}${extension || ".office"}`,
        text: normalizeWhitespace(
          `Presentation slide ${slide.index + 1} from ${
            input.title ?? input.name ?? input.path ?? DEFAULT_BINARY_NAME
          }.\n${slide.text}`,
        ),
        title: input.title
          ? `${input.title} · Slide ${slide.index + 1}`
          : `Slide ${slide.index + 1}`,
      }));
    }

    if (!text) {
      throw new Error(
        `AbsoluteJS could not extract readable text from ${inferNameFromInput(input)}`,
      );
    }

    const summaryDocument: ExtractedDocument = {
      contentType: input.contentType,
      format: "text",
      metadata: {
        ...(input.metadata ?? {}),
        fileKind: "office",
        ...officeMetadata,
      },
      source:
        input.source ??
        input.path ??
        input.name ??
        `${slugify(input.title ?? DEFAULT_BINARY_NAME)}${extension || ".office"}`,
      text,
      title: input.title,
    };

    return [summaryDocument, ...structuredDocuments];
  },
});
