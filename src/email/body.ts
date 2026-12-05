import { extractMainHtmlContent, stripHtmlTags } from "../html";
import { normalizeWhitespace } from "../text";
import { normalizeEmailTimestamp, parseEmailAddressList } from "./headers";
import { join } from "node:path";

export type EmailBodySection = {
  kind: "authored_text" | "forwarded_headers" | "quoted_history" | "signature";
  text: string;
  forwardedHeaderFields?: Record<string, string>;
  forwardedFromAddress?: string;
  forwardedFromDisplayName?: string;
  forwardedToAddresses?: string[];
  forwardedCcAddresses?: string[];
  forwardedBccAddresses?: string[];
  forwardedReplyToAddresses?: string[];
  forwardedParticipantAddresses?: string[];
  forwardedSubject?: string;
  forwardedDate?: string;
  forwardedTimestamp?: string;
  quotedDepth?: number;
};

const EMAIL_FORWARDED_HEADER_PATTERN =
  /^(?:from|sent|to|cc|bcc|subject|date|reply-to):\s+/i;

const EMAIL_FORWARDED_SEPARATOR_PATTERN =
  /^-{2,}\s*forwarded message\s*-{2,}$/i;

const EMAIL_HTML_QUOTE_OPEN_TOKEN = "[[ABS_EMAIL_QUOTE_OPEN]]";

const EMAIL_HTML_QUOTE_CLOSE_TOKEN = "[[ABS_EMAIL_QUOTE_CLOSE]]";

// Attribution lines that open a quoted reply, across the clients and locales
// that actually appear in mail. Promoted from a host implementation that had
// grown these cases in production; the previous single `on .+wrote:` pattern
// missed the "at <time>" variant, Original Message rules, underscore rules and
// every non-English client.
const EMAIL_ATTRIBUTION_PATTERNS = [
  /^on\s.+\bwrote:$/iu,
  /^on\s.+\bat\s.+\bwrote:$/iu,
  /^-+\s*original message\s*-+$/iu,
  // NB: no "---- Forwarded message ----" rule here. The host implementation
  // this was promoted from lumped that in with quoted history, but the
  // forwarded-separator handling below classifies it as forwarded_headers,
  // which is strictly more precise — claiming it here would regress that.
  /^_{5,}$/u,
  /^el\s.+\bescribió:$/iu,
  /^le\s.+\ba écrit\s*:$/iu,
];

// RFC 3676 §4.3: a line of exactly "-- " opens the sender's signature block.
const EMAIL_SIGNATURE_DELIMITER = /^--\s?$/u;

const classifyEmailBodyLine = (
  line: string,
  currentKind?: EmailBodySection["kind"],
): EmailBodySection["kind"] | undefined => {
  const trimmed = line.trim();
  if (!trimmed) {
    return currentKind;
  }
  // Both are terminal: everything after the delimiter belongs to the block.
  if (currentKind === "signature") {
    return "signature";
  }
  if (EMAIL_SIGNATURE_DELIMITER.test(line)) {
    return "signature";
  }
  if (/^>+/.test(trimmed)) {
    return "quoted_history";
  }
  if (EMAIL_ATTRIBUTION_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return "quoted_history";
  }
  if (EMAIL_FORWARDED_SEPARATOR_PATTERN.test(trimmed)) {
    return "forwarded_headers";
  }
  if (
    currentKind === "forwarded_headers" &&
    (EMAIL_FORWARDED_HEADER_PATTERN.test(trimmed) ||
      /^[A-Za-z-]+:\s+\S+/.test(trimmed))
  ) {
    return "forwarded_headers";
  }
  if (EMAIL_FORWARDED_HEADER_PATTERN.test(trimmed)) {
    return "forwarded_headers";
  }
  return "authored_text";
};

const parseEmailForwardedHeaderFields = (lines: string[]) => {
  const fields: Record<string, string> = {};

  for (const line of lines) {
    const trimmed = line.trim();
    const match = trimmed.match(/^([A-Za-z-]+):\s*(.+)$/);
    if (!match) {
      continue;
    }
    const key = normalizeWhitespace(match[1] ?? "").toLowerCase();
    const value = normalizeWhitespace(match[2] ?? "");
    if (!key || !value) {
      continue;
    }
    fields[key] = value;
  }

  return Object.keys(fields).length > 0 ? fields : undefined;
};

