import { beforeEach, describe, expect, test } from "bun:test";
import { InMemoryExecutionRepository } from "../src/execution";
import { storedExecution } from "./support";

describe("InMemoryExecutionRepository", () => {
  let repository: InMemoryExecutionRepository;

  beforeEach(async () => {
    repository = new InMemoryExecutionRepository();

    await repository.createExecution(storedExecution());
  });

  test("returns a stored execution, and null for an unknown id", async () => {
    expect(await repository.getExecution("e1")).toEqual(storedExecution());
    expect(await repository.getExecution("missing")).toBeNull();
  });

  test("lists and deletes executions", async () => {
    await repository.createExecution(storedExecution({ execution_id: "e2" }));

    expect((await repository.listExecutions()).map((execution) => execution.execution_id)).toEqual(["e1", "e2"]);

    await repository.deleteExecution("e1");
    await repository.deleteExecution("missing");

    expect((await repository.listExecutions()).map((execution) => execution.execution_id)).toEqual(["e2"]);
  });

  test("a partial update keeps the other fields", async () => {
    await repository.updateExecution("e1", { status: "RUNNING" });

    expect(await repository.getExecution("e1")).toEqual(storedExecution({ status: "RUNNING" }));
  });

  test("updating an unknown execution does not create it", async () => {
    await repository.updateExecution("missing", { status: "RUNNING" });

    expect(await repository.getExecution("missing")).toBeNull();
  });

  test("sequence numbers grow by one and survive status updates", async () => {
    expect(await repository.bumpExecutionSequence("e1")).toBe(1);

    await repository.updateExecution("e1", { status: "RUNNING" });

    expect(await repository.bumpExecutionSequence("e1")).toBe(2);
    expect((await repository.getExecution("e1"))?.sequence_number).toBe(2);
  });

  test("updates only the given test case", async () => {
    await repository.updateTestCaseInExecution("e1", "t2", { status: "RUNNING" });

    expect((await repository.getExecution("e1"))?.test_cases).toEqual([
      { testcase_id: "t1", status: "PENDING" },
      { testcase_id: "t2", status: "RUNNING" },
    ]);
  });

  test("unknown execution or test case rejects", async () => {
    await expect(repository.bumpExecutionSequence("missing")).rejects.toThrow("Execution not found");
    await expect(repository.updateTestCaseInExecution("missing", "t1", {})).rejects.toThrow("Execution not found");
    await expect(repository.updateTestCaseInExecution("e1", "missing", {})).rejects.toThrow("Test case not found");
  });
});
