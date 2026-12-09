import {
  DEFAULT_BINARY_NAME,
  inferFormatFromContentType,
  inferFormatFromName,
} from "../formats";
import { slugify } from "../identity";
import { normalizeWhitespace } from "../text";
import {
  type ExtractedDocument,
  type ExtractionContext,
  type ExtractionInput,
} from "../types";
import {
  chooseEmailBodyCandidate,
  choosePreferredEmailBodyText,
  parseEmailBodySections,
  stripEmailHtml,
} from "./body";
import { parseEmailAddressList, parseEmailMessageLineage } from "./headers";
import { parseMaildirMetadata } from "./maildir";
import { splitEmailMessage } from "./mbox";
import {
  decodeEmailPartBody,
  decodeWithCharset,
  inferEmailAttachmentName,
  normalizeEmailContentId,
  parseEmailEmbeddedResourceReferences,
  parseHeaderBlock,
  parseMimeBoundary,
} from "./mime";
import { join } from "node:path";

const parseEmailMimeParts = (
  body: string,
  contentType: string | undefined,
  transferEncoding?: string,
): {
  bodyHtml?: string;
  bodyText?: string;
  attachments: {
    contentId?: string;
    contentLocation?: string;
    contentType?: string;
    data: Uint8Array;
    dispositionType?: string;
    fileName: string;
    role: "attached_message" | "file_attachment" | "inline_resource";
  }[];
} => {
  const attachments: {
    contentId?: string;
    contentLocation?: string;
    contentType?: string;
    data: Uint8Array;
    dispositionType?: string;
    fileName: string;
    role: "attached_message" | "file_attachment" | "inline_resource";
  }[] = [];
  let bodyText: string | undefined;
  let bodyHtml: string | undefined;
  const collectMimeParts = (
    partBody: string,
    partContentType: string | undefined,
  ) => {
    const boundary = parseMimeBoundary(partContentType);
    if (!boundary) {
      const htmlMatch = partBody.match(/<html[\s\S]*<\/html>/i);
      bodyHtml = chooseEmailBodyCandidate(bodyHtml, htmlMatch?.[0]);
      bodyText = chooseEmailBodyCandidate(
        bodyText,
        htmlMatch ? undefined : partBody,
      );
      return;
    }

    for (const rawPart of partBody.split(`--${boundary}`)) {
      const trimmed = rawPart.trim();
      if (!trimmed || trimmed === "--") {
        continue;
      }

      const { body: nestedBody, headerBlock } = splitEmailMessage(trimmed);
      const headers = parseHeaderBlock(headerBlock);
      const nestedContentType = headers.get("content-type");
      const disposition = headers.get("content-disposition");
      const dispositionType = disposition?.split(";")[0]?.trim().toLowerCase();
      const transferEncoding = headers.get("content-transfer-encoding");
      const contentId = normalizeEmailContentId(headers.get("content-id"));
      const contentLocation = normalizeWhitespace(
        headers.get("content-location") ?? "",
      );
      const filename =
        disposition?.match(/filename="?([^";]+)"?/i)?.[1] ??
        nestedContentType?.match(/name="?([^";]+)"?/i)?.[1];
      const decodedBytes = decodeEmailPartBody(nestedBody, transferEncoding);
      const decodedText = decodeWithCharset(decodedBytes, nestedContentType);
      const normalizedContentType = nestedContentType?.toLowerCase() ?? "";
      const isMultipart = normalizedContentType.startsWith("multipart/");
      const isHtml = normalizedContentType.includes("text/html");
      const isAttachedMessage =
        normalizedContentType.includes("message/rfc822");
      const isPlain = normalizedContentType.includes("text/plain");
      const isBodyLikeTextPart =
        (isHtml || isPlain) &&
        !filename &&
        dispositionType !== "attachment" &&
        !contentId &&
        !contentLocation;

      if (isMultipart) {
        collectMimeParts(decodedText, nestedContentType);
        continue;
      }

      if (isBodyLikeTextPart) {
        if (isHtml) {
          bodyHtml = chooseEmailBodyCandidate(bodyHtml, decodedText);
          continue;
        }
        if (isPlain) {
          bodyText = chooseEmailBodyCandidate(bodyText, decodedText);
        }
        continue;
      }

      if (
        filename ||
        dispositionType === "attachment" ||
        dispositionType === "inline" ||
        contentId ||
        contentLocation
      ) {
        attachments.push({
          contentId,
          contentLocation: contentLocation || undefined,
          contentType: nestedContentType,
          data: decodedBytes,
          dispositionType,
          fileName: inferEmailAttachmentName({
            contentId,
            contentLocation: contentLocation || undefined,
            contentType: nestedContentType,
            filename,
          }),
          role: isAttachedMessage
            ? "attached_message"
            : dispositionType === "inline" || contentId || contentLocation
              ? "inline_resource"
              : "file_attachment",
        });
        continue;
      }

      if (isHtml) {
        bodyHtml = chooseEmailBodyCandidate(bodyHtml, decodedText);
        continue;
      }

      if (isPlain) {
        bodyText = chooseEmailBodyCandidate(bodyText, decodedText);
      }
    }
  };

  // A single-part message has no boundary, so its body never reaches the
  // per-part loop below — which is the ONLY place content-transfer-encoding was
  // read. A base64 top-level body was therefore embedded as raw base64 text.
  // Decode it here, where the top-level header is still in scope.
  const topLevelBody =
    transferEncoding && !parseMimeBoundary(contentType)
      ? decodeWithCharset(
          decodeEmailPartBody(body, transferEncoding),
          contentType,
        )
      : body;
  collectMimeParts(topLevelBody, contentType);

  return {
    attachments,
    bodyHtml,
    bodyText,
  };
};

