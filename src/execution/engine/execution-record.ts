import type { ExecutionStatus, ExecutionTestCase } from "../model/stored-execution";
import type { ExecutionRepository } from "../repository/execution-repository";
import type { ValidatedRequest } from "../model/request";

export const TERMINAL: ReadonlySet<ExecutionStatus> = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export class ExecutionRecord {
  constructor(
    private readonly repository: ExecutionRepository,
    readonly id: string,
  ) { }

  async create(request: ValidatedRequest): Promise<void> {
    const now = new Date();

    await this.repository.createExecution({
      execution_id: this.id,
      sequence_number: 0,
      status: "ACCEPTED",
      test_cases: request.testCases.map((testCase) => ({ testcase_id: testCase.id, status: "PENDING" })),
      created_at: now,
      updated_at: now,
    });
  }

  async setStatus(status: ExecutionStatus, errorMessage?: string): Promise<void> {
    await this.repository.updateExecution(this.id, { status, error_message: errorMessage, updated_at: new Date() });
  }

  async advance(status: ExecutionStatus, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();

    await this.setStatus(status);
  }

  async updateTestCase(testCaseId: string, updates: Partial<ExecutionTestCase>): Promise<void> {
    await this.repository.updateTestCaseInExecution(this.id, testCaseId, updates);
  }

  async markUnfinished(status: "SKIPPED" | "CANCELLED"): Promise<void> {
    const execution = await this.repository.getExecution(this.id);

    for (const testCase of execution?.test_cases ?? []) {
      if (testCase.status === "PENDING" || testCase.status === "RUNNING") {
        await this.updateTestCase(testCase.testcase_id, { status });
      }
    }
  }
}
