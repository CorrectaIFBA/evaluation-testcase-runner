import type { TestCaseExecutionResult, TestCaseTerminationReason } from "../model/stored-execution";
import { BINARY_FILE } from "../compilation/c-compiler";
import type { ValidatedTestCase } from "../model/request";
import type { Sandbox, Termination } from "../../sandbox";

const REASONS: Record<Termination, TestCaseTerminationReason> = {
  normal: "NORMAL",
  time_limit: "TIME_LIMIT_EXCEEDED",
  memory_limit: "MEMORY_LIMIT_EXCEEDED",
  output_limit: "OUTPUT_LIMIT_EXCEEDED",
  signaled: "SIGNAL_TERMINATED",
};

/** Executa o binário compilado no sandbox com a entrada e os limites do caso de teste. */
export async function runTestCase(
  sandbox: Sandbox,
  workDir: string,
  testCase: ValidatedTestCase,
  maxOutputBytes: number,
  signal: AbortSignal,
): Promise<TestCaseExecutionResult> {
  const result = await sandbox.run({
    command: [`./${BINARY_FILE}`],
    workDir,
    inputs: [BINARY_FILE],
    outputs: [],
    stdin: testCase.input,
    limits: {
      timeLimitMs: testCase.timeLimitMs,
      memoryLimitBytes: testCase.memoryLimitBytes,
      maxOutputBytes,
      maxFileBytes: maxOutputBytes,
      maxProcesses: 1,
    },
    signal,
  });

  return {
    exit_code: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    execution_time_ms: result.timeMs,
    memory_usage_bytes: result.memoryBytes,
    termination_reason: REASONS[result.termination],
    signal_number: result.signal,
  };
}
