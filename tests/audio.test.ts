import { test, expect } from "bun:test";
import { prepareAudio, audioChunks } from "../src/audio";
import { createMediaFileExtractor } from "../src";
test("local trust and decoded duration", async () => {
  expect(() => createMediaFileExtractor({} as never)).toThrow();
  const limits = { maxSeconds: 1, maxFileBytes: 100000 };
  const [part] = audioChunks(new Uint8Array(32000));
  expect((await prepareAudio(part!.wav, limits))[0]?.samples).toBe(16000);
  await expect(
    prepareAudio(audioChunks(new Uint8Array(32002))[0]!.wav, limits),
  ).rejects.toThrow();
  await expect(
    prepareAudio(part!.wav, { ...limits, maxFileBytes: 4 }),
  ).rejects.toThrow();
  await expect(
    prepareAudio(new TextEncoder().encode("#EXTM3U\nfile:///invalid"), limits),
  ).rejects.toThrow();
  expect(audioChunks(new Uint8Array(1920002)).map((c) => c.samples)).toEqual([
    960000, 1,
  ]);
});
