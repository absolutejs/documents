import { createHash } from "node:crypto";
const DOCUMENT_SLUG_MAX_LENGTH = 48;

export const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, DOCUMENT_SLUG_MAX_LENGTH) || "document";

/** A display slug is not an identity: truncation, punctuation and case are lossy. */
export const documentIdentity = (
  value: string,
  page?: number,
  region?: number,
) =>
  `${slugify(value)}-${createHash("sha256")
    .update(
      page === undefined
        ? value
        : JSON.stringify([value, page, region ?? null]),
    )
    .digest("hex")}`;
