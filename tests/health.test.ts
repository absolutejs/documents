import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PDFDocument } from "pdf-lib";
import {
  createImageOCRExtractor,
  createMediaFileExtractor,
  createPagedPDFExtractor,
  type OCRProvider,
} from "../src";
import {
  clearDocumentsHealthLog,
  createDocumentsHealthChecks,
  type DocumentsHealthCheckName,
} from "../src/health";

beforeEach(() => clearDocumentsHealthLog());
afterEach(() => clearDocumentsHealthLog());

const run = async (name: DocumentsHealthCheckName) => {
  const check = createDocumentsHealthChecks({ graceMs: 0 }).find(
    (entry) => entry.name === name,
  );
  if (!check) throw new Error(`no check ${name}`);
  return check.check();
};

const image = {
  contentType: "image/png",
  data: new Uint8Array([137, 80, 78, 71]),
  name: "scan.png",
};
const times = async (count: number, call: () => Promise<unknown>) => {
  for (let index = 0; index < count; index += 1)
    await call().catch(() => undefined);
};

describe("documents health", () => {
  test("names its checks", () => {
    expect(createDocumentsHealthChecks().map((check) => check.name)).toEqual([
      "documents_ocr",
      "documents_transcription",
      "documents_checkpoints",
    ]);
  });

  test("an OCR provider that throws or returns no text fails, by name", async () => {
    const good = createImageOCRExtractor({
      trust: "local",
      extractText: () => ({ text: "invoice 42" }),
      name: "vision",
    });
    await good.extract(image);
    expect((await run("documents_ocr")).status).toBe("pass");

    const down = createImageOCRExtractor({
      trust: "local",
      extractText: () => {
        throw new Error("OCR service: 503");
      },
      name: "vision",
    });
    await times(3, () => Promise.resolve(down.extract(image)));
    expect(await run("documents_ocr")).toMatchObject({
      observed: { failing: ["vision"] },
      status: "fail",
    });

    clearDocumentsHealthLog();
    const empty = createImageOCRExtractor({
      trust: "local",
      extractText: () => ({}) as unknown as { text: string },
      name: "vision",
    });
    await times(3, () => Promise.resolve(empty.extract(image)));
    expect((await run("documents_ocr")).status).toBe("fail");
  });

  test("a failing transcriber fails transcription", async () => {
    const extractor = createMediaFileExtractor({
      trust: "local",
      name: "whisper",
      transcribe: () => {
        throw new Error("transcriber: ECONNREFUSED");
      },
    });
    await times(3, () =>
      Promise.resolve(
        extractor.extract({
          contentType: "audio/mpeg",
          data: new Uint8Array([1]),
          name: "call.mp3",
        }),
      ),
    );
    expect((await run("documents_transcription")).status).toBe("fail");
  });

  test("a failing checkpoint store fails checkpoints", async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText("Business evidence page 1");
    const data = await doc.save();
    const provider: OCRProvider = {
      extractText: () => ({ text: "unused" }),
      name: "vision",
    };
    const extractor = createPagedPDFExtractor({
      trust: "local",
      checkpoints: {
        load: async () => {
          throw new Error("checkpoint store: ECONNREFUSED");
        },
        save: async () => undefined,
      },
      provider,
    });
    await times(3, () =>
      Promise.resolve(
        extractor.extract({
          contentType: "application/pdf",
          data,
          name: "a.pdf",
        }),
      ),
    );
    expect((await run("documents_checkpoints")).status).toBe("fail");
  });
});
