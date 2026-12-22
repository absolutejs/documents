import { boundedTool, ToolError } from "../boundedTool";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** PDF parsing runs in killable Linux processes with no application credentials.
 * Poppler and util-linux prlimit must be installed by the host. No unsafe fallback. */
export type BoundedPDFOptions = {
  signal?: AbortSignal;
  maxFileBytes?: number;
  maxPages?: number;
  maxOutputBytes?: number;
  memoryBytes?: number;
  timeoutMs?: number;
  executableDirectory?: string;
};
export class PDFSafetyError extends Error {
  diagnostics?: {
    tool: string;
    exitCode?: number;
    elapsedMs: number;
    timedOut: boolean;
    memoryBytes: number;
    maxOutputBytes: number;
  };
  constructor(
    readonly code:
      | "size"
      | "pages"
      | "password"
      | "invalid"
      | "resources"
      | "output",
    message: string,
  ) {
    super(message);
    this.name = "PDFSafetyError";
  }
}
const MIB = 1024 * 1024;
export const inspectBoundedPDF = async (
  path: string,
  options: BoundedPDFOptions = {},
) => {
  for (const [name, value] of Object.entries(options)) {
    if (
      [
        "maxFileBytes",
        "maxPages",
        "maxOutputBytes",
        "memoryBytes",
        "timeoutMs",
      ].includes(name) &&
      (!Number.isSafeInteger(value) || Number(value) <= 0)
    )
      throw new RangeError(`PDF ${name} must be a positive safe integer`);
  }
  options.signal?.throwIfAborted();
  const source = resolve(path);
  const size = (await stat(source)).size;
  if (size > (options.maxFileBytes ?? 100 * MIB))
    throw new PDFSafetyError(
      "size",
      "This PDF exceeds the supported file size. Export a smaller PDF or split it into relevant documents.",
    );
  const header = await Bun.file(source).slice(0, 1024).text();
  if (!header.includes("%PDF-"))
    throw new PDFSafetyError(
      "invalid",
      "This file is not a readable PDF. Export it as PDF again.",
    );
  const execute = boundedTool(options);
  const run = async (tool: string, args: string[], limit?: number) => {
    try {
      return await execute(tool, args, limit);
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      const issue = new PDFSafetyError(
        error.code,
        error.code === "password"
          ? "This PDF is password-protected. Upload an unlocked copy."
          : error.code === "output"
            ? "This PDF expands beyond safe processing limits. Export a simpler PDF or split it into relevant documents."
            : error.diagnostics?.timedOut
              ? "This PDF exceeded its processing time limit. Export a simpler PDF or split it into relevant documents."
              : "This PDF could not be processed safely. Export it as a new PDF or split it into relevant documents.",
      );
      issue.diagnostics = error.diagnostics;
      throw issue;
    }
  };
  const info = (await run("pdfinfo", [source], 64 * 1024)).toString();
  const pages = Number(info.match(/^Pages:\s+(\d+)$/m)?.[1]);
  if (!Number.isSafeInteger(pages) || pages < 1)
    throw new PDFSafetyError(
      "invalid",
      "No readable pages were found in this PDF.",
    );
  if (pages > (options.maxPages ?? 10_000))
    throw new PDFSafetyError(
      "pages",
      "This PDF contains too many pages for one intake document. Split it into relevant documents.",
    );
  const imageList = (await run("pdfimages", ["-list", source])).toString();
  const imagePages = new Set(
    imageList.split("\n").flatMap((line) => {
      const match = line.match(/^\s*(\d+)\s+\d+\s+(?:image|mask|smask)\s/);
      return match ? [Number(match[1])] : [];
    }),
  );
  const readPage = async (page: number) => {
    if (!Number.isInteger(page) || page < 1 || page > pages)
      throw new RangeError("PDF page is outside this document");
    const text = (
      await run("pdftotext", [
        "-f",
        String(page),
        "-l",
        String(page),
        "-layout",
        "-enc",
        "UTF-8",
        source,
        "-",
      ])
    )
      .toString()
      .replaceAll("\f", "")
      .trim();
    let needsOCR = imagePages.has(page) || !text;
    if (!text) {
      // An exactly white raster is blank, not a paid OCR request. Do not infer
      // that vector-only pages are empty: outlined text has no text layer.
      const directory = await mkdtemp(join(tmpdir(), "rag-pdf-blank-"));
      try {
        const output = join(directory, "page");
        await run("pdftoppm", [
          "-f",
          String(page),
          "-l",
          String(page),
          "-singlefile",
          "-scale-to",
          "1600",
          "-gray",
          source,
          output,
        ]);
        const file = `${output}.pgm`;
        if ((await stat(file)).size > 4 * MIB)
          throw new PDFSafetyError(
            "output",
            "The rendered page exceeds safe processing limits.",
          );
        const raster = await readFile(file);
        const header = raster
          .subarray(0, 100)
          .toString("ascii")
          .match(/^P5\n(\d+) (\d+)\n255\n/);
        if (
          !header ||
          raster.length !==
            header[0].length + Number(header[1]) * Number(header[2])
        )
          throw new PDFSafetyError(
            "invalid",
            "This PDF page could not be inspected safely.",
          );
        needsOCR = !raster
          .subarray(header[0].length)
          .every((pixel) => pixel === 255);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
    return { page, text, needsOCR };
  };
  const renderPage = async (page: number) => {
    if (!Number.isInteger(page) || page < 1 || page > pages)
      throw new RangeError("PDF page is outside this document");
    const directory = await mkdtemp(join(tmpdir(), "rag-pdf-page-"));
    try {
      const output = join(directory, "page");
      await run("pdftoppm", [
        "-f",
        String(page),
        "-l",
        String(page),
        "-singlefile",
        "-scale-to",
        "1600",
        "-png",
        source,
        output,
      ]);
      const file = `${output}.png`;
      if ((await stat(file)).size > 16 * MIB)
        throw new PDFSafetyError(
          "output",
          "The rendered page exceeds safe processing limits.",
        );
      return new Uint8Array(await readFile(file));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };
  return { pages, imagePages: [...imagePages], readPage, renderPage };
};

/** Inspect a private, stable copy. Do not retain the page readers outside work. */
export async function withBoundedPDF<T>(
  bytes: Uint8Array,
  options: BoundedPDFOptions & { maxPages: number; maxFileBytes: number },
  work: (reader: Awaited<ReturnType<typeof inspectBoundedPDF>>) => Promise<T>,
): Promise<T> {
  const limits = { ...options };
  if (
    !Number.isSafeInteger(limits.maxPages) ||
    limits.maxPages < 1 ||
    !Number.isSafeInteger(limits.maxFileBytes) ||
    limits.maxFileBytes < 1
  )
    throw new RangeError("Explicit positive file and page limits required");
  limits.signal?.throwIfAborted();
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength === 0 ||
    bytes.byteLength > limits.maxFileBytes
  )
    throw new PDFSafetyError("size", "PDF outside approved byte limits.");
  const snapshot = new Uint8Array(bytes);
  const directory = await mkdtemp(join(tmpdir(), "absolute-pdf-"));
  try {
    const path = join(directory, "source.pdf");
    await writeFile(path, snapshot, { mode: 0o600, flag: "wx" });
    const reader = await inspectBoundedPDF(path, limits);
    limits.signal?.throwIfAborted();
    return await work(reader);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
