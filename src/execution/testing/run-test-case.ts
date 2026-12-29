import type { TestCaseExecutionResult, TestCaseTerminationReason } from "../model/stored-execution";
import { BINARY_FILE } from "../compilation/c-compiler";
import type { ValidatedTestCase } from "../model/request";
import { log } from "../../common";
import type { Sandbox, SandboxResult, Termination } from "../../sandbox";

const REASONS: Record<Termination, TestCaseTerminationReason> = {
  normal: "NORMAL",
  time_limit: "TIME_LIMIT_EXCEEDED",
  memory_limit: "MEMORY_LIMIT_EXCEEDED",
  output_limit: "OUTPUT_LIMIT_EXCEEDED",
  signaled: "SIGNAL_TERMINATED",
};

/** Registra no log o que o sandbox recusou ou interrompeu. O programa segue seu curso: isto não altera a nota. */
function logBlocked(executionId: string, testCaseId: string, { blocked = [], termination }: SandboxResult): void {
  const ids = { execution_id: executionId, testcase_id: testCaseId };

  for (const { kind, syscall, target, reason, count } of blocked) {
    log.warn("blocked_attempt", { ...ids, kind, syscall, target: target || "-", reason, count });
  }

  if (termination !== "normal" && termination !== "signaled") log.warn("limit_exceeded", { ...ids, limit: termination });
}

/** Executa o binário compilado no sandbox com a entrada e os limites do caso de teste. */
export async function runTestCase(
  sandbox: Sandbox,
  workDir: string,
  executionId: string,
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
    audit: true,
    signal,
  });

  logBlocked(executionId, testCase.id, result);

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
