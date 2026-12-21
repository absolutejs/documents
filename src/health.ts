/**
 * `@absolutejs/documents/health` — health checks of the providers document
 * reading depends on, for `@absolutejs/health`.
 *
 *   const checker = createHealthChecker({
 *     checks: createDocumentsHealthChecks(),
 *   });
 *
 * Nothing to wire: every call to an OCR provider and a media transcriber is
 * recorded by its `name`, and every PDF checkpoint load and save. A provider
 * that throws or returns no text string counts against it. A malformed file
 * is the file's problem and never counts.
 */
import type {
  CheckResult,
  HealthCheckDefinition,
  HealthDescription,
  HealthStatus,
} from "@absolutejs/health";
import {
  documentsCounts,
  documentsHealthEvents,
  type DocumentsFailureKind,
  type DocumentsHealthEvent,
  type DocumentsHealthSeries,
} from "./healthLog";

export {
  clearDocumentsHealthLog,
  type DocumentsHealthEvent,
} from "./healthLog";

export type DocumentsHealthCheckName =
  "documents_ocr" | "documents_transcription" | "documents_checkpoints";

export type DocumentsHealthOptions = {
  /** Suggested status page heading, for checks you make public. */
  group?: string;
  /** The window failures are counted over. Default 15 min. */
  windowMs?: number;
  /** Failures in a row, with no success between, that fail a check. Default 3. */
  failAfter?: number;
  /** After the checks are created, how long a failing check passes (with
   *  `observed.wouldBe`). Default 2 min. */
  graceMs?: number;
  /** Leave out checks for parts the app doesn't use. */
  exclude?: readonly DocumentsHealthCheckName[];
  /** Per check: change its title, impact, audience, group or summary. */
  describe?: Partial<
    Record<DocumentsHealthCheckName, Partial<HealthDescription>>
  >;
  /** Clock, for tests. */
  now?: () => number;
};

const SOURCE = "@absolutejs/documents";
const MINUTE = 60_000;
const DEFAULT_WINDOW_MS = 15 * MINUTE;
const DEFAULT_GRACE_MS = 2 * MINUTE;
const DEFAULT_FAIL_AFTER = 3;
/* Half of them failing is broken, even when others get through. */
const BROKEN_SHARE = 0.5;
const ATTEMPTS_TO_JUDGE = 5;

/* Refused credentials or missing tables stop everything until fixed. */
const LASTING: readonly DocumentsHealthEvent["kind"][] = [
  "credentials",
  "schema",
];
const REASONS: Partial<Record<DocumentsFailureKind, string>> = {
  invalid: ": it returns values it can't use",
  busy: ": it is rate limiting or out of capacity",
  conflict: ": writes keep colliding",
  credentials: ": it refuses the app's credentials",
  down: ": it can't be reached",
  full: ": it is out of space",
  permission: ": it refuses the app's role",
  readonly: ": it only accepts reads",
  rejected: ": it refuses the request",
  schema: ": its tables are missing or out of date",
  timeout: ": it doesn't answer in time",
};

const verdict = (
  status: HealthStatus,
  message: string,
  observed?: Record<string, unknown>,
): CheckResult => ({ message, status, ...(observed && { observed }) });

const failuresInRow = (events: readonly DocumentsHealthEvent[]) =>
  events.slice(events.findLastIndex((event) => event.ok) + 1);

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;
const times = (count: number) => plural(count, "time", "times");

const reason = (events: readonly DocumentsHealthEvent[]) => {
  const [first] = events;
  return first &&
    first.kind !== "success" &&
    events.every((event) => event.kind === first.kind)
    ? (REASONS[first.kind] ?? "")
    : "";
};

