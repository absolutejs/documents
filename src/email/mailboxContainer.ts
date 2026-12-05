import { normalizeWhitespace } from "../text";
import {
  buildMailboxStateMetadata,
  parseMailboxAttachmentNames,
  parseMailboxFolderMetadata,
  parseMailboxStateFlags,
} from "./mailboxMetadata";
import { splitEmailMessage } from "./mbox";
import { normalizeEmailContentId, parseHeaderBlock } from "./mime";
import { join } from "node:path";

const MAILBOX_CONTAINER_DECORATOR_KEYS = new Set([
  "folder",
  "mailbox",
  "flags",
  "sender",
  "sender-name",
  "sender-email",
  "recipients",
  "to-recipients",
  "cc-recipients",
  "bcc-recipients",
  "reply-to-recipients",
  "sent",
  "received",
  "internet-message-id",
  "client-submit-time",
  "delivery-time",
  "creation-time",
  "last-modified-time",
  "parent-message-id",
  "reference-chain",
  "message-class",
  "attachment",
  "attachment-content-id",
  "attachment-content-location",
  "attachment-content-type",
  "attachment-data",
  "attachment-disposition",
  "attachment-transfer-encoding",
  "attachments",
  "categories",
  "conversation-index",
  "conversation-topic",
  "has-attachments",
  "importance",
  "normalized-subject",
  "read",
  "unread",
  "flagged",
  "replied",
  "answered",
  "draft",
  "passed",
  "forwarded",
  "sensitivity",
  "thread-topic",
  "trashed",
  "deleted",
]);

const MAILBOX_CONTAINER_EMAIL_HEADER_KEYS = new Set([
  "subject",
  "from",
  "to",
  "cc",
  "bcc",
  "reply-to",
  "thread-topic",
  "date",
  "message-id",
  "in-reply-to",
  "references",
  "content-type",
]);

const buildMailboxContainerSenderHeader = (
  leadingMetadata: Record<string, string>,
) => {
  const explicitSender = normalizeWhitespace(leadingMetadata.sender ?? "");
  if (explicitSender) {
    return explicitSender;
  }

  const senderEmail = normalizeWhitespace(
    leadingMetadata["sender-email"] ?? "",
  );
  const senderName = normalizeWhitespace(leadingMetadata["sender-name"] ?? "");
  if (senderEmail && senderName) {
    return `${senderName} <${senderEmail}>`;
  }
  return senderEmail || senderName || undefined;
};

