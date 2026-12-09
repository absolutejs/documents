import { requireExtractionContext } from "../context";
import {
  extractMailboxRecoveredEmbeddedReferences,
  splitMailboxContainerMessages,
} from "../email/mailboxContainer";
import { extractEmailDocumentsFromRawMessage } from "../email/message";
import {
  DEFAULT_BINARY_NAME,
  inferExtensionFromInput,
  inferFormatFromContentType,
  inferFormatFromName,
  inferNameFromInput,
} from "../formats";
import { slugify } from "../identity";
import { extractOrderedPrintableStrings } from "../legacy";
import { type FileExtractor } from "../types";
import { mailboxContainerExtractorSupports } from "./supports";

export const createMailboxContainerExtractor = (): FileExtractor => ({
  name: "absolute_mailbox_container",
  supports: mailboxContainerExtractorSupports,
  extract: async (input, context) => {
    const extraction = requireExtractionContext(
      context,
      "absolute_mailbox_container",
    );
    const extension = inferExtensionFromInput(input);
    const format = extension.replace(/^\./, "") || "mailbox";
    const source =
      input.source ??
      input.path ??
      input.name ??
      `${slugify(input.title ?? DEFAULT_BINARY_NAME)}${extension || ".mailbox"}`;
    const raw = extractOrderedPrintableStrings(input.data);

    if (!raw) {
      throw new Error(
        `AbsoluteJS could not extract readable text from ${inferNameFromInput(input)}`,
      );
    }

    const messages = splitMailboxContainerMessages(raw);
    if (messages.length > 0) {
      const documents = await Promise.all(
        messages.map(async (message, index) => {
          const messageSource = `${source}#messages/${index + 1}`;
          const extractedDocuments = await extractEmailDocumentsFromRawMessage(
            extraction,
            input,
            message.raw,
            {
              metadata: {
                ...message.metadata,
                emailMailboxContainerSource: source,
                emailMailboxFormat: format,
                emailMailboxMessageCount: messages.length,
                emailMailboxMessageIndex: index,
                emailMailboxMessageOrdinal: index + 1,
              },
              source: messageSource,
            },
          );
          if (!message.attachments || message.attachments.length === 0) {
            return extractedDocuments;
          }

          const embeddedReferences = extractMailboxRecoveredEmbeddedReferences(
            message.raw,
          );
          const messageDocument = extractedDocuments.find(
            (document) => document.metadata?.emailKind === "message",
          );
          const baseMetadata = {
            ...(messageDocument?.metadata ?? {}),
            emailMailboxContainerSource: source,
            emailMailboxFormat: format,
            emailMailboxMessageCount: messages.length,
            emailMailboxMessageIndex: index,
            emailMailboxMessageOrdinal: index + 1,
          };
          const mailboxAttachmentDocuments = await Promise.all(
            message.attachments.map(async (attachment, attachmentIndex) =>
              extraction.extractDocuments({
                contentType: attachment.contentType,
                data: attachment.data,
                extractorRegistry: input.extractorRegistry,
                format:
                  inferFormatFromContentType(attachment.contentType ?? null) ??
                  inferFormatFromName(attachment.fileName),
                metadata: {
                  ...baseMetadata,
                  attachmentIndex,
                  attachmentContentId: attachment.contentId,
                  attachmentContentLocation: attachment.contentLocation,
                  attachmentDisposition:
                    attachment.dispositionType ?? "attachment",
                  attachmentEmbeddedReferenceMatched:
                    (attachment.contentId
                      ? embeddedReferences.contentIds.includes(
                          attachment.contentId,
                        )
                      : false) ||
                    (attachment.contentLocation
                      ? embeddedReferences.contentLocations.includes(
                          attachment.contentLocation,
                        ) || message.raw.includes(attachment.contentLocation)
                      : false),
                  attachmentName: attachment.fileName,
                  attachmentRecoveredFromMailboxContainer: true,
                  emailAttachmentRole: attachment.role,
                  emailAttachmentSource: `${messageSource}#attachments/${attachment.fileName}`,
                  emailKind: "attachment",
                },
                name: attachment.fileName,
                source: `${messageSource}#attachments/${attachment.fileName}`,
                title: messageDocument?.title
                  ? `${messageDocument.title} · ${attachment.fileName}`
                  : attachment.fileName,
              }),
            ),
          );

          return [...extractedDocuments, ...mailboxAttachmentDocuments.flat()];
        }),
      );

      return documents.flat();
    }

    return {
      contentType: input.contentType,
      format: "text",
      metadata: {
        ...(input.metadata ?? {}),
        emailMailboxContainerSource: source,
        emailMailboxFormat: format,
        fileKind: "email_mailbox",
      },
      source,
      text: raw,
      title: input.title,
    };
  },
});
