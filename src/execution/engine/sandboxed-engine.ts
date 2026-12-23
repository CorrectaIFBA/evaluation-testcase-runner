import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { log } from "../../common";
import type { CancelExecutionResponse, ExecutionStatusResponse } from "../../proto";
import type { ExecutionRepository } from "../repository/execution-repository";
import { InMemoryExecutionRepository } from "../repository/in-memory-execution-repository";
import type { ValidatedRequest } from "../model/request";
import type { Sandbox } from "../../sandbox";
import { EngineError, type EventSink, type ExecutionEngine } from "./engine";
import { createSender, sendIgnoringStop, Stopped } from "./event-sender";
import { ExecutionRecord, TERMINAL } from "./execution-record";
import { runExecution } from "./run-execution";
import { toStatusResponse } from "./to-proto";

export class SandboxedExecutionEngine implements ExecutionEngine {
  private readonly active = new Map<string, AbortController>();

  /**
   * maxExecutions caps the executions running at once. One more is refused with RESOURCE_EXHAUSTED
   * before anything is recorded, so the client (evaluation-worker) can send it to another runner
   * right away instead of waiting here for a sandbox slot.
   */
  constructor(
    private readonly sandbox: Sandbox,
    private readonly repository: ExecutionRepository = new InMemoryExecutionRepository(),
    private readonly maxExecutions: number = Number.POSITIVE_INFINITY,
  ) { }

  async execute(request: ValidatedRequest, sink: EventSink, signal: AbortSignal): Promise<void> {
    const id = request.executionId;

    if (this.active.has(id)) throw new EngineError("ALREADY_EXISTS", "execution already exists");
    if (this.active.size >= this.maxExecutions) throw new EngineError("RESOURCE_EXHAUSTED", "runner at capacity");

    const cancel = new AbortController();

    this.active.set(id, cancel);

    try {
      await this.track(request, sink, signal, cancel.signal);
    } finally {
      this.active.delete(id);
    }
  }

  async cancel(executionId: string): Promise<CancelExecutionResponse> {
    const controller = this.active.get(executionId);
    const execution = await this.repository.getExecution(executionId);

    if (!execution) return { status: "CANCELLATION_STATUS_NOT_FOUND" };
    if (!controller || TERMINAL.has(execution.status)) return { status: "CANCELLATION_STATUS_ALREADY_COMPLETED" };
    if (controller.signal.aborted) return { status: "CANCELLATION_STATUS_ALREADY_CANCELLING" };

    controller.abort();

    log.info("cancellation_requested", { execution_id: executionId });

    return { status: "CANCELLATION_STATUS_CANCEL_REQUESTED" };
  }

  async getStatus(executionId: string): Promise<ExecutionStatusResponse> {
    const execution = await this.repository.getExecution(executionId);

    if (!execution) throw new EngineError("NOT_FOUND", "execution not found");

    const cancelling = this.active.get(executionId)?.signal.aborted === true && !TERMINAL.has(execution.status);

    return toStatusResponse(execution, cancelling);
  }

  private async track(
    request: ValidatedRequest,
    sink: EventSink,
    clientSignal: AbortSignal,
    cancelSignal: AbortSignal,
  ): Promise<void> {
    const id = request.executionId;

    if (await this.repository.getExecution(id)) throw new EngineError("ALREADY_EXISTS", "execution already exists");

    const record = new ExecutionRecord(this.repository, id);

    await record.create(request);

    const send = createSender(this.repository, id, sink);
    const signal = AbortSignal.any([clientSignal, cancelSignal]);

    let workDir: string | undefined;

    try {
      workDir = await mkdtemp(join(tmpdir(), "runner-"));

      await runExecution({ request, sandbox: this.sandbox, record, workDir, send, signal });
    } catch (error) {
      if (!(error instanceof Stopped) && !signal.aborted) {
        await record.setStatus("FAILED", "internal error");

        throw error;
      }

      await record.markUnfinished("CANCELLED");
      await record.setStatus("CANCELLED");

      log.info("execution_cancelled", { execution_id: id, by_client: clientSignal.aborted });

      if (!clientSignal.aborted) await sendIgnoringStop(send, { execution_cancelled: {} });
    } finally {
      if (workDir) await rm(workDir, { recursive: true, force: true });
    }
  }
}
