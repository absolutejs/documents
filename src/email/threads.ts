import { type DocumentContent } from "../types";

const collectEmailThreadParticipants = (documents: DocumentContent[]) => {
  const participants = new Set<string>();
  const participantAddresses = new Set<string>();
  const participantDisplayNames = new Set<string>();

  for (const document of documents) {
    const parsedParticipantAddresses = Array.isArray(
      document.metadata?.participantAddresses,
    )
      ? document.metadata.participantAddresses
      : [];
    for (const address of parsedParticipantAddresses) {
      if (typeof address === "string" && address.trim().length > 0) {
        participantAddresses.add(address.trim());
        participants.add(address.trim());
      }
    }
    const parsedParticipantDisplayNames = Array.isArray(
      document.metadata?.participantDisplayNames,
    )
      ? document.metadata.participantDisplayNames
      : [];
    for (const name of parsedParticipantDisplayNames) {
      if (typeof name === "string" && name.trim().length > 0) {
        participantDisplayNames.add(name.trim());
      }
    }

    const from = document.metadata?.from;
    if (typeof from === "string" && from.trim().length > 0) {
      participants.add(from.trim());
    }

    const to = document.metadata?.to;
    if (typeof to === "string" && to.trim().length > 0) {
      for (const recipient of to
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)) {
        participants.add(recipient);
      }
    }
  }

  return {
    participantAddresses: [...participantAddresses],
    participantDisplayNames: [...participantDisplayNames],
    participants: [...participants],
  };
};

