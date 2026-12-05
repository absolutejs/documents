export const readUInt16LE = (data: Uint8Array, offset: number) =>
  data[offset]! | (data[offset + 1]! << 8);

export const readUInt32LE = (data: Uint8Array, offset: number) =>
  (data[offset]! |
    (data[offset + 1]! << 8) |
    (data[offset + 2]! << 16) |
    (data[offset + 3]! << 24)) >>>
  0;

export const decodeUtf8 = (data: Uint8Array) =>
  Buffer.from(data).toString("utf8");

/**
 * Byte-preserving decode: each byte becomes the char with that code.
 *
 * A raw message must NOT be read as utf8 before its parts are parsed — a
 * part declaring iso-8859-1 or shift_jis has already been corrupted into
 * replacement characters by then, and no later decode can recover it. Holding
 * the message as latin1 keeps every byte addressable until the part's own
 * charset is known, at which point decodeWithCharset does the real decode.
 */
export const decodeLatin1 = (data: Uint8Array) =>
  Buffer.from(data).toString("latin1");
