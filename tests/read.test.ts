import { expect, test } from "bun:test";
import {
  createFileExtractor,
  readDocument,
  readDocumentUploads,
  readWebDocument,
} from "../src/index";

const bytes = (text: string) => new TextEncoder().encode(text);

test("reads a text file with its name as the source", async () => {
  const document = await readDocument({
    data: bytes("hello there"),
    name: "notes.txt",
  });

  expect(document.text).toBe("hello there");
  expect(document.source).toBe("notes.txt");
  expect(document.metadata?.extractor).toBe("absolute_text");
});

test("a custom extractor's extra fields pass through", async () => {
  const shouting = createFileExtractor({
    extract: (input) => ({
      chunking: { strategy: "sentence" },
      text: new TextDecoder().decode(input.data).toUpperCase(),
    }),
    name: "shouting",
    supports: () => true,
  });
  const document = await readDocument(
    { data: bytes("quiet"), name: "a.txt" },
    { extractors: [shouting] },
  );

  expect(document.text).toBe("QUIET");
  expect(Reflect.get(document, "chunking")).toEqual({ strategy: "sentence" });
});

test("reads uploads sent as base64", async () => {
  const [document] = await readDocumentUploads([
    {
      content: Buffer.from("from an upload").toString("base64"),
      encoding: "base64",
      name: "u.md",
    },
  ]);

  expect(document?.text).toContain("from an upload");
  expect(document?.format).toBe("markdown");
});

test("refuses a file no extractor reads", async () => {
  await expect(
    readDocument({
      data: new Uint8Array([0, 1, 2, 255, 0, 7]),
      name: "blob.bin",
    }),
  ).rejects.toThrow("No document extractor matched");
});

test("reads a document behind a URL for @absolutejs/search", async () => {
  const page = await readWebDocument({
    body: bytes("# Title\n\nBody text"),
    contentType: "text/markdown",
    url: "https://example.com/docs/readme.md",
  });

  expect(page.text).toContain("Body text");
});