export const createDocumentsHealthChecks = (
  options: DocumentsHealthOptions = {},
): HealthCheckDefinition[] => {
  const now = options.now ?? Date.now;
  const createdAt = now();
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const failAfter = options.failAfter ?? DEFAULT_FAIL_AFTER;
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const excluded = new Set(options.exclude ?? []);
  const inWindow = `in the last ${Math.round(windowMs / MINUTE)} min`;

  const graced = (result: CheckResult): CheckResult =>
    result.status !== "pass" && now() - createdAt < graceMs
      ? verdict("pass", `Starting: ${result.message}`, {
          ...result.observed,
          wouldBe: result.status,
        })
      : result;

  const checks: HealthCheckDefinition[] = [];
  const add = (
    name: DocumentsHealthCheckName,
    description: Omit<HealthDescription, "impact"> &
      Partial<Pick<HealthDescription, "impact">>,
    check: () => CheckResult | Promise<CheckResult>,
  ) => {
    if (excluded.has(name)) return;
    const audience =
      options.describe?.[name]?.audience ?? description.audience ?? "team";
    checks.push({
      check: async () => graced(await check()),
      describe: {
        impact: "degraded",
        ...(options.group && audience === "public" && { group: options.group }),
        ...description,
        ...options.describe?.[name],
        audience,
        source: SOURCE,
      },
      kind: "readiness",
      name,
    });
  };

  /* Each part is judged by itself, so one that always fails can't hide behind
   * the others. */
  const judge = (
    series: DocumentsHealthSeries,
    words: { failed: string; working: string },
    settings: { quiet?: DocumentsFailureKind; share?: number } = {},
  ) => {
    const since = now() - windowMs;
    const tolerated = settings.share ?? 0;
    const events = documentsHealthEvents(series).filter(
      (event) => event.at >= since,
    );
    const byPart = Map.groupBy(events, (event) => event.key);
    const parts = [...byPart].map(([key, own]) => {
      const counts = documentsCounts(series, key, since);
      return {
        counts,
        failures: own.filter((event) => !event.ok),
        key,
        row: failuresInRow(own),
        share: counts.failed / Math.max(1, counts.failed + counts.ok),
      };
    });
    const worst = parts.toSorted((a, b) => b.row.length - a.row.length);
    const observed = {
      failing: parts
        .filter((part) => part.failures.length > 0)
        .map((part) => part.key),
      failures: parts.reduce((sum, part) => sum + part.counts.failed, 0),
      failuresInRow: worst[0]?.row.length ?? 0,
      successes: parts.reduce((sum, part) => sum + part.counts.ok, 0),
      windowMs,
    };
    const stays = worst.find(({ row }) => {
      const last = row.at(-1);
      return last !== undefined && LASTING.includes(last.kind);
    });
    if (stays)
      return verdict(
        "fail",
        `${words.failed}${reason(stays.row.slice(-1))}`,
        observed,
      );
    const [longest] = worst;
    if (longest && longest.row.length >= failAfter)
      return verdict(
        "fail",
        `${words.failed} ${times(longest.row.length)} in a row${reason(longest.row)}`,
        observed,
      );
    const message = (part: (typeof parts)[number]) =>
      `${words.failed} ${times(part.counts.failed)} ${inWindow}${reason(part.failures)}`;
    const broken = parts.find(
      ({ counts, share }) =>
        counts.failed + counts.ok >= ATTEMPTS_TO_JUDGE && share >= BROKEN_SHARE,
    );
    if (broken) return verdict("fail", message(broken), observed);
    // A quiet kind only counts in a row or as a broken share: anyone can
    // send one forged request.
    const some = parts.find(
      ({ failures, share }) =>
        failures.some((event) => event.kind !== settings.quiet) &&
        share >= tolerated,
    );
    if (some) return verdict("warn", message(some), observed);
    return verdict("pass", words.working, observed);
  };

  const part = (
    name: DocumentsHealthCheckName,
    series: DocumentsHealthSeries,
    description: Omit<HealthDescription, "impact"> &
      Partial<Pick<HealthDescription, "impact">>,
    words: { failed: string; working: string },
    settings?: { quiet?: DocumentsFailureKind },
  ) =>
    add(name, { impact: "partial_outage", ...description }, () =>
      judge(series, words, settings),
    );

  part(
    "documents_ocr",
    "recognition",
    {
      summary:
        "OCR providers keep failing or returning no text, so scanned PDFs and images can't be read.",
      title: "Document OCR",
    },
    {
      failed: "An OCR provider failed",
      working: "OCR providers read text",
    },
  );

  part(
    "documents_transcription",
    "transcription",
    {
      summary:
        "Media transcribers keep failing or returning no text, so audio and video can't be read.",
      title: "Media transcription",
    },
    {
      failed: "A media transcriber failed",
      working: "Media transcribers return text",
    },
  );

  part(
    "documents_checkpoints",
    "checkpoints",
    {
      impact: "degraded",
      summary:
        "The PDF checkpoint store keeps failing, so long PDF reads lose their progress and stop.",
      title: "PDF checkpoints",
    },
    {
      failed: "The PDF checkpoint store failed",
      working: "PDF checkpoints load and save",
    },
  );

  return checks;
};
