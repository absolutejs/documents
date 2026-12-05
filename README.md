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
