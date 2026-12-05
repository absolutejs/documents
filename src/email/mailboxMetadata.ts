import { normalizeWhitespace } from "../text";
import { join } from "node:path";

export const buildMailboxStateMetadata = (stateFlags: string[]) => ({
  ...(stateFlags.length > 0 ? { emailMailboxStateFlags: stateFlags } : {}),
  emailMailboxIsDraft: stateFlags.includes("draft"),
  emailMailboxIsFlagged: stateFlags.includes("flagged"),
  emailMailboxIsPassed: stateFlags.includes("passed"),
  emailMailboxIsRead: stateFlags.includes("read"),
  emailMailboxIsReplied: stateFlags.includes("replied"),
  emailMailboxIsTrashed: stateFlags.includes("trashed"),
  emailMailboxIsUnread: stateFlags.includes("unread"),
});

export const parseMailboxAttachmentNames = (value: string | undefined) => {
  if (!value) {
    return [];
  }

  return value
    .split(/[;,|]+/g)
    .map((entry) => normalizeWhitespace(entry))
    .filter(Boolean);
};

export const parseMailboxStateFlags = (value: string | undefined) => {
  if (!value) {
    return [];
  }

  const tokens = value
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .map((token) => token.trim())
    .filter(Boolean);
  const flags = new Set<string>();
  const add = (flag: string) => flags.add(flag);

  for (const token of tokens) {
    switch (token) {
      case "read":
      case "seen":
        add("read");
        break;
      case "unread":
      case "unseen":
      case "new":
        add("unread");
        break;
      case "flagged":
      case "starred":
      case "important":
        add("flagged");
        break;
      case "replied":
      case "answered":
        add("replied");
        break;
      case "draft":
        add("draft");
        break;
      case "trashed":
      case "trash":
      case "deleted":
        add("trashed");
        break;
      case "passed":
      case "forwarded":
        add("passed");
        break;
    }
  }

  if (!flags.has("read") && !flags.has("unread")) {
    flags.add("unread");
  }

  return [...flags];
};

export const parseMailboxFolderMetadata = (value: string | undefined) => {
  if (!value) {
    return {};
  }

  const pathSegments = value
    .split(/[\\/]+/)
    .map((segment) => normalizeWhitespace(segment))
    .filter(Boolean);
  if (pathSegments.length === 0) {
    return {};
  }

  const familyKey = pathSegments
    .map((segment) => segment.toLowerCase())
    .join("/");
  const leaf = pathSegments.at(-1);

  return {
    emailMailboxFamilyKey: familyKey,
    emailMailboxFolder: leaf,
    emailMailboxLeaf: leaf,
    emailMailboxPathDepth: pathSegments.length,
    emailMailboxPathSegments: pathSegments,
  };
};
