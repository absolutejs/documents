// Static checks only. Never evaluate caller expressions or report option values.
const targets = [
  { name: "audioChunks", from: "@absolutejs/documents/audio" },
  { name: "validateAudioLimits", from: "@absolutejs/documents/audio" },
  { name: "prepareAudio", from: "@absolutejs/documents/audio" },
  { name: "createDocumentsHealthChecks", from: "@absolutejs/documents/health" },
  { name: "decodeUploadContent", from: "@absolutejs/documents/helpers" },
  { name: "extractDocuments", from: "@absolutejs/documents/helpers" },
  { name: "withBoundedPDF", from: "@absolutejs/documents/pdf" },
  { name: "inspectBoundedPDF", from: "@absolutejs/documents/pdf" },
  { name: "withBoundedPDF", from: "@absolutejs/documents" },
  { name: "inspectBoundedPDF", from: "@absolutejs/documents" },
  {
    name: "createEPUBExtractor",
    from: "@absolutejs/documents",
    methods: ["supports", "extract"],
  },
  {
    name: "createLegacyDocumentExtractor",
    from: "@absolutejs/documents",
    methods: ["supports", "extract"],
  },
  {
    name: "createOfficeDocumentExtractor",
    from: "@absolutejs/documents",
    methods: ["supports", "extract"],
  },
  {
    name: "createTextFileExtractor",
    from: "@absolutejs/documents",
    methods: ["supports", "extract"],
  },
  {
    name: "createMailboxContainerExtractor",
    from: "@absolutejs/documents",
    methods: ["supports", "extract"],
  },
  {
    name: "createEmailExtractor",
    from: "@absolutejs/documents",
    methods: ["supports", "extract"],
  },
  {
    name: "createPDFFileExtractor",
    from: "@absolutejs/documents",
    methods: ["supports", "extract"],
  },
  { name: "mediaDocuments", from: "@absolutejs/documents" },
  {
    name: "createBuiltinArchiveExpander",
    from: "@absolutejs/documents",
    methods: ["expand"],
  },
  {
    name: "createArchiveFileExtractor",
    from: "@absolutejs/documents",
    methods: ["supports", "extract"],
  },
  {
    name: "createArchiveExpander",
    from: "@absolutejs/documents",
    methods: ["expand"],
  },
  {
    name: "createMediaTranscriber",
    from: "@absolutejs/documents",
    methods: ["transcribe"],
  },
  {
    name: "createOCRProvider",
    from: "@absolutejs/documents",
    methods: ["extractText"],
  },
  {
    name: "createFileExtractor",
    from: "@absolutejs/documents",
    methods: ["supports", "extract"],
  },
  { name: "createExtractorRegistry", from: "@absolutejs/documents" },
  { name: "extractDocuments", from: "@absolutejs/documents" },
  { name: "readWebDocument", from: "@absolutejs/documents" },
  { name: "readDocumentUploads", from: "@absolutejs/documents" },
  { name: "readDocumentFile", from: "@absolutejs/documents" },
  { name: "readDocuments", from: "@absolutejs/documents" },
  { name: "readDocument", from: "@absolutejs/documents" },
  {
    name: "createImageOCRExtractor",
    methods: ["supports", "extract"],
    from: "@absolutejs/documents",
    fields: { name: "string", extractText: "function", trust: ["local"] },
  },
  {
    name: "createMediaFileExtractor",
    methods: ["supports", "extract"],
    from: "@absolutejs/documents",
    fields: { name: "string", transcribe: "function", trust: ["local"] },
  },
  {
    name: "createPDFOCRExtractor",
    methods: ["supports", "extract"],
    from: "@absolutejs/documents",
    fields: {
      trust: ["local"],
      alwaysOCR: "boolean",
      minExtractedTextLength: "number",
    },
  },
  {
    name: "createPagedPDFExtractor",
    methods: ["supports", "extract"],
    from: "@absolutejs/documents",
    fields: { trust: ["local"], onProgress: "function" },
  },
];
function inspectDocuments(review, { absent, unknown }) {
  const { call, errors, pending } = review;
  const { get, prod, warnings } = review;
  const { name, method } = call;
  const arg = (i, k) => call.argumentLiteral(i, k);
  const formats = [
    "text",
    "markdown",
    "html",
    "jsonl",
    "tsv",
    "csv",
    "xml",
    "yaml",
  ];
  const nonblank = (v) => typeof v === "string" && v.trim().length > 0;
  function check(k, v, valid, hint, optional = false) {
    if (v === unknown) pending.add(k);
    else if (!(optional && v === absent) && !valid(v))
      errors.add(k + " " + hint);
  }
  function positive(k, v, max = Number.MAX_SAFE_INTEGER, optional = false) {
    check(
      k,
      v,
      (x) => Number.isSafeInteger(x) && x >= 1 && x <= max,
      "requires a positive safe integer" +
        (max === Number.MAX_SAFE_INTEGER ? "" : " up to " + max),
      optional,
    );
  }
  function bytes(key) {
    const value = get(key);
    if (
      value !== unknown ||
      call.isArray(key) ||
      call.objectLiteral(key) ||
      call.callback(key) === true
    )
      errors.add("Pass Uint8Array bytes for " + key);
    else pending.add(key === "data" ? "document bytes" : "binary input");
  }
  function format(value) {
    check(
      "format",
      value,
      (v) => formats.includes(v),
      "must be a supported text format",
      true,
    );
  }
  function upload(value) {
    check("name", value("name"), nonblank, "is required");
    check(
      "content",
      value("content"),
      (v) => typeof v === "string",
      "must be encoded text",
    );
    check(
      "encoding",
      value("encoding"),
      (v) => v === "utf8" || v === "base64",
      "must be utf8 or base64",
      true,
    );
    format(value("format"));
  }
  function list(i, key, label, optional = false) {
    const [parent, child] = key.split(".");
    const items = child
      ? call
          .argumentMembers(i, parent, "registry")
          ?.find((field) => field.name === child)
          ?.items("$self")
      : call.argumentMembers(i, key, "list");
    if (!items) {
      const value = arg(i, key === "$self" ? undefined : key);
      if (value === unknown && !call.argumentMembers(i, key, "registry"))
        pending.add(label);
      else if (!optional || value !== absent)
        errors.add("Supply a list for " + label);
    }
    return items;
  }
  function extractors(i, key) {
    const items = list(i, key, "extractors", true);
    for (const item of items ?? []) {
      if (item.literal("$self") !== unknown) {
        errors.add("Supply extractor objects");
        continue;
      }
      check("extractor.name", item.literal("name"), nonblank, "is required");
      for (const k of ["supports", "extract"])
        check(k, item.callback(k), (v) => v === true, "must be a function");
    }
  }
  function registry(i, key) {
    const root = key === "$self" ? "" : key + ".";
    const [parent, child] = key.split(".");
    const items = child
      ? call
          .argumentMembers(i, parent, "registry")
          ?.find((field) => field.name === child)
          ?.items("$self")
      : call.argumentMembers(i, key, "list");
    if (!items && key !== "$self" && arg(i, key) === absent) return;
    const direct = key === "$self";
    if (!items && !call.argumentMembers(i, key, "registry")) {
      const v = arg(i, direct ? undefined : key);
      if (v === unknown) pending.add("registry");
      else errors.add("Supply a registry or registration list");
      return;
    }
    const entries = items ?? list(i, root + "registrations", "registrations");
    if (!items) {
      check(
        "includeDefaults",
        arg(i, root + "includeDefaults"),
        (v) => typeof v === "boolean",
        "must be boolean",
        true,
      );
      check(
        "defaultOrder",
        arg(i, root + "defaultOrder"),
        (v) => ["registry_first", "defaults_first"].includes(v),
        "must select registry_first or defaults_first",
        true,
      );
      if (entries?.length === 0 && arg(i, root + "includeDefaults") === false)
        warnings.add(
          "No registered or default extractors. Supply explicit extractors when reading",
        );
    }
    const seen = new Set();
    for (const entry of entries ?? []) {
      const n = entry.literal("extractor.name");
      check("extractor.name", n, nonblank, "is required");
      if (typeof n === "string" && seen.has(n))
        warnings.add(
          "Matching registrations with the same extractor name are deduplicated",
        );
      seen.add(n);
      for (const k of ["supports", "extract"])
        check(
          "extractor." + k,
          entry.callback("extractor." + k),
          (v) => v === true,
          "must be a function",
        );
      check(
        "priority",
        entry.literal("priority"),
        Number.isFinite,
        "must be finite",
        true,
      );
      check(
        "match",
        entry.callback("match"),
        (v) => v === true,
        "must be a function",
        true,
      );
      for (const k of ["extensions", "formats", "names", "contentTypes"]) {
        if (entry.literal(k) === absent) continue;
        const values = entry.list(k);
        if (!values) {
          if (entry.literal(k) === unknown) pending.add(k);
          else errors.add("Supply a list for " + k);
          continue;
        }
        for (const value of values)
          if (k === "formats") format(value);
          else
            check(
              k,
              value,
              (v) => nonblank(v) && (k !== "extensions" || v.startsWith(".")),
              k === "extensions"
                ? "must include the leading dot"
                : "must contain nonblank strings",
            );
      }
    }
  }
  function input() {
    bytes("data");
    format(get("format"));
    registry(0, "extractorRegistry");
  }
  if (method) {
    input();
    if (
      method === "extract" &&
      [
        "createArchiveFileExtractor",
        "createEmailExtractor",
        "createMailboxContainerExtractor",
      ].includes(name)
    ) {
      const context = arg(1);
      if (context !== unknown)
        errors.add(
          "Use extractDocuments to supply the recursive extraction context",
        );
      else pending.add("extraction context");
    }
    return;
  }
  if (name === "createExtractorRegistry") {
    registry(0, "$self");
    return;
  }
  if (
    name === "readDocument" ||
    name === "readDocuments" ||
    name === "extractDocuments" ||
    name === "readDocumentFile" ||
    name === "readDocumentUploads"
  ) {
    const file = name === "readDocumentFile";
    if (file) {
      review.text("$self");
      format(arg(1, "format"));
      registry(1, "extractorRegistry");
    } else if (name === "readDocumentUploads") {
      for (const item of list(0, "$self", "uploads") ?? [])
        upload((k) => item.literal(k));
    } else input();
    if (name === "extractDocuments") {
      extractors(1, "$self");
      if (arg(2) !== absent) registry(2, "$self");
    } else {
      const i = file ? 2 : 1;
      extractors(i, "extractors");
      registry(i, "registry");
    }
    return;
  }
  if (name === "decodeUploadContent") {
    upload(get);
    return;
  }
  if (name === "readWebDocument") {
    bytes("body");
    review.text("url");
    review.endpoint("url");
    check(
      "contentType",
      get("contentType"),
      (v) => typeof v === "string",
      "must be a string",
    );
    return;
  }
  if (name === "inspectBoundedPDF" || name === "withBoundedPDF") {
    const scoped = name === "withBoundedPDF";
    if (scoped) {
      bytes("$self");
      check(
        "work",
        call.argumentCallback(2),
        (v) => v === true,
        "requires a reader callback",
      );
    } else review.text("$self");
    for (const k of [
      "maxFileBytes",
      "maxPages",
      "maxOutputBytes",
      "memoryBytes",
      "timeoutMs",
    ])
      positive(
        k,
        arg(1, k),
        Number.MAX_SAFE_INTEGER,
        !scoped || !["maxFileBytes", "maxPages"].includes(k),
      );
    check(
      "executableDirectory",
      arg(1, "executableDirectory"),
      nonblank,
      "must be a nonblank directory",
      true,
    );
    return;
  }
  if (name === "audioChunks") {
    bytes("$self");
    return;
  }
  if (name === "prepareAudio" || name === "validateAudioLimits") {
    const i = name === "prepareAudio" ? 1 : 0;
    if (i) bytes("$self");
    positive("maxFileBytes", arg(i, "maxFileBytes"), 32 * 1024 * 1024);
    positive("maxSeconds", arg(i, "maxSeconds"), 600);
    return;
  }
  if (name === "mediaDocuments") {
    input();
    check(
      "text",
      arg(1, "text"),
      (v) =>
        typeof v === "string" && new TextEncoder().encode(v).length <= 4194304,
      "must be a transcript up to 4 MiB",
    );
    const segments = list(1, "segments", "segments", true);
    let size = 0;
    for (const segment of segments ?? []) {
      const value = segment.literal("text");
      check(
        "segment text",
        value,
        (v) => typeof v === "string",
        "must be text",
      );
      if (typeof value === "string")
        size += new TextEncoder().encode(value).length;
    }
    if (size > 4194304) errors.add("Transcript segments exceed 4 MiB");
    return;
  }
  if (name === "createDocumentsHealthChecks") {
    review.limit("windowMs");
    review.limit("failAfter");
    review.limit("graceMs", 0);
    review.callback("now", true);
    for (const item of list(0, "exclude", "exclude", true) ?? [])
      check(
        "exclude",
        item.literal("$self"),
        (v) =>
          [
            "documents_ocr",
            "documents_transcription",
            "documents_checkpoints",
          ].includes(v),
        "contains an unknown Documents health check",
      );
    return;
  }
  if (
    [
      "createFileExtractor",
      "createArchiveExpander",
      "createArchiveFileExtractor",
      "createMediaTranscriber",
      "createOCRProvider",
    ].includes(name)
  ) {
    review.text("name");
    if (name === "createFileExtractor") {
      review.callback("supports");
      review.callback("extract");
    } else if (name === "createOCRProvider") review.callback("extractText");
    else if (name === "createMediaTranscriber") review.callback("transcribe");
    else {
      review.callback("expand");
      if (name === "createArchiveFileExtractor")
        extractors(1, "entryExtractors");
    }
    return;
  }
  if (
    ![
      "createImageOCRExtractor",
      "createMediaFileExtractor",
      "createPDFOCRExtractor",
      "createPagedPDFExtractor",
    ].includes(name)
  ) {
    if (arg(0) !== absent)
      warnings.add("This built-in extractor does not accept configuration");
    return;
  }
  check(
    "trust",
    get("trust"),
    (v) => v === "local",
    "must explicitly select local processing",
  );
  if (
    name === "createImageOCRExtractor" ||
    name === "createMediaFileExtractor"
  ) {
    review.text("name");
    review.callback(
      name === "createImageOCRExtractor" ? "extractText" : "transcribe",
    );
  } else {
    review.text("provider.name");
    review.callback("provider.extractText");
    if (name === "createPagedPDFExtractor" && get("checkpoints") !== absent)
      review.methods("checkpoints", "load", "save");
    if (
      prod &&
      name === "createPagedPDFExtractor" &&
      get("checkpoints") === absent
    )
      warnings.add(
        "Consider caller-scoped checkpoints to resume incomplete PDF processing",
      );
  }
  const target = targets.find(
    (entry) => entry.name === call.name && entry.from === call.from,
  );
  for (const [key, kind] of Object.entries(target.fields)) {
    const field = call.argumentField?.(0, key);
    if (!field || field.literal === absent) {
      continue;
    }
    const { literal: value, callback } = field;
    if (value === unknown && callback === unknown) {
      pending.add(key);
      continue;
    }
    const valid = Array.isArray(kind)
      ? kind.includes(value)
      : kind === "function"
        ? callback === true
        : typeof value === kind;
    if (!valid) {
      errors.add(
        "Set " +
          key +
          " to " +
          (Array.isArray(kind) ? "one of " + kind.join(", ") : "a " + kind),
      );
      continue;
    }
    if (["name"].includes(key) && !(value.trim().length > 0))
      errors.add("Use nonblank text for " + key);
    if (
      ["minExtractedTextLength"].includes(key) &&
      !(Number.isSafeInteger(value) && value >= 0)
    )
      errors.add("Use a nonnegative integer for " + key);
  }
}
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "documents diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectDocuments);
  },
};