/**
 * The part of a mail body that this message ADDS — authored text only, with
 * quoted history, forwarded headers and the signature block dropped.
 *
 * Exposed rather than applied by default, deliberately. The extractor's own
 * output is a faithful reconstruction of the message (thread lineage and
 * forwarded chains are built from it), so stripping there would break that
 * contract. Embedding is the case that wants only the new content: in a thread,
 * the full text means message N re-embeds the whole of 1..N-1 plus a signature
 * and a confidentiality footer, every time — quadratic in thread length.
 *
 * A message that is nothing but a forward is kept whole rather than reduced to
 * nothing.
 */
export const authoredEmailText = (text: string) => {
  const authored = parseEmailBodySections(text)
    .filter((section) => section.kind === "authored_text")
    .map((section) => section.text.trim())
    .filter(Boolean)
    .join("\n\n")
    .trim();

  return authored || text;
};

const extractEmailText = (raw: string) => {
  const { body, headerBlock } = splitEmailMessage(raw);
  const headers = parseHeaderBlock(headerBlock);
  const parsed = parseEmailMimeParts(
    body,
    headers.get("content-type"),
    headers.get("content-transfer-encoding"),
  );
  const htmlText = parsed.bodyHtml
    ? stripEmailHtml(parsed.bodyHtml)
    : undefined;
  const plainText = parsed.bodyText
    ? normalizeWhitespace(parsed.bodyText)
    : undefined;
  const preferredBodyText = choosePreferredEmailBodyText(htmlText, plainText);
  if (preferredBodyText) {
    return preferredBodyText;
  }
  if (!body) {
    return normalizeWhitespace(raw.replace(/\r\n?/g, "\n"));
  }

  const htmlMatch = body.match(/<html[\s\S]*<\/html>/i);
  if (htmlMatch) {
    return stripEmailHtml(htmlMatch[0]);
  }

  return normalizeWhitespace(body);
};