const parseForwardedHeaderMetadata = (lines: string[]) => {
  const forwardedHeaderFields = parseEmailForwardedHeaderFields(lines);
  const from = forwardedHeaderFields?.from;
  const to = forwardedHeaderFields?.to;
  const cc = forwardedHeaderFields?.cc;
  const bcc = forwardedHeaderFields?.bcc;
  const replyTo = forwardedHeaderFields?.["reply-to"];
  const fromParsed = parseEmailAddressList(from);
  const toParsed = parseEmailAddressList(to);
  const ccParsed = parseEmailAddressList(cc);
  const bccParsed = parseEmailAddressList(bcc);
  const replyToParsed = parseEmailAddressList(replyTo);
  const forwardedParticipantAddresses = [
    ...new Set([
      ...fromParsed.addresses,
      ...toParsed.addresses,
      ...ccParsed.addresses,
      ...bccParsed.addresses,
      ...replyToParsed.addresses,
    ]),
  ];

  return {
    ...(forwardedHeaderFields ? { forwardedHeaderFields } : {}),
    ...(fromParsed.addresses[0]
      ? { forwardedFromAddress: fromParsed.addresses[0] }
      : {}),
    ...(fromParsed.displayNames[0]
      ? { forwardedFromDisplayName: fromParsed.displayNames[0] }
      : {}),
    ...(toParsed.addresses.length > 0
      ? { forwardedToAddresses: toParsed.addresses }
      : {}),
    ...(ccParsed.addresses.length > 0
      ? { forwardedCcAddresses: ccParsed.addresses }
      : {}),
    ...(bccParsed.addresses.length > 0
      ? { forwardedBccAddresses: bccParsed.addresses }
      : {}),
    ...(replyToParsed.addresses.length > 0
      ? { forwardedReplyToAddresses: replyToParsed.addresses }
      : {}),
    ...(forwardedParticipantAddresses.length > 0
      ? { forwardedParticipantAddresses }
      : {}),
    ...(forwardedHeaderFields?.subject
      ? { forwardedSubject: forwardedHeaderFields.subject }
      : {}),
    ...(forwardedHeaderFields?.date
      ? { forwardedDate: forwardedHeaderFields.date }
      : {}),
    ...(forwardedHeaderFields?.date
      ? {
          forwardedTimestamp: normalizeEmailTimestamp(
            forwardedHeaderFields.date,
          ),
        }
      : {}),
  };
};

const getEmailQuotedDepth = (lines: string[]) => {
  let depth = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^on .+wrote:$/i.test(trimmed)) {
      depth = Math.max(depth, 1);
      continue;
    }
    const quoteDepth = (trimmed.match(/^>+/)?.[0].length ?? 0) || 0;
    depth = Math.max(depth, quoteDepth);
  }
  return depth || undefined;
};