const buildMailboxContainerSyntheticHeaders = (
  messageRaw: string,
  leadingMetadata: Record<string, string>,
) => {
  const { headerBlock, body } = splitEmailMessage(messageRaw);
  const headers = parseHeaderBlock(headerBlock);
  const syntheticHeaderLines: string[] = [];
  const senderHeader = buildMailboxContainerSenderHeader(leadingMetadata);
  const toHeader = normalizeWhitespace(
    leadingMetadata["to-recipients"] ?? leadingMetadata.recipients ?? "",
  );
  const ccHeader = normalizeWhitespace(leadingMetadata["cc-recipients"] ?? "");
  const bccHeader = normalizeWhitespace(
    leadingMetadata["bcc-recipients"] ?? "",
  );
  const replyToHeader = normalizeWhitespace(
    leadingMetadata["reply-to-recipients"] ?? "",
  );
  const threadTopicHeader = normalizeWhitespace(
    leadingMetadata["conversation-topic"] ??
      leadingMetadata["thread-topic"] ??
      "",
  );
  const subjectHeader = normalizeWhitespace(
    leadingMetadata["normalized-subject"] ?? "",
  );
  const conversationIdHeader = normalizeWhitespace(
    leadingMetadata["conversation-id"] ?? "",
  );
  const threadIndexHeader = normalizeWhitespace(
    leadingMetadata["conversation-index"] ?? "",
  );
  const inReplyToHeader = normalizeWhitespace(
    leadingMetadata["parent-message-id"] ?? "",
  );
  const referencesHeader = normalizeWhitespace(
    leadingMetadata["reference-chain"] ?? "",
  );
  const sentHeader = normalizeWhitespace(
    leadingMetadata.sent ??
      leadingMetadata["client-submit-time"] ??
      leadingMetadata["creation-time"] ??
      "",
  );
  const messageIdHeader = normalizeWhitespace(
    leadingMetadata["internet-message-id"] ?? "",
  );

  if (!headers.has("from") && senderHeader) {
    syntheticHeaderLines.push(`From: ${senderHeader}`);
  }
  if (!headers.has("to") && toHeader) {
    syntheticHeaderLines.push(`To: ${toHeader}`);
  }
  if (!headers.has("cc") && ccHeader) {
    syntheticHeaderLines.push(`Cc: ${ccHeader}`);
  }
  if (!headers.has("bcc") && bccHeader) {
    syntheticHeaderLines.push(`Bcc: ${bccHeader}`);
  }
  if (!headers.has("reply-to") && replyToHeader) {
    syntheticHeaderLines.push(`Reply-To: ${replyToHeader}`);
  }
  if (!headers.has("thread-topic") && threadTopicHeader) {
    syntheticHeaderLines.push(`Thread-Topic: ${threadTopicHeader}`);
  }
  if (!headers.has("subject") && subjectHeader) {
    syntheticHeaderLines.push(`Subject: ${subjectHeader}`);
  }
  if (!headers.has("conversation-id") && conversationIdHeader) {
    syntheticHeaderLines.push(`Conversation-ID: ${conversationIdHeader}`);
  }
  if (!headers.has("thread-index") && threadIndexHeader) {
    syntheticHeaderLines.push(`Thread-Index: ${threadIndexHeader}`);
  }
  if (!headers.has("in-reply-to") && inReplyToHeader) {
    syntheticHeaderLines.push(`In-Reply-To: ${inReplyToHeader}`);
  }
  if (!headers.has("references") && referencesHeader) {
    syntheticHeaderLines.push(`References: ${referencesHeader}`);
  }
  if (!headers.has("date") && sentHeader) {
    syntheticHeaderLines.push(`Date: ${sentHeader}`);
  }
  if (!headers.has("message-id") && messageIdHeader) {
    syntheticHeaderLines.push(`Message-ID: ${messageIdHeader}`);
  }

  if (syntheticHeaderLines.length === 0) {
    return messageRaw;
  }

  const normalizedHeaderBlock = normalizeWhitespace(headerBlock);
  const normalizedBody = normalizeWhitespace(body);
  return [
    ...syntheticHeaderLines,
    ...(normalizedHeaderBlock ? [normalizedHeaderBlock] : []),
    "",
    ...(normalizedBody ? [normalizedBody] : []),
  ]
    .join("\n")
    .trim();
};

type ParsedMailboxContainerMessage = {
  attachments?: {
    contentId?: string;
    contentLocation?: string;
    contentType?: string;
    data: Uint8Array;
    dispositionType?: string;
    fileName: string;
    role: "attached_message" | "file_attachment" | "inline_resource";
  }[];
  metadata: Record<string, unknown>;
  raw: string;
};

const decodeMailboxContainerAttachmentData = (
  value: string,
  encoding: string | undefined,
) => {
  const normalized = normalizeWhitespace(value);
  if (!normalized) {
    return undefined;
  }

  const format = normalizeWhitespace(encoding ?? "").toLowerCase();
  try {
    if (format === "base64") {
      return Uint8Array.from(Buffer.from(normalized, "base64"));
    }
    if (format === "hex") {
      return Uint8Array.from(Buffer.from(normalized, "hex"));
    }
    return Uint8Array.from(Buffer.from(value, "utf8"));
  } catch {
    return undefined;
  }
};

