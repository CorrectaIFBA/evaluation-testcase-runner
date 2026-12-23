import { describe, expect, test } from "bun:test";
import { SandboxedExecutionEngine } from "../src/execution/engine/sandboxed-engine";
import { InMemoryExecutionRepository } from "../src/execution/repository/in-memory-execution-repository";
import type { ValidatedRequest, ValidatedTestCase } from "../src/execution/model/request";
import { LocalSandbox } from "../src/sandbox/local/local-sandbox";
import type { ExecutionEvent } from "../src/proto";

const hasGcc = Bun.which("gcc") !== null;
const MIB = 1024 * 1024;

let nextId = 0;

const testCase = (id: string, input = "", overrides: Partial<ValidatedTestCase> = {}): ValidatedTestCase => ({
  id,
  input,
  timeLimitMs: 2000,
  memoryLimitBytes: 256 * MIB,
  ...overrides,
});

function request(sourceCode: string, testCases: ValidatedTestCase[], overrides: Partial<ValidatedRequest> = {}) {
  return {
    executionId: `tests-${nextId++}`,
    language: "C",
    sourceCode,
    harness: null,
    testCases,
    compilation: { timeLimitMs: 10_000, memoryLimitBytes: 1024 * MIB },
    maxOutputBytes: 64 * 1024,
    maxParallelTestCases: 2,
    ...overrides,
  } satisfies ValidatedRequest;
}

async function run(req: ValidatedRequest, signal = new AbortController().signal) {
  const repository = new InMemoryExecutionRepository();
  const engine = new SandboxedExecutionEngine(new LocalSandbox(4), repository);
  const events: ExecutionEvent[] = [];

  await engine.execute(req, async (event) => (events.push(event), true), signal);

  const results = new Map(
    events.flatMap((event) => (event.test_case_completed ? [[event.test_case_completed.testcase_id, event.test_case_completed.result]] : [])),
  );

  return { events, results, stored: await repository.getExecution(req.executionId) };
}

const ECHO_SUM = `#include <stdio.h>
int main(void) { int a, b; scanf("%d %d", &a, &b); printf("%d\\n", a + b); fprintf(stderr, "err"); return 3; }`;

describe.skipIf(!hasGcc)("test case execution (local sandbox)", () => {
  test("runs each test case with its input and reports stdout, stderr and exit code", async () => {
    const { results, stored } = await run(request(ECHO_SUM, [testCase("a", "1 2"), testCase("b", "40 2")]));

    expect(Buffer.from(results.get("a")?.stdout as Uint8Array).toString()).toBe("3\n");
    expect(Buffer.from(results.get("b")?.stdout as Uint8Array).toString()).toBe("42\n");
    expect(Buffer.from(results.get("a")?.stderr as Uint8Array).toString()).toBe("err");
    expect(results.get("a")).toMatchObject({ exit_code: 3, termination_reason: "TEST_CASE_TERMINATION_REASON_NORMAL" });
    expect(stored?.status).toBe("COMPLETED");
    expect(stored?.test_cases.map((t) => t.status)).toEqual(["COMPLETED", "COMPLETED"]);
  });

  test("sequence numbers are strictly increasing with parallel test cases", async () => {
    const cases = Array.from({ length: 6 }, (_, i) => testCase(`t${i}`, "1 1"));
    const { events } = await run(request(ECHO_SUM, cases, { maxParallelTestCases: 3 }));

    expect(events.map((event) => Number(event.sequence_number))).toEqual(events.map((_, i) => i + 1));
    expect(events.filter((event) => event.test_case_completed)).toHaveLength(6);
  });

  test("parallelism bounds the number of test cases in flight", async () => {
    const cases = Array.from({ length: 4 }, (_, i) => testCase(`t${i}`));
    const started = performance.now();

    await run(request("#include <unistd.h>\nint main(void) { usleep(300000); return 0; }", cases, { maxParallelTestCases: 2 }));

    expect(performance.now() - started).toBeGreaterThanOrEqual(600);
  });

  test("time limit, signal and output limit are classified", async () => {
    const source = `#include <stdio.h>
#include <signal.h>
int main(void) {
  int mode; scanf("%d", &mode);
  if (mode == 0) for (;;) {}
  if (mode == 1) raise(SIGSEGV);
  for (;;) putchar('x');
}`;
    const { results } = await run(
      request(source, [testCase("loop", "0", { timeLimitMs: 300 }), testCase("crash", "1"), testCase("spam", "2")], {
        maxOutputBytes: 1024,
      }),
    );

    expect(results.get("loop")?.termination_reason).toBe("TEST_CASE_TERMINATION_REASON_TIME_LIMIT_EXCEEDED");
    expect(results.get("crash")).toMatchObject({ termination_reason: "TEST_CASE_TERMINATION_REASON_SIGNAL_TERMINATED", signal_number: 11 });
    expect(results.get("spam")?.termination_reason).toBe("TEST_CASE_TERMINATION_REASON_OUTPUT_LIMIT_EXCEEDED");
    expect((results.get("spam")?.stdout as Uint8Array).byteLength).toBeLessThanOrEqual(1024);
  });

  test("cancellation marks unfinished test cases CANCELLED", async () => {
    const controller = new AbortController();
    const cases = Array.from({ length: 4 }, (_, i) => testCase(`t${i}`, "", { timeLimitMs: 10_000 }));

    setTimeout(() => controller.abort(), 500);

    const { stored } = await run(request("int main(void) { for (;;) {} }", cases, { maxParallelTestCases: 1 }), controller.signal);

    expect(stored?.status).toBe("CANCELLED");
    expect(stored?.test_cases.every((t) => t.status === "CANCELLED")).toBe(true);
  });
});
