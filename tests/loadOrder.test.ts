import { expect, test } from "bun:test";

// The registry builds its default extractors from the archive extractor, and the
// archive extractor recurses through the registry. Whichever loads first must not
// see the other half-initialised, in source or in the built bundle.
const loadsFirst = async (entry: string) => {
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `await import(${JSON.stringify(entry)});
       const { DEFAULT_FILE_EXTRACTORS } = await import(${JSON.stringify(new URL("../src/registry.ts", import.meta.url).pathname)});
       console.log(DEFAULT_FILE_EXTRACTORS.length);`,
    ],
    { stderr: "pipe", stdout: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { code, stderr, stdout: stdout.trim() };
};

test("the archive extractor can load before the registry", async () => {
  const result = await loadsFirst(
    new URL("../src/extractors/archive.ts", import.meta.url).pathname,
  );
  expect(result.stderr).toBe("");
  expect(result.code).toBe(0);
  expect(Number(result.stdout)).toBeGreaterThan(0);
});

test("the package entry loads", async () => {
  const result = await loadsFirst(
    new URL("../src/index.ts", import.meta.url).pathname,
  );
  expect(result.stderr).toBe("");
  expect(result.code).toBe(0);
});

test("the built bundle loads", async () => {
  const dist = new URL("../dist/index.js", import.meta.url).pathname;
  if (!(await Bun.file(dist).exists())) return;
  const result = await loadsFirst(dist);
  expect(result.stderr).toBe("");
  expect(result.code).toBe(0);
});
