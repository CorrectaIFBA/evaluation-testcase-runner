import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { existsSync } from "node:fs";
import { InMemoryExecutionRepository, type EventSink } from "../src/execution";
import { superviseExecution } from "../src/execution/engine/supervise-execution";
import type { ExecutionEvent } from "../src/proto";
import { neverAborted, RecordingSandbox, sandboxResult, spyLog, validatedRequest } from "./support";

const isCompilation = (command: string[]) => command[0] === "/usr/bin/gcc";

async function supervise(sandbox: RecordingSandbox, accept: EventSink = async () => true) {
  const repository = new InMemoryExecutionRepository();
  const events: ExecutionEvent[] = [];
  const outcome = await superviseExecution({
    request: validatedRequest(),
    sandbox,
    repository,
    sink: (event) => (events.push(event), accept(event)),
    clientSignal: neverAborted(),
    cancelSignal: neverAborted(),
  }).then(
    () => undefined,
    (error: unknown) => error,
  );

  return { outcome, events, stored: (await repository.getExecution("e1"))! };
}

beforeEach(() => void spyLog("info"));
afterEach(() => mock.restore());

describe("superviseExecution", () => {
  test("a sandbox failure marks the execution FAILED, hides the cause and rethrows it", async () => {
    const failure = new Error("isolate internal error: /secret");
    const sandbox = new RecordingSandbox(({ command }) => {
      if (isCompilation(command)) return sandboxResult();

      throw failure;
    });
    const { outcome, events, stored } = await supervise(sandbox);

    expect(outcome).toBe(failure);
    expect(stored).toMatchObject({ status: "FAILED", error_message: "internal error" });
    expect(events.some((event) => event.execution_completed || event.execution_cancelled)).toBe(false);
    expect(existsSync(sandbox.runs[0]!.workDir)).toBe(false);
  });

  test("a client that stops receiving cancels the execution without an error", async () => {
    const sandbox = new RecordingSandbox();
    const { outcome, stored } = await supervise(sandbox, async (event) => !event.test_case_started);

    expect(outcome).toBeUndefined();
    expect(stored.status).toBe("CANCELLED");
    expect(stored.test_cases.map((testCase) => testCase.status)).toEqual(["CANCELLED", "CANCELLED"]);
    expect(sandbox.runs).toHaveLength(1);
  });

  test("a compilation error completes the execution and skips the test cases", async () => {
    const sandbox = new RecordingSandbox(() => sandboxResult({ exitCode: 1, stderr: "error: x" }));
    const { events, stored } = await supervise(sandbox);

    expect(sandbox.runs).toHaveLength(1);
    expect(events.find((event) => event.compilation_completed)?.compilation_completed).toEqual({ success: false, compiler_output: "error: x" });
    expect(events.at(-1)?.execution_completed).toBeDefined();
    expect(stored.status).toBe("COMPLETED");
    expect(stored.test_cases.map((testCase) => testCase.status)).toEqual(["SKIPPED", "SKIPPED"]);
  });
});
