import { beforeEach, describe, expect, test } from "bun:test";
import { InMemoryExecutionRepository } from "../src/execution";
import { ExecutionRecord } from "../src/execution/engine/execution-record";
import { toProtoResult, toStatusResponse } from "../src/execution/engine/to-proto";
import { neverAborted, storedExecution, validatedRequest } from "./support";

describe("ExecutionRecord", () => {
  let repository: InMemoryExecutionRepository;
  let record: ExecutionRecord;

  beforeEach(async () => {
    repository = new InMemoryExecutionRepository();
    record = new ExecutionRecord(repository, "e1");

    await record.create(validatedRequest());
  });

  const stored = async () => (await repository.getExecution("e1"))!;

  test("starts ACCEPTED with every test case PENDING", async () => {
    expect(await stored()).toMatchObject({
      execution_id: "e1",
      status: "ACCEPTED",
      sequence_number: 0,
      test_cases: [{ testcase_id: "t1", status: "PENDING" }, { testcase_id: "t2", status: "PENDING" }],
    });
  });

  test("setStatus stores the status and error message", async () => {
    await record.setStatus("FAILED", "internal error");

    expect(await stored()).toMatchObject({ status: "FAILED", error_message: "internal error" });
  });

  test("advance changes the status, unless the signal is aborted", async () => {
    await record.advance("COMPILING", neverAborted());

    await expect(record.advance("RUNNING", AbortSignal.abort(new Error("cancelled")))).rejects.toThrow("cancelled");
    expect((await stored()).status).toBe("COMPILING");
  });

  test("markUnfinished changes pending and running test cases, never completed ones", async () => {
    await repository.createExecution(
      storedExecution({
        test_cases: [
          { testcase_id: "done", status: "COMPLETED" },
          { testcase_id: "running", status: "RUNNING" },
          { testcase_id: "pending", status: "PENDING" },
        ],
      }),
    );

    await record.markUnfinished("CANCELLED");

    expect((await stored()).test_cases.map((testCase) => testCase.status)).toEqual(["COMPLETED", "CANCELLED", "CANCELLED"]);
  });

  test("markUnfinished on an unknown execution does nothing", async () => {
    expect(await new ExecutionRecord(repository, "missing").markUnfinished("SKIPPED")).toBeUndefined();
  });
});

describe("proto conversion", () => {
  const result = { exit_code: 0, stdout: new Uint8Array([1]), stderr: new Uint8Array(), execution_time_ms: 5, memory_usage_bytes: 9 };

  test("toProtoResult prefixes the termination reason and keeps it absent when absent", () => {
    expect(toProtoResult({ ...result, termination_reason: "TIME_LIMIT_EXCEEDED" })).toEqual({
      ...result,
      termination_reason: "TEST_CASE_TERMINATION_REASON_TIME_LIMIT_EXCEEDED",
    });
    expect(toProtoResult(result).termination_reason).toBeUndefined();
  });

  test("toStatusResponse maps the execution, with results only where they exist", () => {
    const execution = storedExecution({
      status: "FAILED",
      sequence_number: 4,
      error_message: "internal error",
      test_cases: [{ testcase_id: "t1", status: "COMPLETED", result }, { testcase_id: "t2", status: "PENDING" }],
    });

    expect(toStatusResponse(execution, false)).toEqual({
      execution_id: "e1",
      sequence_number: 4,
      status: "EXECUTION_STATUS_FAILED",
      error_message: "internal error",
      test_cases: [
        { testcase_id: "t1", status: "COMPLETED", result: toProtoResult(result) },
        { testcase_id: "t2", status: "PENDING", result: undefined },
      ],
    });
  });

  test("a pending cancellation replaces the stored status", () => {
    expect(toStatusResponse(storedExecution({ status: "RUNNING" }), true).status).toBe("EXECUTION_STATUS_CANCELLING");
  });
});
