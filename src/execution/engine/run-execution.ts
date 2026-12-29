import type { Sandbox } from "../../sandbox";
import { compileC } from "../compilation/c-compiler";
import type { ValidatedRequest } from "../model/request";
import { runTestCase } from "../testing/run-test-case";
import { runQueue } from "../testing/test-case-queue";
import type { ExecutionProgress } from "./execution-progress";

export interface RunContext {
  request: ValidatedRequest;
  sandbox: Sandbox;
  progress: ExecutionProgress;
  workDir: string;
  signal: AbortSignal;
}

/** Compila o código e, se der certo, executa os casos de teste, relatando cada etapa. */
export async function runExecution({ request, sandbox, progress, workDir, signal }: RunContext): Promise<void> {
  await progress.started();
  await progress.compiling();

  const limits = { ...request.compilation, maxOutputBytes: request.maxOutputBytes };
  const compilation = await compileC(sandbox, request, workDir, limits, signal);

  await progress.compiled(compilation);

  if (!compilation.success) {
    await progress.testCasesSkipped();
    await progress.completed();

    return;
  }

  await progress.runningTestCases();

  await runQueue(request.testCases, request.maxParallelTestCases, signal, async (testCase, stop) => {
    await progress.testCaseStarted(testCase.id);

    const result = await runTestCase(sandbox, workDir, request.executionId, testCase, request.maxOutputBytes, stop);

    await progress.testCaseCompleted(testCase.id, result);
  });

  await progress.completed();
}
