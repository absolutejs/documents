import { normalizeWhitespace } from "./text";
import { type TranscriptionResult } from "./types";

const MAX_MEDIA_GROUP_CONTINUITY_GAP_MS = 3_000;

const MAX_MEDIA_BRIDGED_UNKNOWN_SEGMENTS = 2;

export const formatMediaTimestampForIngest = (value: number | undefined) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }

  const totalSeconds = Math.floor(value / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const milliseconds = Math.floor(value % 1000);

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(
    2,
    "0",
  )}.${String(milliseconds).padStart(3, "0")}`;
};

export const normalizeMediaSpeaker = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0
    ? normalizeWhitespace(value)
    : undefined;

const canonicalMediaSpeakerKey = (value: unknown) => {
  const normalized = normalizeMediaSpeaker(value);
  return typeof normalized === "string"
    ? normalized.toLowerCase().replace(/[^a-z0-9]+/gi, "")
    : undefined;
};

const normalizeMediaTimestamp = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;

const normalizeMediaSegmentWindow = (
  startMs: number | undefined,
  endMs: number | undefined,
) => {
  if (typeof startMs !== "number" && typeof endMs !== "number") {
    return { endMs, startMs };
  }

  if (
    typeof startMs === "number" &&
    typeof endMs === "number" &&
    endMs < startMs
  ) {
    return {
      startMs: undefined,
      endMs: undefined,
    };
  }

  return {
    startMs,
    endMs,
  };
};

const canonicalMediaChannel = (value: unknown) => {
  if (typeof value !== "string") {
    return undefined;
  }

  switch (
    value
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, "")
  ) {
    case "l":
    case "left":
    case "ch1":
    case "channel1":
    case "one":
      return "left";
    case "r":
    case "right":
    case "ch2":
    case "channel2":
    case "two":
      return "right";
    case "m":
    case "mono":
    case "center":
    case "centre":
    case "middle":
      return "mono";
    default:
      return value.trim().toLowerCase();
  }
};

const normalizeMediaChannel = (value: unknown) => canonicalMediaChannel(value);

export type TranscriptSegmentWithText = NonNullable<
  TranscriptionResult["segments"]
>[number];

type MediaSegmentGroup = {
  channel?: string;
  endMs?: number;
  segments: TranscriptSegmentWithText[];
  speaker?: string;
  speakerKey?: string;
  startMs?: number;
};

export const buildMediaTimestampBoundary = (
  segments: MediaSegmentGroup["segments"],
) => {
  let startMs: number | undefined;
  let endMs: number | undefined;

  for (const segment of segments) {
    if (
      typeof segment.startMs === "number" &&
      Number.isFinite(segment.startMs)
    ) {
      startMs =
        typeof startMs === "number"
          ? Math.min(startMs, segment.startMs)
          : segment.startMs;
    }
  }

  for (const segment of segments) {
    if (typeof segment.endMs === "number" && Number.isFinite(segment.endMs)) {
      endMs =
        typeof endMs === "number"
          ? Math.max(endMs, segment.endMs)
          : segment.endMs;
    }
  }

  return { endMs, startMs };
};

export const buildMediaSegmentGapFromPrevious = (
  startMs: number | undefined,
  previousGroupEndMs: number | undefined,
) => {
  if (
    typeof startMs !== "number" ||
    typeof previousGroupEndMs !== "number" ||
    !Number.isFinite(startMs) ||
    !Number.isFinite(previousGroupEndMs)
  ) {
    return undefined;
  }

  // Only reward true adjacency or forward gaps. Overlaps should not look like
  // gapless continuity because reranking treats a zero gap as the strongest case.
  if (startMs < previousGroupEndMs) {
    return undefined;
  }

  return startMs - previousGroupEndMs;
};

export const buildMediaSegmentGapToNext = (
  endMs: number | undefined,
  nextGroupStartMs: number | undefined,
) => {
  if (
    typeof endMs !== "number" ||
    typeof nextGroupStartMs !== "number" ||
    !Number.isFinite(endMs) ||
    !Number.isFinite(nextGroupStartMs)
  ) {
    return undefined;
  }

  // Mirror previous-gap semantics: only reward true forward adjacency or gaps.
  // Overlaps should not look like gapless continuity.
  if (nextGroupStartMs < endMs) {
    return undefined;
  }

  return nextGroupStartMs - endMs;
};

export const normalizeMediaSegment = (
  segment: NonNullable<TranscriptionResult["segments"]>[number],
): TranscriptSegmentWithText => {
  const normalizedTimestampWindow = normalizeMediaSegmentWindow(
    normalizeMediaTimestamp(segment.startMs),
    normalizeMediaTimestamp(segment.endMs),
  );

  return {
    ...segment,
    speaker: normalizeMediaSpeaker(segment.speaker),
    channel: canonicalMediaChannel(segment.channel),
    ...normalizedTimestampWindow,
  };
};

const hasMediaSegmentTiming = (
  segment: Pick<TranscriptSegmentWithText, "startMs" | "endMs"> | undefined,
) =>
  Boolean(
    segment &&
    ((typeof segment.startMs === "number" &&
      Number.isFinite(segment.startMs)) ||
      (typeof segment.endMs === "number" && Number.isFinite(segment.endMs))),
  );

export const sortMediaTranscriptSegments = (
  segments: TranscriptSegmentWithText[],
) => {
  const sortTimedRun = (
    run: Array<{
      index: number;
      segment: TranscriptSegmentWithText;
    }>,
  ) =>
    run.sort((left, right) => {
      const leftStart = left.segment.startMs;
      const rightStart = right.segment.startMs;
      const leftHasStart =
        typeof leftStart === "number" && Number.isFinite(leftStart);
      const rightHasStart =
        typeof rightStart === "number" && Number.isFinite(rightStart);

      if (leftHasStart && rightHasStart && leftStart !== rightStart) {
        return leftStart - rightStart;
      }

      if (leftHasStart !== rightHasStart) {
        return leftHasStart ? -1 : 1;
      }

      const leftEnd = left.segment.endMs;
      const rightEnd = right.segment.endMs;
      const leftHasEnd =
        typeof leftEnd === "number" && Number.isFinite(leftEnd);
      const rightHasEnd =
        typeof rightEnd === "number" && Number.isFinite(rightEnd);

      if (leftHasEnd && rightHasEnd && leftEnd !== rightEnd) {
        return leftEnd - rightEnd;
      }

      if (leftHasEnd !== rightHasEnd) {
        return leftHasEnd ? -1 : 1;
      }

      return left.index - right.index;
    });

  const ordered: TranscriptSegmentWithText[] = [];
  let timedRun: Array<{
    index: number;
    segment: TranscriptSegmentWithText;
  }> = [];

  for (const [index, segment] of segments.entries()) {
    if (hasMediaSegmentTiming(segment)) {
      timedRun.push({ index, segment });
      continue;
    }

    if (timedRun.length > 0) {
      ordered.push(...sortTimedRun(timedRun).map((entry) => entry.segment));
      timedRun = [];
    }

    ordered.push(segment);
  }

  if (timedRun.length > 0) {
    ordered.push(...sortTimedRun(timedRun).map((entry) => entry.segment));
  }

  return ordered;
};

const findNextInformativeMediaSegment = (
  segments: TranscriptSegmentWithText[],
  resolveValue: (segment: TranscriptSegmentWithText) => string | undefined,
) => {
  let unknownSegments = 0;

  for (const segment of segments) {
    if (!segment || typeof segment !== "object") {
      continue;
    }

    if (normalizeWhitespace(segment.text ?? "").length === 0) {
      continue;
    }

    const value = resolveValue(segment);
    if (typeof value === "string" && value.length > 0) {
      return value;
    }

    unknownSegments += 1;
    if (unknownSegments > MAX_MEDIA_BRIDGED_UNKNOWN_SEGMENTS) {
      return undefined;
    }
  }

  return undefined;
};

export const groupTranscriptSegments = (
  segments: TranscriptSegmentWithText[],
) => {
  const groups: MediaSegmentGroup[] = [];

  for (const [index, segment] of segments.entries()) {
    if (!segment || typeof segment !== "object") {
      continue;
    }

    const text = normalizeWhitespace(segment.text ?? "");
    if (!text) {
      continue;
    }

    let speaker = normalizeMediaSpeaker(segment.speaker);
    let speakerKey = canonicalMediaSpeakerKey(segment.speaker);
    let channel = normalizeMediaChannel(segment.channel);
    const lastGroup = groups.at(-1);
    const remainingSegments = segments.slice(index + 1);
    const nextSpeakerKey = findNextInformativeMediaSegment(
      remainingSegments,
      (candidate) => canonicalMediaSpeakerKey(candidate.speaker),
    );
    const nextChannel = findNextInformativeMediaSegment(
      remainingSegments,
      (candidate) => normalizeMediaChannel(candidate.channel),
    );
    if (
      !speakerKey &&
      !channel &&
      lastGroup?.speakerKey &&
      lastGroup.channel &&
      nextSpeakerKey === lastGroup.speakerKey &&
      nextChannel === lastGroup.channel
    ) {
      speakerKey = lastGroup.speakerKey;
      speaker = lastGroup.speaker;
      channel = lastGroup.channel;
    }
    if (
      !speakerKey &&
      lastGroup?.speakerKey &&
      lastGroup.channel === channel &&
      nextSpeakerKey === lastGroup.speakerKey &&
      nextChannel === channel
    ) {
      speakerKey = lastGroup.speakerKey;
      speaker = lastGroup.speaker;
    }
    if (
      !channel &&
      lastGroup?.channel &&
      lastGroup.speakerKey === speakerKey &&
      nextChannel === lastGroup.channel &&
      nextSpeakerKey === speakerKey
    ) {
      channel = lastGroup.channel;
    }
    const shouldSplitForTimingModeChange =
      hasMediaSegmentTiming(segment) !== hasMediaSegmentTiming(lastGroup);
    const shouldSplitForGap =
      typeof segment.startMs === "number" &&
      typeof lastGroup?.endMs === "number" &&
      Number.isFinite(segment.startMs) &&
      Number.isFinite(lastGroup.endMs) &&
      segment.startMs - lastGroup.endMs > MAX_MEDIA_GROUP_CONTINUITY_GAP_MS;
    if (
      !lastGroup ||
      lastGroup.speakerKey !== speakerKey ||
      lastGroup.channel !== channel ||
      shouldSplitForTimingModeChange ||
      shouldSplitForGap
    ) {
      groups.push({
        channel,
        endMs: segment.endMs,
        segments: [segment],
        speaker,
        speakerKey,
        startMs: segment.startMs,
      });
      continue;
    }

    lastGroup.endMs =
      typeof segment.endMs === "number" && Number.isFinite(segment.endMs)
        ? segment.endMs
        : lastGroup.endMs;
    lastGroup.segments.push(segment);
    if (
      typeof segment.startMs === "number" &&
      Number.isFinite(segment.startMs)
    ) {
      if (
        typeof lastGroup.startMs !== "number" ||
        !Number.isFinite(lastGroup.startMs) ||
        segment.startMs < lastGroup.startMs
      ) {
        lastGroup.startMs = segment.startMs;
      }
    }
  }

  return groups;
};
