import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { runTestCase } from "../src/execution/testing/run-test-case";
import type { SandboxResult } from "../src/sandbox";
import { neverAborted, RecordingSandbox, sandboxResult, spyLog } from "./support";

const TEST_CASE = { id: "t1", input: "1 2\n", timeLimitMs: 700, memoryLimitBytes: 4096 };

let warn: ReturnType<typeof spyLog>;

beforeEach(() => {
  warn = spyLog("warn");
});
afterEach(() => mock.restore());

async function run(result: SandboxResult) {
  const sandbox = new RecordingSandbox(() => result);

  return { result: await runTestCase(sandbox, "/work", "e1", TEST_CASE, 512, neverAborted()), run: sandbox.runs[0]! };
}

describe("runTestCase", () => {
  test("runs the audited binary with the input and limits of the test case", async () => {
    const { run: sent } = await run(sandboxResult());

    expect(sent).toMatchObject({
      command: ["./program"],
      workDir: "/work",
      inputs: ["program"],
      outputs: [],
      stdin: "1 2\n",
      audit: true,
      limits: { timeLimitMs: 700, memoryLimitBytes: 4096, maxOutputBytes: 512, maxFileBytes: 512, maxProcesses: 1 },
    });
  });

  test("maps the sandbox result", async () => {
    const { result } = await run(sandboxResult({ exitCode: 3, stdout: "out", stderr: "err", timeMs: 12, memoryBytes: 34 }));

    expect(result).toEqual({
      exit_code: 3,
      stdout: new TextEncoder().encode("out"),
      stderr: new TextEncoder().encode("err"),
      execution_time_ms: 12,
      memory_usage_bytes: 34,
      termination_reason: "NORMAL",
      signal_number: undefined,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  test.each([
    ["time_limit", "TIME_LIMIT_EXCEEDED"],
    ["memory_limit", "MEMORY_LIMIT_EXCEEDED"],
    ["output_limit", "OUTPUT_LIMIT_EXCEEDED"],
  ] as const)("%s becomes %s and is logged", async (termination, reason) => {
    expect((await run(sandboxResult({ termination }))).result.termination_reason).toBe(reason);
    expect(warn.mock.calls).toEqual([["limit_exceeded", { execution_id: "e1", testcase_id: "t1", limit: termination }]]);
  });

  test("a signal is reported with its number and is not logged as a limit", async () => {
    const { result } = await run(sandboxResult({ termination: "signaled", exitCode: undefined, signal: 11 }));

    expect(result).toMatchObject({ termination_reason: "SIGNAL_TERMINATED", signal_number: 11 });
    expect(result.exit_code).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  test("logs each blocked attempt, without changing the result", async () => {
    const network = { kind: "network", syscall: "connect", target: "203.0.113.10:443", reason: "no network", count: 2 } as const;
    const fork = { kind: "process", syscall: "clone", target: "", reason: "process limit", count: 1 } as const;
    const { result } = await run(sandboxResult({ blocked: [network, fork] }));
    const ids = { execution_id: "e1", testcase_id: "t1" };

    expect(result.termination_reason).toBe("NORMAL");
    expect(warn.mock.calls).toEqual([
      ["blocked_attempt", { ...ids, ...network }],
      ["blocked_attempt", { ...ids, ...fork, target: "-" }],
    ]);
  });
});
