import type { ExecutionTestCase, StoredExecution } from "../model/stored-execution";
import type { ExecutionRepository } from "./execution-repository";

/** Guarda as execuções na memória do processo; tudo se perde ao reiniciar. */
export class InMemoryExecutionRepository implements ExecutionRepository {
  private readonly executions = new Map<string, StoredExecution>();

  /** Armazena a execução, substituindo outra com o mesmo id. */
  async createExecution(execution: StoredExecution): Promise<void> {
    this.executions.set(execution.execution_id, execution);
  }

  /** Busca a execução pelo id; retorna `null` se não existir. */
  async getExecution(id: string): Promise<StoredExecution | null> {
    return this.executions.get(id) ?? null;
  }

  /** Aplica as alterações à execução; não faz nada se ela não existir. */
  async updateExecution(id: string, updates: Partial<StoredExecution>): Promise<void> {
    const execution = this.executions.get(id);

    if (execution) this.executions.set(id, { ...execution, ...updates });
  }

  /** Remove a execução, se existir. */
  async deleteExecution(id: string): Promise<void> {
    this.executions.delete(id);
  }

  /** Lista todas as execuções armazenadas. */
  async listExecutions(): Promise<StoredExecution[]> {
    return [...this.executions.values()];
  }

  /** Incrementa e retorna o número de sequência; lança erro se a execução não existir. */
  async bumpExecutionSequence(id: string): Promise<number> {
    return ++this.requireExecution(id).sequence_number;
  }

  /** Aplica as alterações a um caso de teste; lança erro se ele ou a execução não existir. */
  async updateTestCaseInExecution(executionId: string, testCaseId: string, updates: Partial<ExecutionTestCase>): Promise<void> {
    const { test_cases } = this.requireExecution(executionId);
    const index = test_cases.findIndex((testCase) => testCase.testcase_id === testCaseId);
    const testCase = test_cases[index];

    if (!testCase) throw new Error("Test case not found");

    test_cases[index] = { ...testCase, ...updates };
  }

  /** Busca a execução pelo id; lança erro se não existir. */
  private requireExecution(id: string): StoredExecution {
    const execution = this.executions.get(id);

    if (!execution) throw new Error("Execution not found");

    return execution;
  }
}
