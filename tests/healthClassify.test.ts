import { afterEach, expect, test } from "bun:test";
import {
  clearDocumentsHealthLog,
  documentsHealthEvents,
  recordDocumentsFailure,
} from "../src/healthLog";

afterEach(() => clearDocumentsHealthLog());

test("an unparseable response is classified invalid", () => {
  recordDocumentsFailure(
    "checkpoints",
    "api",
    new Error("invalid JSON response from server"),
  );
  expect(documentsHealthEvents("checkpoints").at(-1)?.kind).toBe("invalid");
});
