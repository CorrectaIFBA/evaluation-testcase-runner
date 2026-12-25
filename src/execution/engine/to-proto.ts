import type { StoredExecution, TestCaseExecutionResult } from "../model/stored-execution";
import type { ExecutionStatusResponse } from "../../proto";

/** Converte o resultado de um caso de teste para o formato do proto. */
export function toProtoResult(result: TestCaseExecutionResult) {
  return {
    ...result,
    termination_reason: result.termination_reason && (`TEST_CASE_TERMINATION_REASON_${result.termination_reason}` as const),
  };
}

/** Monta a resposta de status; `cancelling` indica um cancelamento pedido e ainda não concluído. */
export function toStatusResponse(execution: StoredExecution, cancelling: boolean): ExecutionStatusResponse {
  return {
    execution_id: execution.execution_id,
    sequence_number: execution.sequence_number,
    status: `EXECUTION_STATUS_${cancelling ? "CANCELLING" : execution.status}`,
    error_message: execution.error_message,
    test_cases: execution.test_cases.map((testCase) => ({
      testcase_id: testCase.testcase_id,
      status: testCase.status,
      result: testCase.result && toProtoResult(testCase.result),
    })),
  };
}
