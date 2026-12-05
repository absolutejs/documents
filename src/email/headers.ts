import { normalizeWhitespace } from "../text";

type EmailMessageLineageEntry = {
  attachmentSource?: string;
  messageId?: string;
  messageSource?: string;
  messageSourceKind?: string;
  threadKey?: string;
};

type ParsedEmailAddressEntry = {
  address: string;
  displayName?: string;
  raw: string;
};

export const parseEmailAddressList = (value: string | undefined) => {
  if (!value) {
    return {
      addresses: [] as string[],
      displayNames: [] as string[],
      entries: [] as ParsedEmailAddressEntry[],
    };
  }

  const tokens = value
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((entry) => normalizeWhitespace(entry))
    .filter(Boolean);
  const entries = tokens
    .map((entry) => {
      const angleMatch = entry.match(/^(.*?)(?:<([^>]+)>)$/);
      if (angleMatch) {
        const address = normalizeWhitespace(
          angleMatch[2]?.trim().toLowerCase() ?? "",
        );
        if (!address) {
          return undefined;
        }
        const displayName = normalizeWhitespace(
          (angleMatch[1] ?? "").trim().replace(/^"+|"+$/g, ""),
        );
        return {
          address,
          ...(displayName ? { displayName } : {}),
          raw: entry,
        };
      }
      const bareAddressMatch =
        entry.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i)?.[0] ?? "";
      const address = normalizeWhitespace(
        bareAddressMatch.trim().toLowerCase(),
      );
      if (!address) {
        return undefined;
      }
      const displayName = normalizeWhitespace(
        entry.replace(bareAddressMatch, "").replace(/[()"]/g, ""),
      );
      return {
        address,
        ...(displayName ? { displayName } : {}),
        raw: entry,
      };
    })
    .filter((entry): entry is ParsedEmailAddressEntry => Boolean(entry));

  return {
    addresses: entries.map((entry) => entry.address),
    displayNames: entries
      .map((entry) => entry.displayName)
      .filter((value): value is string => typeof value === "string"),
    entries,
  };
};

export const normalizeEmailTimestamp = (value: string | undefined) => {
  if (!value) {
    return undefined;
  }

  const candidates = [
    value,
    value
      .replace(/\bat\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim(),
    `${value
      .replace(/\bat\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim()} UTC`,
  ];

  for (const candidate of candidates) {
    const timestamp = Date.parse(candidate);
    if (Number.isFinite(timestamp)) {
      return new Date(timestamp).toISOString();
    }
  }

  return undefined;
};

export const parseEmailMessageLineage = (
  metadata?: Record<string, unknown>,
): EmailMessageLineageEntry[] => {
  if (!Array.isArray(metadata?.emailMessageLineage)) {
    return [];
  }

  return metadata.emailMessageLineage
    .map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return undefined;
      }

      const attachmentSource =
        typeof entry.attachmentSource === "string" &&
        entry.attachmentSource.length > 0
          ? entry.attachmentSource
          : undefined;
      const messageId =
        typeof entry.messageId === "string" && entry.messageId.length > 0
          ? entry.messageId
          : undefined;
      const messageSource =
        typeof entry.messageSource === "string" &&
        entry.messageSource.length > 0
          ? entry.messageSource
          : undefined;
      const messageSourceKind =
        typeof entry.messageSourceKind === "string" &&
        entry.messageSourceKind.length > 0
          ? entry.messageSourceKind
          : undefined;
      const threadKey =
        typeof entry.threadKey === "string" && entry.threadKey.length > 0
          ? entry.threadKey
          : undefined;

      if (
        !attachmentSource &&
        !messageId &&
        !messageSource &&
        !messageSourceKind &&
        !threadKey
      ) {
        return undefined;
      }

      return {
        ...(attachmentSource ? { attachmentSource } : {}),
        ...(messageId ? { messageId } : {}),
        ...(messageSource ? { messageSource } : {}),
        ...(messageSourceKind ? { messageSourceKind } : {}),
        ...(threadKey ? { threadKey } : {}),
      };
    })
    .filter((entry): entry is EmailMessageLineageEntry => Boolean(entry));
};
