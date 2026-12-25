import type { ExecutionTestCase, StoredExecution } from "../model/stored-execution";

/** Armazenamento do estado das execuções. */
export interface ExecutionRepository {
  /** Armazena uma nova execução. */
  createExecution(execution: StoredExecution): Promise<void>;
  /** Busca a execução pelo id; retorna `null` se não existir. */
  getExecution(id: string): Promise<StoredExecution | null>;
  /** Aplica alterações parciais à execução. */
  updateExecution(id: string, updates: Partial<StoredExecution>): Promise<void>;
  /** Remove a execução. */
  deleteExecution(id: string): Promise<void>;

  /** Lista todas as execuções. */
  listExecutions(): Promise<StoredExecution[]>;

  /** Incrementa e retorna o número de sequência dos eventos da execução. */
  bumpExecutionSequence(id: string): Promise<number>;

  /** Aplica alterações parciais a um caso de teste da execução. */
  updateTestCaseInExecution(executionId: string, testCaseId: string, updates: Partial<ExecutionTestCase>): Promise<void>;
}
