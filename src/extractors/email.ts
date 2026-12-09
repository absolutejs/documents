import { decodeLatin1 } from "../binary";
import { requireExtractionContext } from "../context";
import { decodeEmlxMessageData } from "../email/maildir";
import { splitMboxMessages } from "../email/mbox";
import { extractEmailDocumentsFromRawMessage } from "../email/message";
import { DEFAULT_BINARY_NAME, inferExtensionFromInput } from "../formats";
import { slugify } from "../identity";
import { type FileExtractor } from "../types";
import { emailExtractorSupports } from "./supports";

export const createEmailExtractor = (): FileExtractor => ({
  name: "absolute_email",
  supports: emailExtractorSupports,
  extract: async (input, context) => {
    const extraction = requireExtractionContext(context, "absolute_email");
    const source =
      input.source ??
      input.path ??
      input.name ??
      `${slugify(input.title ?? DEFAULT_BINARY_NAME)}.eml`;
    const extension = inferExtensionFromInput(input);
    const emlx =
      extension === ".emlx" ? decodeEmlxMessageData(input.data) : undefined;
    const raw = emlx?.raw ?? decodeLatin1(input.data);
    if (extension === ".emlx") {
      return extractEmailDocumentsFromRawMessage(extraction, input, raw, {
        metadata: {
          emailMailboxContainerSource: source,
          emailMailboxFormat: "emlx",
          emailMailboxMessageCount: 1,
          emailMailboxMessageIndex: 0,
          emailMailboxMessageOrdinal: 1,
          ...(typeof emlx?.messageByteLength === "number"
            ? {
                emailMailboxMessageByteLength: emlx.messageByteLength,
              }
            : {}),
          ...(emlx?.hasTrailingMetadata
            ? { emailMailboxHasTrailingMetadata: true }
            : {}),
        },
        source,
      });
    }
    if (extension === ".mbox" || extension === ".mbx") {
      const messages = splitMboxMessages(raw);
      const documents = await Promise.all(
        messages.map((messageRaw, index) =>
          extractEmailDocumentsFromRawMessage(extraction, input, messageRaw, {
            metadata: {
              emailMailboxContainerSource: source,
              emailMailboxFormat: "mbox",
              emailMailboxMessageCount: messages.length,
              emailMailboxMessageIndex: index,
              emailMailboxMessageOrdinal: index + 1,
            },
            source: `${source}#messages/${index + 1}`,
          }),
        ),
      );

      return documents.flat();
    }

    return extractEmailDocumentsFromRawMessage(extraction, input, raw, {
      source,
    });
  },
});
