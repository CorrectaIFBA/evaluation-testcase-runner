import { log } from "../../common";
import { compileC } from "../compilation/c-compiler";
import type { ValidatedRequest } from "../model/request";
import type { Sandbox } from "../../sandbox";
import { runTestCase } from "../testing/run-test-case";
import { runQueue } from "../testing/test-case-queue";
import type { Send } from "./event-sender";
import type { ExecutionRecord } from "./execution-record";
import { toProtoResult } from "./to-proto";

export interface RunContext {
  request: ValidatedRequest;
  sandbox: Sandbox;
  record: ExecutionRecord;
  workDir: string;
  send: Send;
  signal: AbortSignal;
}

export async function runExecution({ request, sandbox, record, workDir, send, signal }: RunContext): Promise<void> {
  await send({ execution_started: {} });

  await record.advance("COMPILING", signal);
  await send({ compilation_started: {} });

  const limits = { ...request.compilation, maxOutputBytes: request.maxOutputBytes };
  const compilation = await compileC(sandbox, { sourceCode: request.sourceCode, harness: request.harness }, workDir, limits, signal);

  log.info("compilation_completed", { execution_id: record.id, success: compilation.success });

  await send({ compilation_completed: { success: compilation.success, compiler_output: compilation.output } });

  if (!compilation.success) {
    await record.markUnfinished("SKIPPED");
    await record.advance("COMPLETED", signal);
    await send({ execution_completed: {} });

    return;
  }

  await record.advance("RUNNING", signal);

  await runQueue(request.testCases, request.maxParallelTestCases, signal, async (testCase, stop) => {
    await record.updateTestCase(testCase.id, { status: "RUNNING" });
    await send({ test_case_started: { testcase_id: testCase.id } });

    const result = await runTestCase(sandbox, workDir, testCase, request.maxOutputBytes, stop);

    await record.updateTestCase(testCase.id, { status: "COMPLETED", result });
    await send({ test_case_completed: { testcase_id: testCase.id, result: toProtoResult(result) } });
  });

  await record.advance("COMPLETED", signal);
  await send({ execution_completed: {} });
}
