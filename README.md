# @absolutejs/documents

Read files into text. PDFs, Word/Excel/PowerPoint and OpenDocument, EPUB, RTF
and legacy documents, email (`.eml`, `.emlx`, `.mbox`, Maildir, PST/OST) and
zip/tar/gzip archives come back as plain text with their title, format and
source. OCR and audio/video transcription are providers you plug in.

```ts
import { readDocument, readDocumentFile } from "@absolutejs/documents";

const report = await readDocumentFile("./q3-report.pdf");
const upload = await readDocument({ data: bytes, name: "notes.docx" });
```

A file that holds several documents (a mailbox, an archive) returns all of
them from `readDocuments`. Add your own reader for a file type with
`createFileExtractor` and pass it in `extractors`, or order readers with
`createExtractorRegistry`.

## With @absolutejs/search

`readWebDocument` lets the web reader read what isn't HTML:

```ts
import { readWebpage } from "@absolutejs/search/web";
import { readWebDocument } from "@absolutejs/documents";

const page = await readWebpage({ url, readDocument: readWebDocument });
```

## With @absolutejs/rag

rag builds on this package for ingestion and re-exports its pieces under
their original `RAG` names; you don't need to install both.

## PDF processing

Rendering and paged OCR use `pdftoppm` (poppler-utils) when it is installed.

## License

Business Source License 1.1; see [LICENSE](LICENSE).

## Health checks

`@absolutejs/documents/health` gives checks for `@absolutejs/health` (an
optional peer):

```ts
import { createDocumentsHealthChecks } from "@absolutejs/documents/health";

createDocumentsHealthChecks();
```

| Check                     | Fails when                                                         |
| ------------------------- | ------------------------------------------------------------------ |
| `documents_ocr`           | OCR providers keep throwing or returning no text, keyed by `name`. |
| `documents_transcription` | Media transcribers keep throwing or returning no text.             |
| `documents_checkpoints`   | The PDF checkpoint store keeps failing to load or save (degraded). |

Nothing to wire: every provider call is recorded as it runs. A malformed file
is the file's problem and never counts.

## Migrating OCR to 0.2

Only explicitly trusted local recognition can use the legacy helpers. Add `trust: "local"` to the options for createPagedPDFExtractor and createPDFOCRExtractor, or to the provider passed to createImageOCRExtractor. This is a host assertion. Local checkpoints can contain plaintext and cannot fence concurrent workers. Do not label a paid API as local.

For paid PDF recognition use the durable AI Gateway OCR path. The new `withBoundedPDF(bytes, { maxPages, maxFileBytes }, work)` helper in @absolutejs/documents/pdf makes a private temporary snapshot, runs the bounded Linux Poppler inspector and removes the snapshot when work settles. Install Poppler and util-linux, use a private temporary filesystem, await all readers inside work and limit concurrent jobs. The helper itself never contacts a recognition provider.

## Recorded media in 0.3

Pass `trust: "local"` to createMediaFileExtractor only for trusted local processing. For paid work use Gateway transcription and feed verified results to mediaDocuments. Plain file extraction has no replay protection.

Import prepareAudio from @absolutejs/documents/audio on Linux workers with /usr/bin/ffmpeg, ffprobe and prlimit installed. Supply maxFileBytes up to 32 MiB and maxSeconds up to 600. WAV, FLAC, MP3, AAC, Ogg, WebM and MP4 inputs require one mono or stereo audio track. The decoder discards video and metadata, bounds output using decoded samples and returns sequential WAV chunks of at most 60 seconds. audioChunks accepts raw 16 kHz mono signed 16-bit little-endian PCM. Use isolated workers with no network or secrets, patched codecs and bounded concurrency. Resource limits alone do not isolate a codec.
