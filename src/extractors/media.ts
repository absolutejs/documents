import { DEFAULT_BINARY_NAME } from "../formats";
import { documentIdentity, slugify } from "../identity";
import {
  buildMediaSegmentGapFromPrevious,
  buildMediaSegmentGapToNext,
  buildMediaTimestampBoundary,
  formatMediaTimestampForIngest,
  groupTranscriptSegments,
  normalizeMediaSegment,
  normalizeMediaSpeaker,
  sortMediaTranscriptSegments,
  type TranscriptSegmentWithText,
} from "../media";
import { normalizeWhitespace } from "../text";
import {
  type ExtractedDocument,
  type FileExtractor,
  type MediaTranscriber,
  type ExtractionInput,
  type TranscriptionResult,
} from "../types";
import { mediaExtractorSupports } from "./supports";
import { join } from "node:path";
import { recordDocumentsCall } from "../healthLog";

export const createMediaFileExtractor = (
  transcriber: MediaTranscriber & { trust: "local" },
): FileExtractor => {
  if (transcriber.trust !== "local")
    throw Error("Unmanaged transcription requires trusted local work");
  return {
    name: `absolute_media:${transcriber.name}`,
    supports: mediaExtractorSupports,
    extract: async (input) => {
      const result = await recordDocumentsCall(
        "transcription",
        transcriber.name,
        () => transcriber.transcribe(input),
        (result) => typeof result?.text === "string",
      );
      return mediaDocuments(input, result);
    },
  };
};
export function mediaDocuments(
  input: ExtractionInput,
  result: TranscriptionResult,
): ExtractedDocument[] {
  if (
    typeof result.text !== "string" ||
    Buffer.byteLength(result.text) > 4194304 ||
    (result.segments?.length ?? 0) > 10000
  )
    throw Error("Transcript exceeds limits");
  let total = 0;
  for (const segment of result.segments ?? []) {
    if (
      typeof segment?.text !== "string" ||
      (total += Buffer.byteLength(segment.text)) > 4194304
    )
      throw Error("Invalid transcript segment");
  }
  const rawSegments = sortMediaTranscriptSegments(
    (result.segments ?? [])
      .filter((segment): segment is TranscriptSegmentWithText => {
        if (!segment || typeof segment !== "object") {
          return false;
        }

        return normalizeWhitespace(segment.text ?? "").length > 0;
      })
      .map(normalizeMediaSegment),
  );
  const segmentGroups = groupTranscriptSegments(rawSegments);
  const source =
    input.source ??
    input.path ??
    input.name ??
    `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.media.txt`;
  const baseDocumentId = documentIdentity(
    source || input.title || input.name || input.path || DEFAULT_BINARY_NAME,
  );
  const segmentCount = rawSegments.length;
  const mediaDurationMs = rawSegments.reduce<number | undefined>(
    (max, segment) => {
      const endMs =
        typeof segment.endMs === "number" ? segment.endMs : undefined;
      if (typeof endMs !== "number") {
        return max;
      }
      return typeof max === "number" ? Math.max(max, endMs) : endMs;
    },
    undefined,
  );
  const mediaSpeakers = [
    ...new Set(
      rawSegments
        .map((segment) => normalizeMediaSpeaker(segment.speaker))
        .filter((value): value is string => typeof value === "string"),
    ),
  ];
  const segmentDocuments: ExtractedDocument[] = [];
  let previousGroupEndMs: number | undefined;
  for (const [index, segmentGroup] of segmentGroups.entries()) {
    const { endMs, startMs } = buildMediaTimestampBoundary(
      segmentGroup.segments,
    );
    const groupText = normalizeWhitespace(
      segmentGroup.segments
        .map((segment) => normalizeWhitespace(segment.text ?? ""))
        .filter((value) => value.length > 0)
        .join(" "),
    );
    if (!groupText) {
      continue;
    }

    const mediaSegmentStartMs = startMs;
    const mediaSegmentEndMs = endMs;
    const startLabel = formatMediaTimestampForIngest(startMs);
    const endLabel = formatMediaTimestampForIngest(endMs);
    const mediaKind =
      typeof result.metadata?.mediaKind === "string"
        ? result.metadata.mediaKind
        : "media";
    const mediaSegmentGapFromPreviousMs = buildMediaSegmentGapFromPrevious(
      startMs,
      previousGroupEndMs,
    );
    const nextSegmentGroup = segmentGroups[index + 1];
    const nextSegmentGroupStartMs = nextSegmentGroup
      ? buildMediaTimestampBoundary(nextSegmentGroup.segments).startMs
      : undefined;
    const mediaSegmentGapToNextMs = buildMediaSegmentGapToNext(
      endMs,
      nextSegmentGroupStartMs,
    );
    previousGroupEndMs = endMs;
    const mediaSegmentGroupDurationMs =
      typeof endMs === "number" &&
      typeof startMs === "number" &&
      Number.isFinite(endMs) &&
      Number.isFinite(startMs) &&
      endMs >= startMs
        ? endMs - startMs
        : undefined;

    segmentDocuments.push({
      contentType: input.contentType,
      format: "text",
      id: `${baseDocumentId}-segment-${String(index + 1).padStart(2, "0")}`,
      metadata: {
        ...(input.metadata ?? {}),
        ...(result.metadata ?? {}),
        fileKind: "media",
        sourceNativeKind: "media_segment",
        mediaDurationMs,
        mediaSegmentIndex: index,
        mediaSegmentStartMs,
        mediaSegmentEndMs,
        mediaSegmentCount: segmentCount,
        mediaSegmentGroupIndex: index,
        mediaSegmentGroupSize: segmentGroup.segments.length,
        mediaSegmentGroupSpeaker: segmentGroup.speaker,
        mediaChannel: segmentGroup.channel,
        mediaSegmentGroupDurationMs,
        mediaSegmentGapFromPreviousMs,
        mediaSegmentGapToNextMs,
        mediaSegmentGroupStartMs: startMs,
        mediaSegmentGroupEndMs: endMs,
        mediaSegments: segmentGroup.segments,
        startMs: mediaSegmentStartMs,
        endMs: mediaSegmentEndMs,
        ...(mediaSpeakers.length > 0
          ? {
              mediaSpeakerCount: mediaSpeakers.length,
              mediaSpeakers,
            }
          : {}),
        speaker: segmentGroup.speaker,
      },
      source,
      text: normalizeWhitespace(
        `${mediaKind} transcript segment${
          startLabel
            ? ` at timestamp ${startLabel}${endLabel ? ` to ${endLabel}` : ""}`
            : ""
        } from ${
          input.title ?? input.name ?? input.path ?? DEFAULT_BINARY_NAME
        }. ` +
          `${mediaKind} timestamp evidence${
            startLabel
              ? ` ${startLabel}${endLabel ? ` to ${endLabel}` : ""}`
              : ""
          }.` +
          `\n${groupText}`,
      ),
      title: input.title
        ? `${input.title} · ${
            mediaKind[0]?.toUpperCase() + mediaKind.slice(1)
          } segment ${index + 1}`
        : `${mediaKind[0]?.toUpperCase() + mediaKind.slice(1)} segment ${index + 1}`,
    });
  }

  const summaryDocument: ExtractedDocument = {
    contentType: input.contentType,
    format: "text",
    id: baseDocumentId,
    metadata: {
      ...(input.metadata ?? {}),
      ...(result.metadata ?? {}),
      fileKind: "media",
      mediaDurationMs,
      mediaSegmentCount: segmentCount,
      mediaSegments: rawSegments,
      ...(mediaSpeakers.length > 0
        ? {
            mediaSpeakerCount: mediaSpeakers.length,
            mediaSpeakers,
          }
        : {}),
    },
    source,
    text: result.text,
    title: result.title ?? input.title,
  };

  return [summaryDocument, ...segmentDocuments];
}
