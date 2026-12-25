import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Sandbox } from "../../sandbox";
import type { ValidatedRequest } from "../model/request";
import type { ExecutionRepository } from "../repository/execution-repository";
import type { EventSink } from "./engine";
import { EventSender, Stopped } from "./event-sender";
import { ExecutionProgress } from "./execution-progress";
import { ExecutionRecord } from "./execution-record";
import { runExecution } from "./run-execution";

export interface SupervisedExecution {
  request: ValidatedRequest;
  sandbox: Sandbox;
  repository: ExecutionRepository;
  sink: EventSink;
  /** Abortado quando o cliente se desconecta. */
  clientSignal: AbortSignal;
  /** Abortado pela RPC Cancel. */
  cancelSignal: AbortSignal;
}

/** Leva uma execução admitida a um status terminal, seja qual for o desfecho. */
export async function superviseExecution(execution: SupervisedExecution): Promise<void> {
  const { request, sandbox, repository, sink, clientSignal, cancelSignal } = execution;
  const record = new ExecutionRecord(repository, request.executionId);

  await record.create(request);

  const signal = AbortSignal.any([clientSignal, cancelSignal]);
  const progress = new ExecutionProgress(record, new EventSender(repository, record.id, sink), signal);

  let workDir: string | undefined;

  try {
    workDir = await mkdtemp(join(tmpdir(), "runner-"));

    await runExecution({ request, sandbox, progress, workDir, signal });
  } catch (error) {
    if (!(error instanceof Stopped) && !signal.aborted) {
      await progress.failed();

      throw error;
    }

    await progress.cancelled(clientSignal.aborted);
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true });
  }
}