const parseEmailHeaders = (raw: string) => {
  const { headerBlock } = splitEmailMessage(raw);
  const headers = parseHeaderBlock(headerBlock);
  const getHeader = (name: string) => headers.get(name.toLowerCase());
  const from = getHeader("From");
  const to = getHeader("To");
  const cc = getHeader("Cc");
  const bcc = getHeader("Bcc");
  const replyTo = getHeader("Reply-To");
  const fromParsed = parseEmailAddressList(from);
  const toParsed = parseEmailAddressList(to);
  const ccParsed = parseEmailAddressList(cc);
  const bccParsed = parseEmailAddressList(bcc);
  const replyToParsed = parseEmailAddressList(replyTo);
  const participantAddresses = [
    ...new Set([
      ...fromParsed.addresses,
      ...toParsed.addresses,
      ...ccParsed.addresses,
      ...bccParsed.addresses,
      ...replyToParsed.addresses,
    ]),
  ];
  const participantDisplayNames = [
    ...new Set([
      ...fromParsed.displayNames,
      ...toParsed.displayNames,
      ...ccParsed.displayNames,
      ...bccParsed.displayNames,
      ...replyToParsed.displayNames,
    ]),
  ];

  return {
    bcc,
    bccAddressEntries: bccParsed.entries,
    bccAddresses: bccParsed.addresses,
    cc,
    ccAddressEntries: ccParsed.entries,
    ccAddresses: ccParsed.addresses,
    contentType: getHeader("Content-Type"),
    contentTransferEncoding: getHeader("Content-Transfer-Encoding"),
    from,
    fromAddress: fromParsed.addresses[0],
    fromAddressEntries: fromParsed.entries,
    fromDisplayName: fromParsed.displayNames[0],
    inReplyTo: getHeader("In-Reply-To"),
    messageId: getHeader("Message-ID"),
    conversationId: getHeader("Conversation-ID"),
    participantAddresses,
    participantDisplayNames,
    replyTo,
    replyToAddressEntries: replyToParsed.entries,
    replyToAddresses: replyToParsed.addresses,
    references: getHeader("References"),
    subject: getHeader("Subject"),
    threadIndex: getHeader("Thread-Index"),
    threadTopic: getHeader("Thread-Topic") ?? getHeader("Subject"),
    to,
    toAddressEntries: toParsed.entries,
    toAddresses: toParsed.addresses,
  };
};