export const reconcileLoadedEmailThreads = <Document extends DocumentContent>(
  documents: Document[],
): Document[] => {
  const messageDocuments = documents.filter(
    (document) => document.metadata?.emailKind === "message",
  );
  if (messageDocuments.length === 0) {
    return documents;
  }

  const parent = messageDocuments.map((_, index) => index);
  const find = (index: number): number => {
    let current = index;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]!]!;
      current = parent[current]!;
    }
    return current;
  };
  const union = (left: number, right: number) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) {
      parent[rightRoot] = leftRoot;
    }
  };
  const messageIndexById = new Map<string, number>();
  const messageIndexBySource = new Map<string, number>();
  const messageIndexesByThreadKey = new Map<string, number[]>();
  for (const [index, document] of messageDocuments.entries()) {
    const messageId = document.metadata?.messageId;
    if (typeof messageId === "string" && messageId.length > 0) {
      messageIndexById.set(messageId, index);
    }
    if (typeof document.source === "string" && document.source.length > 0) {
      messageIndexBySource.set(document.source, index);
    }
    const threadKey = document.metadata?.threadKey;
    if (typeof threadKey === "string" && threadKey.trim().length > 0) {
      const normalizedThreadKey = threadKey.trim();
      const current = messageIndexesByThreadKey.get(normalizedThreadKey);
      if (current) {
        current.push(index);
      } else {
        messageIndexesByThreadKey.set(normalizedThreadKey, [index]);
      }
    }
  }

  for (const indexes of messageIndexesByThreadKey.values()) {
    for (let index = 1; index < indexes.length; index += 1) {
      union(indexes[0]!, indexes[index]!);
    }
  }
  for (const [index, document] of messageDocuments.entries()) {
    const inReplyTo = document.metadata?.inReplyTo;
    if (typeof inReplyTo === "string" && inReplyTo.length > 0) {
      const parentIndex = messageIndexById.get(inReplyTo);
      if (typeof parentIndex === "number") {
        union(index, parentIndex);
      }
    }
    const threadMessageIds = Array.isArray(document.metadata?.threadMessageIds)
      ? document.metadata.threadMessageIds
      : [];
    for (const relatedMessageId of threadMessageIds) {
      if (
        typeof relatedMessageId !== "string" ||
        relatedMessageId.length === 0
      ) {
        continue;
      }
      const relatedIndex = messageIndexById.get(relatedMessageId);
      if (typeof relatedIndex === "number") {
        union(index, relatedIndex);
      }
    }
  }

  const threadGroups = new Map<number, DocumentContent[]>();
  for (const [index, document] of messageDocuments.entries()) {
    const component = find(index);
    const current = threadGroups.get(component);
    if (current) {
      current.push(document);
    } else {
      threadGroups.set(component, [document]);
    }
  }
  for (const document of documents) {
    if (document.metadata?.emailKind === "message") {
      continue;
    }
    const messageSource = document.metadata?.emailMessageSource;
    if (typeof messageSource === "string" && messageSource.length > 0) {
      const messageIndex = messageIndexBySource.get(messageSource);
      if (typeof messageIndex === "number") {
        const component = find(messageIndex);
        const current = threadGroups.get(component);
        if (current) {
          current.push(document);
        } else {
          threadGroups.set(component, [document]);
        }
        continue;
      }
    }

    const threadKey = document.metadata?.threadKey;
    if (typeof threadKey === "string" && threadKey.trim().length > 0) {
      const candidateIndexes = messageIndexesByThreadKey.get(threadKey.trim());
      const candidateIndex = candidateIndexes?.[0];
      if (typeof candidateIndex === "number") {
        const component = find(candidateIndex);
        const current = threadGroups.get(component);
        if (current) {
          current.push(document);
        } else {
          threadGroups.set(component, [document]);
        }
      }
    }
  }

  for (const [, threadDocuments] of threadGroups.entries()) {
    const componentMessages = threadDocuments.filter(
      (document) => document.metadata?.emailKind === "message",
    );
    if (componentMessages.length === 0) {
      continue;
    }
    const threadKey = (() => {
      const rootByReply = componentMessages.find(
        (document) =>
          typeof document.metadata?.inReplyTo !== "string" ||
          document.metadata.inReplyTo.length === 0,
      );
      const rootCandidate = rootByReply ?? componentMessages[0];
      return (
        (typeof rootCandidate?.metadata?.threadKey === "string" &&
        rootCandidate.metadata.threadKey.trim().length > 0
          ? rootCandidate.metadata.threadKey.trim()
          : undefined) ??
        componentMessages
          .map((document) => document.metadata?.threadKey)
          .find(
            (value): value is string =>
              typeof value === "string" && value.trim().length > 0,
          )
          ?.trim() ??
        "email-thread"
      );
    })();

    const knownThreadMessageIds: string[] = [];
    const seenKnownThreadMessageIds = new Set<string>();
    for (const document of threadDocuments) {
      const threadMessageIds = Array.isArray(
        document.metadata?.threadMessageIds,
      )
        ? document.metadata?.threadMessageIds
        : [];
      for (const messageId of threadMessageIds) {
        if (
          typeof messageId === "string" &&
          messageId.length > 0 &&
          !seenKnownThreadMessageIds.has(messageId)
        ) {
          seenKnownThreadMessageIds.add(messageId);
          knownThreadMessageIds.push(messageId);
        }
      }
      const messageId = document.metadata?.messageId;
      if (
        typeof messageId === "string" &&
        messageId.length > 0 &&
        !seenKnownThreadMessageIds.has(messageId)
      ) {
        seenKnownThreadMessageIds.add(messageId);
        knownThreadMessageIds.push(messageId);
      }
    }

    const loadedMessageIds = componentMessages
      .map((document) => document.metadata?.messageId)
      .filter(
        (value): value is string =>
          typeof value === "string" && value.length > 0,
      );
    const loadedMessageIdSet = new Set(loadedMessageIds);
    const loadedMessageSourceById = new Map<string, string>();
    for (const document of componentMessages) {
      const messageId = document.metadata?.messageId;
      if (
        typeof messageId === "string" &&
        messageId.length > 0 &&
        typeof document.source === "string" &&
        document.source.length > 0
      ) {
        loadedMessageSourceById.set(messageId, document.source);
      }
    }
    const replySiblingGroups = new Map<string, typeof componentMessages>();
    for (const document of componentMessages) {
      const inReplyTo = document.metadata?.inReplyTo;
      if (
        typeof inReplyTo !== "string" ||
        inReplyTo.length === 0 ||
        !loadedMessageIdSet.has(inReplyTo)
      ) {
        continue;
      }

      const current = replySiblingGroups.get(inReplyTo);
      if (current) {
        current.push(document);
      } else {
        replySiblingGroups.set(inReplyTo, [document]);
      }
    }
    const replySiblingMetadataByMessageId = new Map<
      string,
      {
        count: number;
        index: number;
        messageIds: string[];
        parentMessageId: string;
        sources: string[];
      }
    >();
    for (const [parentMessageId, siblings] of replySiblingGroups.entries()) {
      const orderedSiblings = [...siblings].sort((left, right) => {
        const leftSource = typeof left.source === "string" ? left.source : "";
        const rightSource =
          typeof right.source === "string" ? right.source : "";
        if (leftSource !== rightSource) {
          return leftSource.localeCompare(rightSource);
        }
        const leftMessageId =
          typeof left.metadata?.messageId === "string"
            ? left.metadata.messageId
            : "";
        const rightMessageId =
          typeof right.metadata?.messageId === "string"
            ? right.metadata.messageId
            : "";
        return leftMessageId.localeCompare(rightMessageId);
      });
      const siblingMessageIds = orderedSiblings
        .map((document) => document.metadata?.messageId)
        .filter(
          (value): value is string =>
            typeof value === "string" && value.length > 0,
        );
      const siblingSources = orderedSiblings
        .map((document) => document.source)
        .filter(
          (value): value is string =>
            typeof value === "string" && value.length > 0,
        );
      for (const [index, sibling] of orderedSiblings.entries()) {
        const messageId = sibling.metadata?.messageId;
        if (typeof messageId !== "string" || messageId.length === 0) {
          continue;
        }
        replySiblingMetadataByMessageId.set(messageId, {
          count: orderedSiblings.length,
          index,
          messageIds: siblingMessageIds,
          parentMessageId,
          sources: siblingSources,
        });
      }
    }

    const threadParticipants = collectEmailThreadParticipants(threadDocuments);
    const loadedMessageSources = messageDocuments
      .map((document) => document.source)
      .filter(
        (value): value is string =>
          typeof value === "string" && value.length > 0,
      );
    const loadedAttachmentCount = threadDocuments.filter(
      (document) => document.metadata?.emailKind === "attachment",
    ).length;
    const threadRootMessageId = (() => {
      const existingRoot = threadDocuments
        .map((document) => document.metadata?.threadRootMessageId)
        .find(
          (value): value is string =>
            typeof value === "string" && value.length > 0,
        );
      return existingRoot ?? loadedMessageIds[0];
    })();

    for (const document of threadDocuments) {
      const messageId =
        typeof document.metadata?.messageId === "string"
          ? document.metadata.messageId
          : undefined;
      const replySiblingMetadata = messageId
        ? replySiblingMetadataByMessageId.get(messageId)
        : undefined;
      document.metadata = {
        ...(document.metadata ?? {}),
        ...(replySiblingMetadata
          ? {
              emailReplySiblingCount: replySiblingMetadata.count,
              emailReplySiblingIndex: replySiblingMetadata.index,
              emailReplySiblingMessageIds: replySiblingMetadata.messageIds,
              emailReplySiblingOrdinal: replySiblingMetadata.index + 1,
              emailReplySiblingParentMessageId:
                replySiblingMetadata.parentMessageId,
              emailReplySiblingSources: replySiblingMetadata.sources,
            }
          : {}),
        threadKey,
        threadKnownMessageCount: knownThreadMessageIds.length,
        threadKnownMessageIds: knownThreadMessageIds,
        threadLoadedAttachmentCount: loadedAttachmentCount,
        threadLoadedMessageCount: loadedMessageIds.length,
        threadLoadedMessageIds: loadedMessageIds,
        threadLoadedMessageSources: loadedMessageSources,
        threadParticipantAddresses: threadParticipants.participantAddresses,
        threadParticipantDisplayNames:
          threadParticipants.participantDisplayNames,
        threadParticipants: threadParticipants.participants,
        threadRootMessageId,
      };

      const inReplyTo = document.metadata?.inReplyTo;
      if (
        typeof inReplyTo === "string" &&
        inReplyTo.length > 0 &&
        loadedMessageIdSet.has(inReplyTo)
      ) {
        document.metadata = {
          ...(document.metadata ?? {}),
          emailReplyParentLoaded: true,
          emailReplyParentMessageId: inReplyTo,
          emailReplyParentSource: loadedMessageSourceById.get(inReplyTo),
        };
      }
    }
  }

  return documents;
};
