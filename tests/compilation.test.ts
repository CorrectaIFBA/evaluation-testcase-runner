import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { SandboxedExecutionEngine } from "../src/execution/engine/sandboxed-engine";
import { LocalSandbox } from "../src/sandbox/local/local-sandbox";
import { InMemoryExecutionRepository } from "../src/execution/repository/in-memory-execution-repository";
import type { ValidatedRequest } from "../src/execution/model/request";
import type { ExecutionEvent } from "../src/proto";

const hasGcc = Bun.which("gcc") !== null;

let nextId = 0;

function request(sourceCode: string, overrides: Partial<ValidatedRequest> = {}): ValidatedRequest {
  return {
    executionId: `compile-${nextId++}`,
    language: "C",
    sourceCode,
    harness: null,
    testCases: [{ id: "t1", input: "", timeLimitMs: 1000, memoryLimitBytes: 64 * 1024 * 1024 }],
    compilation: { timeLimitMs: 10_000, memoryLimitBytes: 1024 * 1024 * 1024 },
    maxOutputBytes: 64 * 1024,
    maxParallelTestCases: 1,
    ...overrides,
  };
}

async function run(req: ValidatedRequest, signal = new AbortController().signal) {
  const repository = new InMemoryExecutionRepository();
  const engine = new SandboxedExecutionEngine(new LocalSandbox(4), repository);
  const events: ExecutionEvent[] = [];

  await engine.execute(req, async (event) => (events.push(event), true), signal);

  return { events, stored: await repository.getExecution(req.executionId) };
}

const payloads = (events: ExecutionEvent[]) =>
  events.map((event) => Object.keys(event).find((key) => !["execution_id", "sequence_number", "occurred_at"].includes(key)));

const compilation = (events: ExecutionEvent[]) => events.find((event) => event.compilation_completed)?.compilation_completed;

describe.skipIf(!hasGcc)("C compilation", () => {
  test("valid source compiles and events are sequenced", async () => {
    const { events, stored } = await run(request("int main(void) { return 0; }"));

    expect(payloads(events)).toEqual([
      "execution_started",
      "compilation_started",
      "compilation_completed",
      "test_case_started",
      "test_case_completed",
      "execution_completed",
    ]);
    expect(events.map((event) => event.sequence_number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(compilation(events)?.success).toBe(true);
    expect(stored?.status).toBe("COMPLETED");
  });

  test("compile error reports diagnostics without the work directory path", async () => {
    const { events, stored } = await run(request("int main(void) { return x; }"));
    const result = compilation(events);

    expect(result?.success).toBe(false);
    expect(result?.compiler_output).toContain("source.c");
    expect(result?.compiler_output).not.toContain(tmpdir());
    expect(payloads(events).at(-1)).toBe("execution_completed");
    expect(stored?.status).toBe("COMPLETED");
    expect(stored?.test_cases.map((testCase) => testCase.status)).toEqual(["SKIPPED"]);
  });

  test("harness is linked with the source and drives it", async () => {
    const source = `int add(int a, int b) { return a + b; }`;
    const harness = `#include <stdio.h>\nint add(int a, int b);\nint main(void) { int a, b; scanf("%d %d", &a, &b); printf("%d", add(a, b)); return 0; }`;
    const { events } = await run(
      request(source, {
        harness,
        testCases: [{ id: "t1", input: "2 3", timeLimitMs: 1000, memoryLimitBytes: 64 * 1024 * 1024 }],
      }),
    );
    const result = events.find((event) => event.test_case_completed)?.test_case_completed?.result;

    expect(compilation(events)?.success).toBe(true);
    expect(Buffer.from(result?.stdout ?? []).toString()).toBe("5");
  });

  test.each([
    ["#include", `#include "harness.c"\nint unused;`],
    [".incbin", `__asm__(".section .rodata\\nh: .incbin \\"harness.c\\"\\n.text\\n");\nint add(int a, int b) { return a + b; }`],
  ])("source cannot read the harness with %s", async (_, source) => {
    const { events } = await run(request(source, { harness: "int main(void) { return 0; } /* SECRET */" }));

    expect(compilation(events)?.success).toBe(false);
    expect(compilation(events)?.compiler_output).toContain("harness.c");
    expect(compilation(events)?.compiler_output).not.toContain("SECRET");
  });

  test("source that also defines main conflicts with the harness", async () => {
    const { events } = await run(request("int main(void) { return 0; }", { harness: "int main(void) { return 1; }" }));

    expect(compilation(events)?.success).toBe(false);
    expect(compilation(events)?.compiler_output).toContain("main");
  });

  test("compiler output is capped at max_output_bytes", async () => {
    const source = Array.from({ length: 200 }, (_, i) => `int f${i}(void) { return y${i}; }`).join("\n");
    const { events } = await run(request(source, { maxOutputBytes: 100 }));
    const output = compilation(events)?.compiler_output ?? "";

    expect(output.endsWith("[output truncated]")).toBe(true);
    expect(Buffer.byteLength(output)).toBeLessThanOrEqual(100 + "\n[output truncated]".length);
  });

  test("compilation time limit kills the compiler", async () => {
    // Exponential macro expansion keeps gcc busy far longer than the limit.
    const source = `#define A(x) x x x x x x x x x x\n#define B(x) A(A(A(A(A(A(x))))))\nint main(void) { B(B(;)) return 0; }`;
    const started = performance.now();
    const { events } = await run(request(source, { compilation: { timeLimitMs: 200, memoryLimitBytes: 1024 * 1024 * 1024 } }));

    expect(performance.now() - started).toBeLessThan(5000);
    expect(compilation(events)).toMatchObject({ success: false });
    expect(compilation(events)?.compiler_output).toContain("compilation time limit exceeded");
  });

  test("compilation memory limit makes the compiler fail", async () => {
    const { events } = await run(
      request("int main(void) { return 0; }", { compilation: { timeLimitMs: 10_000, memoryLimitBytes: 1024 * 1024 } }),
    );

    expect(compilation(events)?.success).toBe(false);
  });

  test("cancellation stops compilation and sends no compilation result", async () => {
    const controller = new AbortController();
    const source = `#define A(x) x x x x x x x x x x\n#define B(x) A(A(A(A(A(A(x))))))\nint main(void) { B(B(;)) return 0; }`;

    setTimeout(() => controller.abort(), 100);

    const { events, stored } = await run(request(source), controller.signal);

    expect(compilation(events)).toBeUndefined();
    expect(stored?.status).toBe("CANCELLED");
  });

  test("work directory is removed afterwards", async () => {
    const before = (await readdir(tmpdir())).filter((name) => name.startsWith("runner-")).length;

    await run(request("int main(void) { return 0; }"));

    const after = (await readdir(tmpdir())).filter((name) => name.startsWith("runner-")).length;

    expect(after).toBe(before);
  });
});
