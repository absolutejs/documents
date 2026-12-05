import { decodeUtf8 } from "../binary";
import { normalizeWhitespace } from "../text";

// RFC 2047 encoded-words: =?charset?B|Q?text?=. Undecoded, these poison every
// header they appear in — subject, display names, and (because threadKey is
// derived from the subject) thread grouping itself, which is how two unrelated
// encoded subjects can collide or one thread can split.
const RFC2047_WORD = /=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g;

const decodeEncodedWord = (charset: string, encoding: string, text: string) => {
  const bytes =
    encoding.toUpperCase() === "B"
      ? Buffer.from(text, "base64")
      : // Q differs from plain quoted-printable in exactly one way: `_` is a
        // space. latin1 for the same reason as decodeEmailPartBody.
        Buffer.from(decodeQuotedPrintable(text.replace(/_/g, " ")), "latin1");

  try {
    return new TextDecoder(charset.trim().toLowerCase()).decode(bytes);
  } catch {
    // Unknown charset — utf8 is the best available guess, and still beats
    // leaving the raw =?...?= in place.
    return bytes.toString("utf8");
  }
};

const decodeRfc2047 = (value: string) =>
  value.includes("=?")
    ? value
        // Whitespace separating two adjacent encoded-words is not content
        // (RFC 2047 s6.2), so it must go before decoding splits them apart.
        .replace(/\?=\s+=\?/g, "?==?")
        .replace(
          RFC2047_WORD,
          (_match, charset: string, enc: string, text: string) =>
            decodeEncodedWord(charset, enc, text),
        )
    : value;

export const parseHeaderBlock = (headerBlock: string) => {
  const unfolded = headerBlock.replace(/\n[ \t]+/g, " ");
  const headers = new Map<string, string>();

  for (const line of unfolded.split("\n")) {
    const separator = line.indexOf(":");
    if (separator < 0) {
      continue;
    }

    headers.set(
      line.slice(0, separator).trim().toLowerCase(),
      decodeRfc2047(line.slice(separator + 1).trim()),
    );
  }

  return headers;
};

const decodeQuotedPrintable = (value: string) =>
  value
    .replace(/=\r?\n/g, "")
    .replace(/=([0-9A-F]{2})/gi, (_match, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );

export const decodeEmailPartBody = (
  body: string,
  encoding: string | undefined,
) => {
  const normalizedEncoding = encoding?.toLowerCase();
  const trimmed = body.trim();

  if (normalizedEncoding === "base64") {
    return new Uint8Array(Buffer.from(trimmed.replace(/\s+/g, ""), "base64"));
  }

  if (normalizedEncoding === "quoted-printable") {
    // latin1, NOT utf8. decodeQuotedPrintable turns each =XX into a char whose
    // code IS that byte, so the string is a byte sequence, not text. Reading it
    // back as utf8 re-encoded every char above 0x7F a second time: =C3=A9 ("é")
    // became U+00C3 U+00A9 and embedded as "Ã©".
    return new Uint8Array(Buffer.from(decodeQuotedPrintable(body), "latin1"));
  }

  // latin1 to match decodeLatin1 above: the body string holds bytes, not text,
  // so utf8 here would re-encode everything above 0x7F a second time.
  return new Uint8Array(Buffer.from(body, "latin1"));
};

// Content-Type: text/plain; charset="iso-8859-1"
const parseMimeCharset = (contentType: string | undefined) =>
  contentType?.match(/charset\s*=\s*"?([^";\s]+)"?/i)?.[1];

/**
 * Decode a part's bytes using the charset it DECLARED, not utf8.
 *
 * Every part body was read as utf8 regardless, so a Shift-JIS, ISO-8859-1 or
 * windows-1252 message decoded into replacement characters and mojibake and was
 * embedded that way — unsearchable, and worse than useless in a vector.
 * Unknown or unsupported labels fall back to utf8, which is what the code did
 * unconditionally before, so this can only improve on the previous behaviour.
 */
export const decodeWithCharset = (
  data: Uint8Array,
  contentType: string | undefined,
) => {
  const charset = parseMimeCharset(contentType)?.trim().toLowerCase();
  if (!charset || charset === "utf-8" || charset === "utf8") {
    return decodeUtf8(data);
  }

  try {
    return new TextDecoder(charset).decode(data);
  } catch {
    return decodeUtf8(data);
  }
};

export const parseMimeBoundary = (contentType: string | undefined) => {
  const match = contentType?.match(/boundary="?([^";]+)"?/i);
  return match?.[1];
};

const EMAIL_ATTACHMENT_EXTENSION_BY_CONTENT_TYPE: Record<string, string> = {
  "application/gzip": ".gz",
  "application/json": ".json",
  "application/pdf": ".pdf",
  "application/rtf": ".rtf",
  "application/zip": ".zip",
  "application/x-gzip": ".gz",
  "application/xml": ".xml",
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/svg+xml": ".svg",
  "message/rfc822": ".eml",
  "text/csv": ".csv",
  "text/html": ".html",
  "text/markdown": ".md",
  "text/plain": ".txt",
  "text/tsv": ".tsv",
  "text/xml": ".xml",
};

export const normalizeEmailContentId = (value: string | undefined) => {
  const normalized = normalizeWhitespace(value ?? "")
    .replace(/^cid:/i, "")
    .replace(/^<|>$/g, "");
  return normalized ? `<${normalized}>` : undefined;
};

const inferEmailAttachmentExtension = (contentType: string | undefined) => {
  if (!contentType) {
    return ".bin";
  }

  const normalized = contentType.split(";")[0]?.trim().toLowerCase();
  return (
    (normalized
      ? EMAIL_ATTACHMENT_EXTENSION_BY_CONTENT_TYPE[normalized]
      : undefined) ?? ".bin"
  );
};

export const inferEmailAttachmentName = ({
  contentId,
  contentLocation,
  contentType,
  filename,
}: {
  contentId?: string;
  contentLocation?: string;
  contentType?: string;
  filename?: string;
}) => {
  if (filename) {
    return filename;
  }

  if (contentLocation) {
    const locationHead = contentLocation.split(/[?#]/)[0];
    const normalizedLocation = locationHead?.split(/[/\\]/).pop()?.trim();
    if (normalizedLocation) {
      return normalizedLocation;
    }
  }

  const contentIdToken = contentId
    ?.replace(/^<|>$/g, "")
    .replace(/[^a-z0-9._-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  if (contentIdToken) {
    return `${contentIdToken}${inferEmailAttachmentExtension(contentType)}`;
  }

  return `email-attachment${inferEmailAttachmentExtension(contentType)}`;
};

export const parseEmailEmbeddedResourceReferences = (
  bodyHtml: string | undefined,
) => {
  if (!bodyHtml) {
    return {
      contentIds: [] as string[],
      contentLocations: [] as string[],
    };
  }

  const contentIds = [
    ...new Set(
      Array.from(bodyHtml.matchAll(/cid:([^"'>\s)]+)/gi), (match) =>
        normalizeEmailContentId(match[1]),
      ).filter((value): value is string => Boolean(value)),
    ),
  ];
  const contentLocations = [
    ...new Set(
      Array.from(
        bodyHtml.matchAll(/\b(?:src|href)=["']([^"'#][^"']*)["']/gi),
        (match) => normalizeWhitespace(match[1] ?? ""),
      ).filter(
        (value) =>
          Boolean(value) && !/^(?:https?:|mailto:|data:|cid:)/i.test(value),
      ),
    ),
  ];

  return {
    contentIds,
    contentLocations,
  };
};
