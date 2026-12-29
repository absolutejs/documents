import { expect, test } from "bun:test";
import {
  createPagedPDFExtractor,
  createPDFFileExtractor,
  createPDFOCRExtractor,
  readDocument,
} from "../src";
const data = new Uint8Array();
const options = {
  trust: "local" as const,
  provider: { name: "fixture", extractText: () => ({ text: "fixture" }) },
};
for (const extractor of [
  createPDFFileExtractor(),
  createPDFOCRExtractor(options),
  createPagedPDFExtractor(options),
]) {
  test(
    extractor.name + " handles MIME parameters without an extension",
    async () => {
      expect(
        await extractor.supports({
          data,
          path: "/tmp/upload",
          name: "scan.PDF",
        }),
      ).toBe(true);
      expect(
        await extractor.supports({
          data,
          contentType: 'Application/PDF; name="document.pdf"',
        }),
      ).toBe(true);
      expect(
        await extractor.supports({
          data,
          source: "https://example.test/a.pdf?download=1",
        }),
      ).toBe(true);
    },
  );
  test(
    extractor.name + " ignores a PDF string inside another type",
    async () => {
      expect(
        await extractor.supports({
          data,
          source: "https://example.test/a.txt?ref=file.pdf",
        }),
      ).toBe(false);
      for (const contentType of [
        'text/plain; name="application/pdf"',
        "application/pdf-extra",
      ])
        expect(await extractor.supports({ data, contentType })).toBe(false);
    },
  );
}
test("media type registration retains input parameters in metadata", async () => {
  const contentType = "Text/Plain; charset=utf-8";
  const custom = {
    name: "custom",
    supports: () => true,
    extract: () => ({ text: "selected" }),
  };
  const read = (match: string) =>
    readDocument(
      { data, name: "test.txt", contentType },
      { registry: [{ contentTypes: [match], extractor: custom }] },
    );
  expect((await read("text/plain")).metadata).toMatchObject({
    extractor: "custom",
    contentType,
  });
  expect((await read(contentType)).metadata?.extractor).toBe("custom");
  expect((await read("text/plain; charset=ascii")).metadata?.extractor).toBe(
    "absolute_text",
  );
});
