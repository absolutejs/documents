import { decodeUtf8 } from "../binary";
import { decodeHtmlEntities } from "../html";
import { normalizeWhitespace } from "../text";
import { type ArchiveEntry } from "../types";
import { extractXmlText } from "./word";
import { join } from "node:path";

const presentationNotesByIndex = (entries: ArchiveEntry[]) =>
  new Map(
    entries
      .filter(
        (entry) =>
          entry.path.startsWith("ppt/notesSlides/") &&
          entry.path.endsWith(".xml"),
      )
      .sort((left, right) => left.path.localeCompare(right.path))
      .map((entry) => {
        const indexMatch = entry.path.match(/notesSlide(\d+)\.xml$/i);
        const index = Number(indexMatch?.[1] ?? "0") - 1;
        return [
          index,
          normalizeWhitespace(extractXmlText(decodeUtf8(entry.data))),
        ] as const;
      })
      .filter((entry) => entry[0] >= 0 && Boolean(entry[1])),
  );

export const presentationSlides = (entries: ArchiveEntry[]) => {
  const notesByIndex = presentationNotesByIndex(entries);

  return entries
    .filter(
      (entry) =>
        entry.path.startsWith("ppt/slides/") && entry.path.endsWith(".xml"),
    )
    .sort((left, right) =>
      left.path.localeCompare(right.path, undefined, { numeric: true }),
    )
    .map((entry, index) => {
      const textRuns = [
        ...decodeUtf8(entry.data).matchAll(
          /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gi,
        ),
      ]
        .map((match) => normalizeWhitespace(decodeHtmlEntities(match[1] ?? "")))
        .filter(Boolean);
      const slideTitle = textRuns[0];
      const slideBodyText = normalizeWhitespace(textRuns.slice(1).join("\n"));
      const slideText = normalizeWhitespace(
        [slideTitle, slideBodyText].filter(Boolean).join("\n"),
      );
      const notesText = notesByIndex.get(index);
      const text = normalizeWhitespace(
        [slideText, notesText ? `Speaker notes: ${notesText}` : ""]
          .filter(Boolean)
          .join("\n"),
      );

      return {
        index,
        slideBodyText,
        slideTitle,
        notesText,
        text,
      };
    })
    .filter((slide) => Boolean(slide.text));
};

export const presentationText = (entries: ArchiveEntry[]) =>
  normalizeWhitespace(
    presentationSlides(entries)
      .map((slide) => slide.text)
      .join("\n\n"),
  );

export const presentationSlideCount = (entries: ArchiveEntry[]) =>
  entries.filter(
    (entry) =>
      entry.path.startsWith("ppt/slides/") && entry.path.endsWith(".xml"),
  ).length;
