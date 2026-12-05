import { decodeUtf8 } from "../binary";
import { splitEmailMessage } from "./mbox";
import { parseHeaderBlock } from "./mime";
import { join } from "node:path";

export const decodeEmlxMessageData = (data: Uint8Array) => {
  if (data.length === 0) {
    return {
      hasTrailingMetadata: false,
      messageByteLength: 0,
      raw: "",
    };
  }

  let lineEnd = data.indexOf(0x0a);
  if (lineEnd < 0) {
    lineEnd = data.length;
  }
  const headerLine = Buffer.from(data.slice(0, lineEnd))
    .toString("utf8")
    .replace(/\r$/, "")
    .trim();
  const messageByteLength = Number.parseInt(headerLine, 10);
  if (!Number.isFinite(messageByteLength) || messageByteLength <= 0) {
    return {
      hasTrailingMetadata: false,
      messageByteLength: undefined,
      raw: decodeUtf8(data),
    };
  }

  let messageOffset = lineEnd;
  while (
    messageOffset < data.length &&
    (data[messageOffset] === 0x0a || data[messageOffset] === 0x0d)
  ) {
    messageOffset += 1;
  }
  const messageEnd = Math.min(data.length, messageOffset + messageByteLength);
  return {
    hasTrailingMetadata: messageEnd < data.length,
    messageByteLength,
    raw: decodeUtf8(data.slice(messageOffset, messageEnd)),
  };
};

const MAILDIR_FOLDER_NAMES = new Set(["cur", "new"]);

export const isLikelyRawEmailData = (raw: string) => {
  const { headerBlock } = splitEmailMessage(raw);
  if (!headerBlock || !headerBlock.includes(":")) {
    return false;
  }

  const headers = parseHeaderBlock(headerBlock);
  let score = 0;
  for (const name of [
    "from",
    "to",
    "subject",
    "date",
    "message-id",
    "in-reply-to",
    "references",
    "content-type",
    "return-path",
    "delivered-to",
  ]) {
    if (headers.has(name)) {
      score += 1;
    }
  }

  return score >= 2;
};

export const parseMaildirMetadata = (source: string | undefined) => {
  if (!source) {
    return undefined;
  }

  const normalized = source.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  const folderIndex = segments.findLastIndex((segment) =>
    MAILDIR_FOLDER_NAMES.has(segment),
  );
  if (folderIndex < 0) {
    return undefined;
  }

  const folder = segments[folderIndex];
  const fileName = segments.at(-1);
  if (!folder || !fileName) {
    return undefined;
  }

  const [maildirKey, flagSuffix] = fileName.split(":2,");
  const flags = flagSuffix
    ? [...new Set(flagSuffix.split("").filter(Boolean).sort())]
    : [];
  const stateFlags = [
    ...(flags.includes("D") ? ["draft"] : []),
    ...(flags.includes("F") ? ["flagged"] : []),
    ...(flags.includes("P") ? ["passed"] : []),
    ...(flags.includes("R") ? ["replied"] : []),
    ...(flags.includes("S") ? ["read"] : ["unread"]),
    ...(flags.includes("T") ? ["trashed"] : []),
  ];
  const pathSegments = segments.slice(0, folderIndex);
  const containerSource = pathSegments.join("/");
  const familyKey = pathSegments
    .map((segment) => segment.trim().toLowerCase())
    .filter(Boolean)
    .join("/");
  const leaf = pathSegments.at(-1);

  return {
    emailMailboxFormat: "maildir",
    emailMailboxFolder: folder,
    ...(familyKey ? { emailMailboxFamilyKey: familyKey } : {}),
    ...(leaf ? { emailMailboxLeaf: leaf } : {}),
    ...(pathSegments.length > 0
      ? {
          emailMailboxPathDepth: pathSegments.length,
          emailMailboxPathSegments: pathSegments,
        }
      : {}),
    ...(containerSource
      ? { emailMailboxContainerSource: containerSource }
      : {}),
    ...(flags.length > 0 ? { emailMailboxFlags: flags } : {}),
    ...(stateFlags.length > 0 ? { emailMailboxStateFlags: stateFlags } : {}),
    emailMailboxIsDraft: flags.includes("D"),
    emailMailboxIsFlagged: flags.includes("F"),
    emailMailboxIsPassed: flags.includes("P"),
    emailMailboxIsRead: flags.includes("S"),
    emailMailboxIsReplied: flags.includes("R"),
    emailMailboxIsTrashed: flags.includes("T"),
    emailMailboxIsUnread: !flags.includes("S"),
    ...(maildirKey ? { emailMailboxKey: maildirKey } : {}),
  };
};