export const extractEmailDocumentsFromRawMessage = async (
  { extractDocuments }: ExtractionContext,
  input: ExtractionInput,
  raw: string,
  options?: {
    metadata?: Record<string, unknown>;
    source?: string;
    title?: string;
  },
) => {
  const headers = parseEmailHeaders(raw);
  const { body } = splitEmailMessage(raw);
  const parsed = parseEmailMimeParts(
    body,
    headers.contentType,
    headers.contentTransferEncoding,
  );
  const source =
    options?.source ??
    input.source ??
    input.path ??
    input.name ??
    `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.eml`;
  const maildirMetadata = parseMaildirMetadata(source);
  const mergedMetadata = {
    ...(input.metadata ?? {}),
    ...(options?.metadata ?? {}),
  };
  const referenceChain = parseEmailReferenceChain(headers.references);
  const messageId = normalizeEmailMessageId(headers.messageId);
  const inReplyTo = normalizeEmailMessageId(headers.inReplyTo);
  const threadMessageIds = [
    ...new Set(
      [
        ...referenceChain.map((entry) => normalizeEmailMessageId(entry)),
        messageId,
      ].filter((value): value is string => typeof value === "string"),
    ),
  ];
  const replyDepth = Math.max(referenceChain.length, headers.inReplyTo ? 1 : 0);
  const threadIndex = headers.threadIndex;
  const threadTopic = headers.threadTopic ?? headers.subject;
  const conversationId =
    headers.conversationId ??
    (typeof mergedMetadata.emailConversationId === "string" &&
    mergedMetadata.emailConversationId.length > 0
      ? mergedMetadata.emailConversationId
      : undefined);
  const threadRootMessageId =
    normalizeEmailMessageId(referenceChain[0]) ?? inReplyTo ?? messageId;
  const threadKey =
    normalizeEmailThreadKey(threadTopic) ??
    normalizeEmailThreadKey(conversationId) ??
    normalizeEmailThreadKey(messageId) ??
    normalizeEmailThreadKey(headers.subject);
  const parentMessageId = normalizeEmailMessageId(
    typeof options?.metadata?.messageId === "string"
      ? options.metadata.messageId
      : typeof input.metadata?.messageId === "string"
        ? input.metadata.messageId
        : undefined,
  );
  const parentMessageSource =
    typeof options?.metadata?.emailMessageSource === "string" &&
    options.metadata.emailMessageSource.length > 0
      ? options.metadata.emailMessageSource
      : typeof input.metadata?.emailMessageSource === "string" &&
          input.metadata.emailMessageSource.length > 0
        ? input.metadata.emailMessageSource
        : undefined;
  const parentThreadKey =
    typeof options?.metadata?.threadKey === "string" &&
    options.metadata.threadKey.length > 0
      ? options.metadata.threadKey
      : typeof input.metadata?.threadKey === "string" &&
          input.metadata.threadKey.length > 0
        ? input.metadata.threadKey
        : undefined;
  const parentAttachmentSource =
    typeof options?.metadata?.emailAttachmentSource === "string" &&
    options.metadata.emailAttachmentSource.length > 0
      ? options.metadata.emailAttachmentSource
      : typeof input.metadata?.emailAttachmentSource === "string" &&
          input.metadata.emailAttachmentSource.length > 0
        ? input.metadata.emailAttachmentSource
        : undefined;
  const parentMessageLineage = parseEmailMessageLineage(mergedMetadata);
  const parentAncestorMessageIds = Array.isArray(
    mergedMetadata.emailAncestorMessageIds,
  )
    ? mergedMetadata.emailAncestorMessageIds.filter(
        (value): value is string =>
          typeof value === "string" && value.length > 0,
      )
    : [];
  const parentAncestorMessageSources = Array.isArray(
    mergedMetadata.emailAncestorMessageSources,
  )
    ? mergedMetadata.emailAncestorMessageSources.filter(
        (value): value is string =>
          typeof value === "string" && value.length > 0,
      )
    : [];
  const emailMessageLineage = parentAttachmentSource
    ? [
        ...parentMessageLineage,
        {
          attachmentSource: parentAttachmentSource,
          ...(parentMessageId ? { messageId: parentMessageId } : {}),
          ...(parentMessageSource
            ? { messageSource: parentMessageSource }
            : {}),
          ...(typeof mergedMetadata.emailMessageSourceKind === "string" &&
          mergedMetadata.emailMessageSourceKind.length > 0
            ? {
                messageSourceKind: mergedMetadata.emailMessageSourceKind,
              }
            : {}),
          ...(parentThreadKey ? { threadKey: parentThreadKey } : {}),
        },
      ]
    : parentMessageLineage;
  const emailMessageLineageMessageIds = emailMessageLineage
    .map((entry) => entry.messageId)
    .filter((value): value is string => typeof value === "string");
  const emailMessageLineageSources = emailMessageLineage
    .map((entry) => entry.messageSource)
    .filter((value): value is string => typeof value === "string");
  const emailMessageLineageAttachmentSources = emailMessageLineage
    .map((entry) => entry.attachmentSource)
    .filter((value): value is string => typeof value === "string");
  const emailMessageDepth = emailMessageLineage.length;
  const emailAncestorMessageIds = [
    ...new Set([...parentAncestorMessageIds, ...emailMessageLineageMessageIds]),
  ];
  const emailAncestorMessageSources = [
    ...new Set([
      ...parentAncestorMessageSources,
      ...emailMessageLineageSources,
    ]),
  ];
  const embeddedResourceReferences = parseEmailEmbeddedResourceReferences(
    parsed.bodyHtml,
  );
  const messageText = extractEmailText(raw);
  const emailBodySections = parseEmailBodySections(messageText);
  const forwardedSections = emailBodySections.filter(
    (section) => section.kind === "forwarded_headers",
  );
  const primaryForwardedSection = emailBodySections.find(
    (section) => section.kind === "forwarded_headers",
  );
  const forwardedHeaderFieldNames = [
    ...new Set(
      emailBodySections.flatMap((section) =>
        Object.keys(section.forwardedHeaderFields ?? {}),
      ),
    ),
  ];
  const quotedDepths = emailBodySections
    .map((section) =>
      typeof section.quotedDepth === "number" ? section.quotedDepth : undefined,
    )
    .filter((value): value is number => typeof value === "number");
  const inheritedAttachmentNames = Array.isArray(mergedMetadata.attachmentNames)
    ? mergedMetadata.attachmentNames.filter(
        (value): value is string =>
          typeof value === "string" && value.length > 0,
      )
    : [];
  const attachmentNames =
    parsed.attachments.length > 0
      ? parsed.attachments.map((attachment) => attachment.fileName)
      : inheritedAttachmentNames;
  const attachmentCount =
    parsed.attachments.length > 0
      ? parsed.attachments.length
      : typeof mergedMetadata.attachmentCount === "number" &&
          Number.isFinite(mergedMetadata.attachmentCount)
        ? mergedMetadata.attachmentCount
        : attachmentNames.length;
  const messageMetadata = {
    ...mergedMetadata,
    ...(maildirMetadata ?? {}),
    attachmentCount,
    attachmentNames,
    emailKind: "message",
    fileKind: "email",
    ...(typeof conversationId === "string" && conversationId.trim().length > 0
      ? { emailConversationId: normalizeWhitespace(conversationId) }
      : {}),
    from: headers.from,
    fromAddress: headers.fromAddress,
    fromAddressEntries: headers.fromAddressEntries,
    fromDisplayName: headers.fromDisplayName,
    inReplyTo,
    messageId,
    emailAncestorMessageIds,
    emailAncestorMessageSources,
    emailContainerAttachmentSource: parentAttachmentSource,
    emailContainerMessageId: parentAttachmentSource
      ? parentMessageId
      : undefined,
    emailContainerMessageSource: parentAttachmentSource
      ? parentMessageSource
      : undefined,
    emailContainerThreadKey: parentAttachmentSource
      ? parentThreadKey
      : undefined,
    emailMessageLineage,
    emailMessageLineageAttachmentSources,
    emailMessageLineageCount: emailMessageLineage.length,
    emailMessageLineageMessageIds,
    emailMessageLineageSources,
    emailMessageDepth,
    emailMessageSourceKind: parentAttachmentSource
      ? "attached_message"
      : "root_message",
    references: headers.references,
    replyDepth,
    replyReferenceCount: referenceChain.length,
    threadMessageCount: threadMessageIds.length,
    threadMessageIds,
    ...(typeof threadIndex === "string" && threadIndex.trim().length > 0
      ? { threadIndex: normalizeWhitespace(threadIndex) }
      : {}),
    threadKey,
    threadRootMessageId,
    threadTopic,
    to: headers.to,
    toAddressEntries: headers.toAddressEntries,
    toAddresses: headers.toAddresses,
    hasAttachments: attachmentCount > 0,
    hasInlineResources: parsed.attachments.some(
      (attachment) => attachment.role === "inline_resource",
    ),
    embeddedResourceCount:
      embeddedResourceReferences.contentIds.length +
      embeddedResourceReferences.contentLocations.length,
    embeddedResourceContentIds: embeddedResourceReferences.contentIds,
    embeddedResourceContentLocations:
      embeddedResourceReferences.contentLocations,
    bcc: headers.bcc,
    bccAddressEntries: headers.bccAddressEntries,
    bccAddresses: headers.bccAddresses,
    cc: headers.cc,
    ccAddressEntries: headers.ccAddressEntries,
    ccAddresses: headers.ccAddresses,
    emailAuthoredSectionCount: emailBodySections.filter(
      (section) => section.kind === "authored_text",
    ).length,
    emailBodySectionCount: emailBodySections.length,
    emailBodySections,
    emailForwardedChainCount: forwardedSections.length,
    emailForwardedChains: forwardedSections.map((section, index) => ({
      ...(Array.isArray(section.forwardedBccAddresses) &&
      section.forwardedBccAddresses.length > 0
        ? { forwardedBccAddresses: section.forwardedBccAddresses }
        : {}),
      ...(Array.isArray(section.forwardedCcAddresses) &&
      section.forwardedCcAddresses.length > 0
        ? { forwardedCcAddresses: section.forwardedCcAddresses }
        : {}),
      ...(typeof section.forwardedDate === "string"
        ? { forwardedDate: section.forwardedDate }
        : {}),
      ...(typeof section.forwardedFromAddress === "string"
        ? { forwardedFromAddress: section.forwardedFromAddress }
        : {}),
      ...(typeof section.forwardedFromDisplayName === "string"
        ? {
            forwardedFromDisplayName: section.forwardedFromDisplayName,
          }
        : {}),
      ...(section.forwardedHeaderFields
        ? { forwardedHeaderFields: section.forwardedHeaderFields }
        : {}),
      ...(Array.isArray(section.forwardedParticipantAddresses) &&
      section.forwardedParticipantAddresses.length > 0
        ? {
            forwardedParticipantAddresses:
              section.forwardedParticipantAddresses,
          }
        : {}),
      ...(Array.isArray(section.forwardedReplyToAddresses) &&
      section.forwardedReplyToAddresses.length > 0
        ? {
            forwardedReplyToAddresses: section.forwardedReplyToAddresses,
          }
        : {}),
      ...(typeof section.forwardedSubject === "string"
        ? { forwardedSubject: section.forwardedSubject }
        : {}),
      ...(typeof section.forwardedTimestamp === "string"
        ? { forwardedTimestamp: section.forwardedTimestamp }
        : {}),
      ...(Array.isArray(section.forwardedToAddresses) &&
      section.forwardedToAddresses.length > 0
        ? { forwardedToAddresses: section.forwardedToAddresses }
        : {}),
      ordinal: index + 1,
      text: section.text,
    })),
    emailForwardedBccAddresses: primaryForwardedSection?.forwardedBccAddresses,
    emailForwardedCcAddresses: primaryForwardedSection?.forwardedCcAddresses,
    emailForwardedDate: primaryForwardedSection?.forwardedDate,
    emailForwardedFromAddress: primaryForwardedSection?.forwardedFromAddress,
    emailForwardedFromDisplayName:
      primaryForwardedSection?.forwardedFromDisplayName,
    emailForwardedHeaderSectionCount: emailBodySections.filter(
      (section) => section.kind === "forwarded_headers",
    ).length,
    emailForwardedHeaderFieldCount: forwardedHeaderFieldNames.length,
    emailForwardedHeaderFieldNames: forwardedHeaderFieldNames,
    emailForwardedHeaderFields: primaryForwardedSection?.forwardedHeaderFields,
    emailForwardedParticipantAddresses:
      primaryForwardedSection?.forwardedParticipantAddresses,
    emailForwardedReplyToAddresses:
      primaryForwardedSection?.forwardedReplyToAddresses,
    emailForwardedSubject: primaryForwardedSection?.forwardedSubject,
    emailForwardedTimestamp: primaryForwardedSection?.forwardedTimestamp,
    emailForwardedToAddresses: primaryForwardedSection?.forwardedToAddresses,
    emailQuotedMaxDepth:
      quotedDepths.length > 0 ? Math.max(...quotedDepths) : undefined,
    emailQuotedSectionCount: emailBodySections.filter(
      (section) => section.kind === "quoted_history",
    ).length,
    emailMessageSource: source,
    participantAddresses: headers.participantAddresses,
    participantDisplayNames: headers.participantDisplayNames,
    replyTo: headers.replyTo,
    replyToAddressEntries: headers.replyToAddressEntries,
    replyToAddresses: headers.replyToAddresses,
  };
  const attachmentDocuments = await Promise.all(
    parsed.attachments.map(async (attachment, index) => {
      const attachmentSource = `${source}#attachments/${attachment.fileName}`;
      const matchesEmbeddedReference =
        (attachment.contentId
          ? embeddedResourceReferences.contentIds.includes(attachment.contentId)
          : false) ||
        (attachment.contentLocation
          ? embeddedResourceReferences.contentLocations.includes(
              attachment.contentLocation,
            )
          : false);
      const documents = await extractDocuments({
        contentType: attachment.contentType,
        data: attachment.data,
        extractorRegistry: input.extractorRegistry,
        format:
          inferFormatFromContentType(attachment.contentType ?? null) ??
          inferFormatFromName(attachment.fileName),
        metadata: {
          ...messageMetadata,
          attachmentIndex: index,
          attachmentContentId: attachment.contentId,
          attachmentContentLocation: attachment.contentLocation,
          attachmentDisposition: attachment.dispositionType ?? "attachment",
          attachmentEmbeddedReferenceMatched: matchesEmbeddedReference,
          attachmentName: attachment.fileName,
          emailAttachmentRole: attachment.role,
          emailAttachmentSource: attachmentSource,
          emailKind: "attachment",
        },
        name: attachment.fileName,
        source: attachmentSource,
        title: headers.subject
          ? `${headers.subject} · ${attachment.fileName}`
          : attachment.fileName,
      });

      return documents;
    }),
  );

  const messageDocument: ExtractedDocument = {
    contentType: input.contentType,
    format: "text",
    metadata: messageMetadata,
    source,
    text: messageText,
    title: options?.title ?? input.title ?? headers.subject,
  };

  return [messageDocument, ...attachmentDocuments.flat()];
};

const normalizeEmailThreadKey = (value: string | undefined) => {
  const normalized = normalizeWhitespace(
    value
      // Repeat the anchor: /g does NOT re-apply an ^-anchored pattern, so
      // "Re: Fwd: Re: Pilot" only lost its first "Re:" and became a different
      // key from "Pilot" — the same conversation split across several threads.
      ?.replace(/^(?:(?:re|fw|fwd|aw|sv|vs|antw)\s*:\s*)+/i, "")
      ?.replace(/[<>]/g, "")
      ?.toLowerCase() ?? "",
  );

  return normalized || undefined;
};

const normalizeEmailMessageId = (value: string | undefined) => {
  const normalized = normalizeWhitespace(value ?? "");
  return normalized || undefined;
};

const parseEmailReferenceChain = (references: string | undefined) =>
  (references?.match(/<[^>]+>/g) ?? [])
    .map((entry) => normalizeWhitespace(entry))
    .filter(Boolean);
