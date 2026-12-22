import { join } from "node:path";
const MIB = 1024 * 1024;
export class ToolError extends Error {
  diagnostics?: {
    tool: string;
    exitCode?: number;
    elapsedMs: number;
    timedOut: boolean;
    memoryBytes: number;
    maxOutputBytes: number;
  };
  constructor(readonly code: "output" | "resources" | "password") {
    super("Bounded processing failed");
  }
}
export const boundedTool =
  (options: {
    signal?: AbortSignal;
    maxOutputBytes?: number;
    memoryBytes?: number;
    timeoutMs?: number;
    executableDirectory?: string;
  }) =>
  async (
    tool: string,
    args: string[],
    maxBytes = options.maxOutputBytes ?? 4 * MIB,
  ) => {
    options.signal?.throwIfAborted();
    const started = Date.now();
    let exitCode: number | undefined;
    const executable = options.executableDirectory
      ? join(options.executableDirectory, tool)
      : tool;
    const child = Bun.spawn(
      [
        "/usr/bin/prlimit",
        `--as=${options.memoryBytes ?? 512 * MIB}`,
        "--cpu=30",
        "--fsize=16777216",
        "--nofile=64",
        "--",
        executable,
        ...args,
      ],
      {
        env: { PATH: process.env.PATH, LANG: "C", LC_ALL: "C" },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const controller = new AbortController();
    const signal = AbortSignal.any([
      ...(options.signal ? [options.signal] : []),
      controller.signal,
    ]);
    const kill = () => child.kill("SIGKILL");
    signal.addEventListener("abort", kill, { once: true });
    const timer = setTimeout(
      () => controller.abort(),
      options.timeoutMs ?? 30_000,
    );
    const collect = async (
      stream: ReadableStream<Uint8Array>,
      limit: number,
    ) => {
      const reader = stream.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          total += part.value.byteLength;
          if (total > limit) {
            kill();
            throw new ToolError("output");
          }
          chunks.push(part.value);
        }
        return Buffer.concat(chunks);
      } finally {
        reader.releaseLock();
      }
    };
    try {
      if (signal.aborted) kill();
      const [stdout, stderr, exit] = await Promise.all([
        collect(child.stdout, maxBytes),
        collect(child.stderr, 64 * 1024),
        child.exited,
      ]);
      exitCode = exit;
      options.signal?.throwIfAborted();
      if (controller.signal.aborted) throw new ToolError("resources");
      if (exit !== 0) {
        if (/password|encrypted/i.test(stderr.toString()))
          throw new ToolError("password");
        throw new ToolError("resources");
      }
      return stdout;
    } catch (error) {
      if (error instanceof ToolError)
        error.diagnostics = {
          tool,
          exitCode,
          elapsedMs: Date.now() - started,
          timedOut: controller.signal.aborted,
          memoryBytes: options.memoryBytes ?? 512 * MIB,
          maxOutputBytes: maxBytes,
        };
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      kill();
      await child.exited;
    }
  };
