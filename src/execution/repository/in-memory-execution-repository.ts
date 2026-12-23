import type { ExecutionTestCase, StoredExecution } from "../model/stored-execution";
import type { ExecutionRepository } from "./execution-repository";

export class InMemoryExecutionRepository implements ExecutionRepository {
  private executions: Map<string, StoredExecution> = new Map();

  async createExecution(execution: StoredExecution): Promise<void> {
    this.executions.set(execution.execution_id, execution);
  }

  async getExecution(id: string): Promise<StoredExecution | null> {
    return this.executions.get(id) || null;
  }

  async updateExecution(id: string, updates: Partial<StoredExecution>): Promise<void> {
    const execution = this.executions.get(id);

    if (execution) {
      this.executions.set(id, { ...execution, ...updates });
    }
  }

  async deleteExecution(id: string): Promise<void> {
    this.executions.delete(id);
  }

  async listExecutions(): Promise<StoredExecution[]> {
    return Array.from(this.executions.values());
  }

  async bumpExecutionSequence(id: string): Promise<number> {
    const execution = this.executions.get(id);

    if (execution) {
      execution.sequence_number++;
      this.executions.set(id, execution);

      return execution.sequence_number;
    }

    throw new Error("Execution not found");
  }

  async updateTestCaseInExecution(executionId: string, testCaseId: string, updates: Partial<ExecutionTestCase>): Promise<void> {
    const execution = this.executions.get(executionId);

    if (!execution) {
      throw new Error("Execution not found");
    }

    const testCaseIndex = execution.test_cases.findIndex((tc) => tc.testcase_id === testCaseId);
    const testCase = execution.test_cases[testCaseIndex];

    if (!testCase) {
      throw new Error("Test case not found");
    }

    execution.test_cases[testCaseIndex] = { ...testCase, ...updates };

    this.executions.set(executionId, execution);
  }
}