import { describe, expect, test } from "bun:test";
import { LocalSandbox } from "../src/sandbox/local/local-sandbox";
import { readCapped } from "../src/sandbox/local/read-capped";
import { sandboxRun, withTempDir } from "./support";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("readCapped", () => {
  const read = async (chunks: string[], maxBytes: number) => {
    let overflows = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    });
    const { bytes, truncated } = await readCapped(stream, maxBytes, () => overflows++);

    return { text: text(bytes), truncated, overflows };
  };

  test("an empty stream gives an empty output", async () => {
    expect(await read([], 4)).toEqual({ text: "", truncated: false, overflows: 0 });
  });

  test("output of exactly the limit is not truncated", async () => {
    expect(await read(["ab", "cd"], 4)).toEqual({ text: "abcd", truncated: false, overflows: 0 });
  });

  test("cuts at the limit and reports the overflow once", async () => {
    expect(await read(["abc", "def", "ghi"], 4)).toEqual({ text: "abcd", truncated: true, overflows: 1 });
    expect(await read(["abcd", "e", "f"], 4)).toEqual({ text: "abcd", truncated: true, overflows: 1 });
  });
});

describe("LocalSandbox", () => {
  const sh = (script: string, overrides: Parameters<typeof sandboxRun>[0] = {}) =>
    withTempDir((workDir) => new LocalSandbox(1).run(sandboxRun({ command: ["sh", "-c", script], workDir, ...overrides })));

  test("captures stdin, stdout, stderr and exit code", async () => {
    const result = await sh("cat; echo err >&2; exit 3", { stdin: "input" });

    expect(result).toMatchObject({ termination: "normal", exitCode: 3 });
    expect(result.signal).toBeUndefined();
    expect(text(result.stdout)).toBe("input");
    expect(text(result.stderr)).toBe("err\n");
  });

  test("does not leak the environment of the runner", async () => {
    process.env.RUNNER_UNIT_SECRET = "secret";

    try {
      expect(text((await sh("echo \"[$RUNNER_UNIT_SECRET]\"")).stdout)).toBe("[]\n");
    } finally {
      delete process.env.RUNNER_UNIT_SECRET;
    }
  });

  test("classifies signal, output, file size and time terminations", async () => {
    const { limits } = sandboxRun();

    expect(await sh("kill -SEGV $$")).toMatchObject({ termination: "signaled", signal: 11, exitCode: undefined });
    expect(await sh("while :; do echo spam; done")).toMatchObject({ termination: "output_limit" });
    expect(await sh("exec head -c 4096 /dev/zero > file", { limits: { ...limits, maxFileBytes: 512 } })).toMatchObject({ termination: "output_limit" });
    expect(await sh("sleep 5", { limits: { ...limits, timeLimitMs: 50 } })).toMatchObject({ termination: "time_limit" });
  });

  test("an abort kills the command and rejects with the reason", async () => {
    const client = new AbortController();
    const running = sh("sleep 5", { signal: client.signal });
    const start = performance.now();

    setTimeout(() => client.abort(new Error("cancelled")), 30);

    await expect(running).rejects.toThrow("cancelled");
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
