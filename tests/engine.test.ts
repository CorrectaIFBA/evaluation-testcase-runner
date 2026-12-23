import { describe, expect, test } from "bun:test";
import { EngineError } from "../src/execution/engine/engine";
import { SandboxedExecutionEngine } from "../src/execution/engine/sandboxed-engine";
import { InMemoryExecutionRepository } from "../src/execution/repository/in-memory-execution-repository";
import type { ValidatedRequest } from "../src/execution/model/request";
import type { Sandbox, SandboxResult, SandboxRun } from "../src/sandbox/sandbox";
import type { ExecutionEvent } from "../src/proto";

const OK: SandboxResult = {
  termination: "normal",
  exitCode: 0,
  stdout: new Uint8Array(),
  stderr: new Uint8Array(),
  timeMs: 1,
  memoryBytes: 1024,
};

// Compilation always succeeds. Test case runs succeed, or wait for abort when `hang` is set.
// No compiler or real process is involved.
class StubSandbox implements Sandbox {
  constructor(private readonly hang = false) {}

  async run({ command, signal }: SandboxRun): Promise<SandboxResult> {
    const compiling = command[0]?.endsWith("gcc") === true;

    if (compiling || !this.hang) return OK;

    return new Promise((_, reject) => {
      if (signal.aborted) return reject(signal.reason);

      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  }
}

let nextId = 0;

const request = (overrides: Partial<ValidatedRequest> = {}): ValidatedRequest => ({
  executionId: `engine-${nextId++}`,
  language: "C",
  sourceCode: "int main(void) { return 0; }",
  harness: null,
  testCases: [
    { id: "t1", input: "", timeLimitMs: 1000, memoryLimitBytes: 1 << 26 },
    { id: "t2", input: "", timeLimitMs: 1000, memoryLimitBytes: 1 << 26 },
  ],
  compilation: { timeLimitMs: 1000, memoryLimitBytes: 1 << 28 },
  maxOutputBytes: 1024,
  maxParallelTestCases: 1,
  ...overrides,
});

function setup(hang = false) {
  const engine = new SandboxedExecutionEngine(new StubSandbox(hang), new InMemoryExecutionRepository());
  const events: ExecutionEvent[] = [];

  let notifyStarted!: () => void;

  const testCaseStarted = new Promise<void>((resolve) => (notifyStarted = resolve));

  const sink = async (event: ExecutionEvent) => {
    events.push(event);

    if (event.test_case_started) notifyStarted();

    return true;
  };

  return { engine, events, sink, testCaseStarted };
}

const ENVELOPE = new Set(["execution_id", "sequence_number", "occurred_at"]);

const payloads = (events: ExecutionEvent[]) => events.map((event) => Object.keys(event).find((key) => !ENVELOPE.has(key)));

describe("SandboxedExecutionEngine: GetExecutionStatus", () => {
  test("unknown id throws NOT_FOUND", async () => {
    const { engine } = setup();
    const error = await engine.getStatus("missing").catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe("NOT_FOUND");
  });

  test("completed execution reports status, sequence number and test case results", async () => {
    const { engine, events, sink } = setup();
    const req = request();

    await engine.execute(req, sink, new AbortController().signal);

    const status = await engine.getStatus(req.executionId);

    expect(status.status).toBe("EXECUTION_STATUS_COMPLETED");
    expect(Number(status.sequence_number)).toBe(events.length);
    expect(status.test_cases?.map((testCase) => testCase.status)).toEqual(["COMPLETED", "COMPLETED"]);
    expect(status.test_cases?.[0]?.result).toMatchObject({ exit_code: 0, termination_reason: "TEST_CASE_TERMINATION_REASON_NORMAL" });
  });

  test("running execution reports RUNNING with the in-flight test case", async () => {
    const { engine, sink, testCaseStarted } = setup(true);
    const req = request();
    const client = new AbortController();
    const running = engine.execute(req, sink, client.signal);

    await testCaseStarted;

    const status = await engine.getStatus(req.executionId);

    expect(status.status).toBe("EXECUTION_STATUS_RUNNING");
    expect(status.test_cases?.map((testCase) => testCase.status)).toEqual(["RUNNING", "PENDING"]);

    client.abort();

    await running;
  });
});

describe("SandboxedExecutionEngine: Cancel", () => {
  test("unknown id answers NOT_FOUND", async () => {
    const { engine } = setup();

    expect((await engine.cancel("missing")).status).toBe("CANCELLATION_STATUS_NOT_FOUND");
  });

  test("cancels a running execution and tells the still-connected client", async () => {
    const { engine, events, sink, testCaseStarted } = setup(true);
    const req = request();
    const running = engine.execute(req, sink, new AbortController().signal);

    await testCaseStarted;

    const [first, second] = await Promise.all([engine.cancel(req.executionId), engine.cancel(req.executionId)]);

    expect(first.status).toBe("CANCELLATION_STATUS_CANCEL_REQUESTED");
    expect(second.status).toBe("CANCELLATION_STATUS_ALREADY_CANCELLING");

    await running;

    const status = await engine.getStatus(req.executionId);

    expect(payloads(events).at(-1)).toBe("execution_cancelled");
    expect(status.status).toBe("EXECUTION_STATUS_CANCELLED");
    expect(status.test_cases?.map((testCase) => testCase.status)).toEqual(["CANCELLED", "CANCELLED"]);
    expect((await engine.cancel(req.executionId)).status).toBe("CANCELLATION_STATUS_ALREADY_COMPLETED");
  });

  test("finished execution answers ALREADY_COMPLETED and is not changed", async () => {
    const { engine, sink } = setup();
    const req = request();

    await engine.execute(req, sink, new AbortController().signal);

    expect((await engine.cancel(req.executionId)).status).toBe("CANCELLATION_STATUS_ALREADY_COMPLETED");
    expect((await engine.getStatus(req.executionId)).status).toBe("EXECUTION_STATUS_COMPLETED");
  });

  test("client disconnect cancels without sending execution_cancelled", async () => {
    const { engine, events, sink, testCaseStarted } = setup(true);
    const req = request();
    const client = new AbortController();
    const running = engine.execute(req, sink, client.signal);

    await testCaseStarted;

    client.abort();

    await running;

    expect(payloads(events)).not.toContain("execution_cancelled");
    expect((await engine.getStatus(req.executionId)).status).toBe("EXECUTION_STATUS_CANCELLED");
  });
});

describe("SandboxedExecutionEngine: duplicate execution ids", () => {
  test("concurrent Execute with the same id: second is ALREADY_EXISTS", async () => {
    const { engine, sink, testCaseStarted } = setup(true);
    const req = request();
    const client = new AbortController();
    const running = engine.execute(req, sink, client.signal);
    const duplicate = await engine.execute(req, sink, client.signal).catch((thrown: unknown) => thrown);

    expect((duplicate as EngineError).code).toBe("ALREADY_EXISTS");

    await testCaseStarted;

    client.abort();

    await running;
  });

  test("Execute after completion is ALREADY_EXISTS and keeps the stored result", async () => {
    const { engine, events, sink } = setup();
    const req = request();

    await engine.execute(req, sink, new AbortController().signal);

    const count = events.length;
    const duplicate = await engine.execute(req, sink, new AbortController().signal).catch((thrown: unknown) => thrown);

    expect((duplicate as EngineError).code).toBe("ALREADY_EXISTS");
    expect(events).toHaveLength(count);
    expect((await engine.getStatus(req.executionId)).status).toBe("EXECUTION_STATUS_COMPLETED");
    expect((await engine.cancel(req.executionId)).status).toBe("CANCELLATION_STATUS_ALREADY_COMPLETED");
  });
});

describe("SandboxedExecutionEngine: capacity", () => {
  test("refuses one execution over maxExecutions with RESOURCE_EXHAUSTED, and takes it again once one ends", async () => {
    const engine = new SandboxedExecutionEngine(new StubSandbox(true), new InMemoryExecutionRepository(), 1);
    let notifyStarted!: () => void;
    const started = new Promise<void>((resolve) => (notifyStarted = resolve));
    const sink = async (event: ExecutionEvent) => {
      if (event.test_case_started) notifyStarted();

      return true;
    };
    const client = new AbortController();
    const running = engine.execute(request(), sink, client.signal);

    await started;

    const refused = request();
    const error = await engine.execute(refused, sink, new AbortController().signal).catch((thrown: unknown) => thrown);

    expect((error as EngineError).code).toBe("RESOURCE_EXHAUSTED");
    // Nothing was recorded for the refused execution, so the same id can run later.
    expect(((await engine.getStatus(refused.executionId).catch((thrown: unknown) => thrown)) as EngineError).code).toBe("NOT_FOUND");

    client.abort();
    await running;

    const free = new SandboxedExecutionEngine(new StubSandbox(), new InMemoryExecutionRepository(), 1);

    await free.execute(refused, async () => true, new AbortController().signal);
    expect((await free.getStatus(refused.executionId)).status).toBe("EXECUTION_STATUS_COMPLETED");
  });
});