export const parseEmailBodySections = (text: string): EmailBodySection[] => {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const sections: EmailBodySection[] = [];
  let currentKind: EmailBodySection["kind"] | undefined;
  let currentLines: string[] = [];

  const pushCurrent = () => {
    if (!currentKind) {
      currentLines = [];
      return;
    }
    const sectionText = normalizeWhitespace(currentLines.join("\n"));
    if (sectionText) {
      sections.push({
        ...(currentKind === "quoted_history"
          ? {
              quotedDepth: getEmailQuotedDepth(currentLines),
            }
          : {}),
        ...(currentKind === "forwarded_headers"
          ? parseForwardedHeaderMetadata(currentLines)
          : {}),
        kind: currentKind,
        text: sectionText,
      });
    }
    currentKind = undefined;
    currentLines = [];
  };

  for (const line of lines) {
    const nextKind = classifyEmailBodyLine(line, currentKind);
    if (!nextKind) {
      continue;
    }
    if (
      currentKind === "forwarded_headers" &&
      nextKind === "forwarded_headers" &&
      EMAIL_FORWARDED_SEPARATOR_PATTERN.test(line.trim()) &&
      currentLines.some((entry) => normalizeWhitespace(entry).length > 0)
    ) {
      pushCurrent();
      currentKind = "forwarded_headers";
      currentLines.push(line);
      continue;
    }
    if (!currentKind) {
      currentKind = nextKind;
      currentLines.push(line);
      continue;
    }
    if (nextKind !== currentKind) {
      pushCurrent();
      currentKind = nextKind;
    }
    currentLines.push(line);
  }

  pushCurrent();

  const merged: EmailBodySection[] = [];
  for (const section of sections) {
    const previous = merged.at(-1);
    if (
      previous &&
      previous.kind === section.kind &&
      section.kind !== "forwarded_headers"
    ) {
      previous.text = normalizeWhitespace(
        `${previous.text}\n\n${section.text}`,
      );
      if (
        section.kind === "quoted_history" &&
        typeof section.quotedDepth === "number"
      ) {
        previous.quotedDepth = Math.max(
          previous.quotedDepth ?? 0,
          section.quotedDepth,
        );
      }
      continue;
    }
    merged.push({ ...section });
  }

  return merged;
};

export const stripEmailHtml = (value: string) => {
  const focused = extractMainHtmlContent(value)
    .replace(/<blockquote\b[^>]*>/gi, `\n${EMAIL_HTML_QUOTE_OPEN_TOKEN}\n`)
    .replace(/<\/blockquote>/gi, `\n${EMAIL_HTML_QUOTE_CLOSE_TOKEN}\n`);
  const stripped = stripHtmlTags(focused);
  const lines = stripped.replace(/\r\n?/g, "\n").split("\n");
  const rendered: string[] = [];
  let quotedDepth = 0;

  for (const line of lines) {
    const trimmed = normalizeWhitespace(line);
    if (!trimmed) {
      if (rendered.at(-1) !== "") {
        rendered.push("");
      }
      continue;
    }
    if (trimmed === EMAIL_HTML_QUOTE_OPEN_TOKEN) {
      quotedDepth += 1;
      continue;
    }
    if (trimmed === EMAIL_HTML_QUOTE_CLOSE_TOKEN) {
      quotedDepth = Math.max(quotedDepth - 1, 0);
      continue;
    }

    const prefixed =
      quotedDepth > 0 ? `${">".repeat(quotedDepth)} ${trimmed}` : trimmed;
    rendered.push(prefixed);
  }

  return normalizeWhitespace(rendered.join("\n").replace(/\n{2,}/g, "\n"));
};

const scoreEmailBodyCandidate = (candidate: string | undefined) => {
  if (!candidate) {
    return Number.NEGATIVE_INFINITY;
  }

  const sections = parseEmailBodySections(candidate);
  // Rank by how much the candidate says that is NEW. This used to be inverted —
  // +8 per forwarded block and +6 per quoted block against +1 for authored text
  // — so for multipart/alternative the HTML part, which carries the whole
  // <blockquote> chain, always beat a clean text/plain part. That is backwards
  // for retrieval and for an embedding bill: it selected the copy with the most
  // duplicated history in it.
  const authoredChars = sections
    .filter((section) => section.kind === "authored_text")
    .reduce((total, section) => total + section.text.trim().length, 0);

  return authoredChars * 10 + Math.min(candidate.length, 5_000) / 1_000;
};

export const choosePreferredEmailBodyText = (
  htmlText: string | undefined,
  plainText: string | undefined,
) => {
  const htmlScore = scoreEmailBodyCandidate(htmlText);
  const plainScore = scoreEmailBodyCandidate(plainText);

  return htmlScore >= plainScore ? htmlText : plainText;
};

export const chooseEmailBodyCandidate = (
  current: string | undefined,
  candidate: string | undefined,
) => {
  if (!candidate) {
    return current;
  }
  if (!current) {
    return candidate;
  }

  return candidate.length > current.length ? candidate : current;
};
