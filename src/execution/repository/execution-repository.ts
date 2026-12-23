import type { ExecutionTestCase, StoredExecution } from "../model/stored-execution";

export interface ExecutionRepository {
  createExecution(execution: StoredExecution): Promise<void>;
  getExecution(id: string): Promise<StoredExecution | null>;
  updateExecution(id: string, updates: Partial<StoredExecution>): Promise<void>;
  deleteExecution(id: string): Promise<void>;

  listExecutions(): Promise<StoredExecution[]>;

  bumpExecutionSequence(id: string): Promise<number>;

  updateTestCaseInExecution(executionId: string, testCaseId: string, updates: Partial<ExecutionTestCase>): Promise<void>;
}
