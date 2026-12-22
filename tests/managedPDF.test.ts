import { test, expect } from "bun:test";
import { PDFDocument } from "pdf-lib";
import {
  withBoundedPDF,
  createPagedPDFExtractor,
  createImageOCRExtractor,
  createPDFOCRExtractor,
} from "../src";
test("unmanaged image and PDF recognition require a local declaration", () => {
  const provider = { name: "fixture", extractText: () => ({ text: "test" }) };
  expect(() => createImageOCRExtractor(provider as never)).toThrow("local");
  for (const factory of [createPagedPDFExtractor, createPDFOCRExtractor])
    expect(() => factory({ provider } as never)).toThrow("local");
});
test("preflight snapshots caller bytes, enforces page and byte limits and discards scratch data", async () => {
  const doc = await PDFDocument.create();
  doc
    .addPage([200, 200])
    .drawRectangle({ x: 10, y: 10, width: 30, height: 20 });
  doc.addPage([200, 200]);
  const bytes = await doc.save();
  const options = { maxPages: 2, maxFileBytes: 100000 };
  let calls = 0;
  for (const override of [
    { maxPages: 1 },
    { maxPages: 0 },
    { maxFileBytes: 1 },
  ]) {
    await expect(
      withBoundedPDF(bytes, { ...options, ...override }, async () => calls++),
    ).rejects.toThrow();
  }
  expect(calls).toBe(0);
  const work = withBoundedPDF(bytes, options, async (reader) => {
    expect((await reader.readPage(1)).needsOCR).toBe(true);
    expect((await reader.readPage(2)).needsOCR).toBe(false);
    expect((await reader.renderPage(1)).length).toBeGreaterThan(8);
    return reader;
  });
  bytes.fill(0);
  const reader = await work;
  await expect(reader.readPage(1)).rejects.toThrow();
});