export const extractMailboxRecoveredEmbeddedReferences = (raw: string) => {
  const { body } = splitEmailMessage(raw);
  const normalizedBody = body.replace(/\r\n?/g, "\n");
  const contentIds = [
    ...new Set(
      Array.from(
        normalizedBody.matchAll(/cid:([A-Za-z0-9._%+\-@:$]+)/gi),
        (match) => normalizeEmailContentId(match[1]),
      ).filter((value): value is string => typeof value === "string"),
    ),
  ];

  return {
    contentIds,
    contentLocations: normalizedBody
      .split(/\s+/)
      .map((token) =>
        normalizeWhitespace(token.replace(/^[("'`<]+|[)"'`>,.;:!?]+$/g, "")),
      )
      .filter((token) => token.includes("/") || token.includes(".")),
  };
};

export const splitMailboxContainerMessages = (
  raw: string,
): ParsedMailboxContainerMessage[] => {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const segments: string[] = [];
  let currentLines: string[] = [];
  let sawBody = false;
  let seenEmailHeaders = new Set<string>();

  const pushCurrent = () => {
    const segment = normalizeWhitespace(currentLines.join("\n"));
    if (segment) {
      segments.push(segment);
    }
    currentLines = [];
    sawBody = false;
    seenEmailHeaders = new Set<string>();
  };

  for (const line of lines) {
    const headerMatch = line.match(/^([A-Za-z-]+):\s*(.*)$/);
    const key = headerMatch?.[1]?.toLowerCase() ?? "";
    const isDecorator = MAILBOX_CONTAINER_DECORATOR_KEYS.has(key);
    const isEmailHeader = MAILBOX_CONTAINER_EMAIL_HEADER_KEYS.has(key);
    const startsNewDecoratedMessage =
      isDecorator &&
      currentLines.length > 0 &&
      (seenEmailHeaders.size > 0 || sawBody);
    const startsNewSubjectMessage =
      key === "subject" &&
      currentLines.length > 0 &&
      (sawBody ||
        (seenEmailHeaders.has("subject") &&
          (seenEmailHeaders.has("message-id") ||
            seenEmailHeaders.has("from"))));

    if (startsNewDecoratedMessage || startsNewSubjectMessage) {
      pushCurrent();
    }

    currentLines.push(line);
    if (isEmailHeader) {
      seenEmailHeaders.add(key);
      continue;
    }
    if (line.trim().length === 0) {
      if (seenEmailHeaders.size > 0) {
        sawBody = true;
      }
      continue;
    }
    if (seenEmailHeaders.size > 0 && !isDecorator) {
      sawBody = true;
    }
  }

  pushCurrent();

  return segments
    .map((segment) => {
      const lines = segment.split("\n");
      const leadingMetadata: Record<string, string> = {};
      const attachmentDescriptorNames: string[] = [];
      const recoverableAttachments: NonNullable<
        ParsedMailboxContainerMessage["attachments"]
      > = [];
      let currentAttachment:
        | {
            contentId?: string;
            contentLocation?: string;
            contentType?: string;
            dataValue?: string;
            dispositionType?: string;
            fileName?: string;
            transferEncoding?: string;
          }
        | undefined;
      const pushCurrentAttachment = () => {
        if (!currentAttachment?.fileName || !currentAttachment.dataValue) {
          currentAttachment = undefined;
          return;
        }

        const data = decodeMailboxContainerAttachmentData(
          currentAttachment.dataValue,
          currentAttachment.transferEncoding,
        );
        if (!data || data.length === 0) {
          currentAttachment = undefined;
          return;
        }

        const normalizedContentType = normalizeWhitespace(
          currentAttachment.contentType ?? "",
        ).toLowerCase();
        const role = normalizedContentType.includes("message/rfc822")
          ? "attached_message"
          : currentAttachment.dispositionType === "inline" ||
              typeof currentAttachment.contentId === "string" ||
              typeof currentAttachment.contentLocation === "string"
            ? "inline_resource"
            : "file_attachment";
        recoverableAttachments.push({
          contentId: currentAttachment.contentId,
          contentLocation: currentAttachment.contentLocation,
          contentType: currentAttachment.contentType,
          data,
          dispositionType: currentAttachment.dispositionType,
          fileName: currentAttachment.fileName,
          role,
        });
        currentAttachment = undefined;
      };
      let startIndex = 0;
      for (; startIndex < lines.length; startIndex += 1) {
        const line = lines[startIndex] ?? "";
        const headerMatch = line.match(/^([A-Za-z-]+):\s*(.*)$/);
        if (!headerMatch) {
          continue;
        }
        const key = headerMatch[1]?.toLowerCase() ?? "";
        if (
          key === "subject" ||
          key === "from" ||
          key === "to" ||
          key === "cc" ||
          key === "bcc" ||
          key === "reply-to" ||
          key === "thread-topic" ||
          key === "date" ||
          key === "message-id" ||
          key === "in-reply-to" ||
          key === "references" ||
          key === "content-type"
        ) {
          pushCurrentAttachment();
          break;
        }
        if (key === "attachment") {
          const names = parseMailboxAttachmentNames(headerMatch[2]);
          attachmentDescriptorNames.push(...names);
          if (names.length === 1) {
            pushCurrentAttachment();
            currentAttachment = { fileName: names[0] };
          }
          continue;
        }
        if (key === "attachments") {
          attachmentDescriptorNames.push(
            ...parseMailboxAttachmentNames(headerMatch[2]),
          );
          leadingMetadata[key] = headerMatch[2] ?? "";
          continue;
        }
        if (key === "attachment-content-type") {
          if (currentAttachment) {
            currentAttachment.contentType = headerMatch[2] ?? "";
          }
          continue;
        }
        if (key === "attachment-transfer-encoding") {
          if (currentAttachment) {
            currentAttachment.transferEncoding = headerMatch[2] ?? "";
          }
          continue;
        }
        if (key === "attachment-data") {
          if (currentAttachment) {
            currentAttachment.dataValue = headerMatch[2] ?? "";
          }
          continue;
        }
        if (key === "attachment-disposition") {
          if (currentAttachment) {
            currentAttachment.dispositionType = normalizeWhitespace(
              headerMatch[2] ?? "",
            ).toLowerCase();
          }
          continue;
        }
        if (key === "attachment-content-id") {
          if (currentAttachment) {
            currentAttachment.contentId = normalizeWhitespace(
              headerMatch[2] ?? "",
            );
          }
          continue;
        }
        if (key === "attachment-content-location") {
          if (currentAttachment) {
            currentAttachment.contentLocation = normalizeWhitespace(
              headerMatch[2] ?? "",
            );
          }
          continue;
        }
        if (
          key === "folder" ||
          key === "mailbox" ||
          key === "sender" ||
          key === "sender-name" ||
          key === "sender-email" ||
          key === "recipients" ||
          key === "to-recipients" ||
          key === "cc-recipients" ||
          key === "bcc-recipients" ||
          key === "reply-to-recipients" ||
          key === "sent" ||
          key === "received" ||
          key === "internet-message-id" ||
          key === "client-submit-time" ||
          key === "delivery-time" ||
          key === "creation-time" ||
          key === "last-modified-time" ||
          key === "parent-message-id" ||
          key === "reference-chain" ||
          key === "message-class" ||
          key === "categories" ||
          key === "conversation-id" ||
          key === "conversation-index" ||
          key === "conversation-topic" ||
          key === "flags" ||
          key === "has-attachments" ||
          key === "importance" ||
          key === "normalized-subject" ||
          key === "read" ||
          key === "sensitivity" ||
          key === "thread-topic" ||
          key === "unread" ||
          key === "flagged" ||
          key === "replied" ||
          key === "answered" ||
          key === "draft" ||
          key === "passed" ||
          key === "forwarded" ||
          key === "trashed" ||
          key === "deleted"
        ) {
          leadingMetadata[key] = headerMatch[2] ?? "";
        }
      }
      pushCurrentAttachment();

      const messageRaw = buildMailboxContainerSyntheticHeaders(
        normalizeWhitespace(lines.slice(startIndex).join("\n")),
        leadingMetadata,
      );
      const mailboxFolderValue =
        leadingMetadata.folder ?? leadingMetadata.mailbox;
      const attachmentNames = [
        ...new Set([
          ...attachmentDescriptorNames,
          ...parseMailboxAttachmentNames(leadingMetadata.attachments),
        ]),
      ];
      const categories = parseMailboxAttachmentNames(
        leadingMetadata.categories,
      );
      const explicitStateFlags = parseMailboxStateFlags(leadingMetadata.flags);
      const booleanStateFlags = parseMailboxStateFlags(
        [
          leadingMetadata.read === "true" ? "read" : undefined,
          leadingMetadata.unread === "true" ? "unread" : undefined,
          leadingMetadata.flagged === "true" ? "flagged" : undefined,
          leadingMetadata.replied === "true" ||
          leadingMetadata.answered === "true"
            ? "replied"
            : undefined,
          leadingMetadata.draft === "true" ? "draft" : undefined,
          leadingMetadata.passed === "true" ||
          leadingMetadata.forwarded === "true"
            ? "passed"
            : undefined,
          leadingMetadata.trashed === "true" ||
          leadingMetadata.deleted === "true"
            ? "trashed"
            : undefined,
        ]
          .filter((value): value is string => typeof value === "string")
          .join(" "),
      );
      const stateFlags = [
        ...new Set([...explicitStateFlags, ...booleanStateFlags]),
      ];

      return {
        metadata: {
          ...parseMailboxFolderMetadata(mailboxFolderValue),
          ...buildMailboxStateMetadata(stateFlags),
          ...(attachmentNames.length > 0
            ? {
                attachmentCount: attachmentNames.length,
                attachmentNames,
                hasAttachments: true,
              }
            : leadingMetadata["has-attachments"] === "true"
              ? {
                  attachmentCount: 1,
                  hasAttachments: true,
                }
              : {}),
          ...(categories.length > 0 ? { emailCategories: categories } : {}),
          ...(typeof leadingMetadata.importance === "string" &&
          leadingMetadata.importance.trim().length > 0
            ? {
                emailImportance: normalizeWhitespace(
                  leadingMetadata.importance,
                ),
              }
            : {}),
          ...(typeof leadingMetadata["normalized-subject"] === "string" &&
          leadingMetadata["normalized-subject"].trim().length > 0
            ? {
                emailNormalizedSubject: normalizeWhitespace(
                  leadingMetadata["normalized-subject"],
                ),
              }
            : {}),
          ...(typeof leadingMetadata.sensitivity === "string" &&
          leadingMetadata.sensitivity.trim().length > 0
            ? {
                emailSensitivity: normalizeWhitespace(
                  leadingMetadata.sensitivity,
                ),
              }
            : {}),
          ...(typeof leadingMetadata["conversation-topic"] === "string" &&
          leadingMetadata["conversation-topic"].trim().length > 0
            ? {
                emailConversationTopic: normalizeWhitespace(
                  leadingMetadata["conversation-topic"],
                ),
                threadTopic: normalizeWhitespace(
                  leadingMetadata["conversation-topic"],
                ),
              }
            : typeof leadingMetadata["thread-topic"] === "string" &&
                leadingMetadata["thread-topic"].trim().length > 0
              ? {
                  threadTopic: normalizeWhitespace(
                    leadingMetadata["thread-topic"],
                  ),
                }
              : {}),
          ...(typeof leadingMetadata["conversation-id"] === "string" &&
          leadingMetadata["conversation-id"].trim().length > 0
            ? {
                emailConversationId: normalizeWhitespace(
                  leadingMetadata["conversation-id"],
                ),
              }
            : {}),
          ...(typeof leadingMetadata["conversation-index"] === "string" &&
          leadingMetadata["conversation-index"].trim().length > 0
            ? {
                emailConversationIndex: normalizeWhitespace(
                  leadingMetadata["conversation-index"],
                ),
              }
            : {}),
          ...(typeof leadingMetadata.sent === "string" &&
          leadingMetadata.sent.trim().length > 0
            ? {
                emailSentAt: normalizeWhitespace(leadingMetadata.sent),
              }
            : typeof leadingMetadata["client-submit-time"] === "string" &&
                leadingMetadata["client-submit-time"].trim().length > 0
              ? {
                  emailSentAt: normalizeWhitespace(
                    leadingMetadata["client-submit-time"],
                  ),
                }
              : typeof leadingMetadata["creation-time"] === "string" &&
                  leadingMetadata["creation-time"].trim().length > 0
                ? {
                    emailSentAt: normalizeWhitespace(
                      leadingMetadata["creation-time"],
                    ),
                  }
                : {}),
          ...(typeof leadingMetadata.received === "string" &&
          leadingMetadata.received.trim().length > 0
            ? {
                emailReceivedAt: normalizeWhitespace(leadingMetadata.received),
              }
            : typeof leadingMetadata["delivery-time"] === "string" &&
                leadingMetadata["delivery-time"].trim().length > 0
              ? {
                  emailReceivedAt: normalizeWhitespace(
                    leadingMetadata["delivery-time"],
                  ),
                }
              : {}),
          ...(typeof leadingMetadata["internet-message-id"] === "string" &&
          leadingMetadata["internet-message-id"].trim().length > 0
            ? {
                emailInternetMessageId: normalizeWhitespace(
                  leadingMetadata["internet-message-id"],
                ),
              }
            : {}),
          ...(typeof leadingMetadata["client-submit-time"] === "string" &&
          leadingMetadata["client-submit-time"].trim().length > 0
            ? {
                emailClientSubmitTime: normalizeWhitespace(
                  leadingMetadata["client-submit-time"],
                ),
              }
            : {}),
          ...(typeof leadingMetadata["delivery-time"] === "string" &&
          leadingMetadata["delivery-time"].trim().length > 0
            ? {
                emailDeliveryTime: normalizeWhitespace(
                  leadingMetadata["delivery-time"],
                ),
              }
            : {}),
          ...(typeof leadingMetadata["creation-time"] === "string" &&
          leadingMetadata["creation-time"].trim().length > 0
            ? {
                emailCreationTime: normalizeWhitespace(
                  leadingMetadata["creation-time"],
                ),
              }
            : {}),
          ...(typeof leadingMetadata["last-modified-time"] === "string" &&
          leadingMetadata["last-modified-time"].trim().length > 0
            ? {
                emailLastModifiedTime: normalizeWhitespace(
                  leadingMetadata["last-modified-time"],
                ),
              }
            : {}),
          ...(typeof leadingMetadata["message-class"] === "string" &&
          leadingMetadata["message-class"].trim().length > 0
            ? {
                emailMessageClass: normalizeWhitespace(
                  leadingMetadata["message-class"],
                ),
              }
            : {}),
        },
        ...(recoverableAttachments.length > 0
          ? { attachments: recoverableAttachments }
          : {}),
        raw: messageRaw,
      };
    })
    .filter((segment) => {
      const { headerBlock } = splitEmailMessage(segment.raw);
      const headers = parseHeaderBlock(headerBlock);
      return (
        headers.size >= 3 &&
        (headers.has("subject") || headers.has("message-id")) &&
        (headers.has("from") || headers.has("to") || headers.has("date"))
      );
    });
};
