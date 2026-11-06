import { EngineError, type EventSink, type ExecutionEngine } from "../src/execution/engine";
import type { ValidatedRequest } from "../src/execution/request";
import type { CancelExecutionResponse, ExecutionStatusResponse } from "../src/proto";

/**
 * Test double. Execute: "boom" throws an unexpected error; "hang" emits one event and then
 * waits for the abort signal; anything else emits started + completed.
 * Cancel / GetExecutionStatus: "known" exists; anything else is NOT_FOUND.
 */
export class FakeExecutionEngine implements ExecutionEngine {
  readonly received: ValidatedRequest[] = [];
  /** Resolves when a "hang" execution observes its abort signal. */
  readonly aborted: Promise<void>;
  private resolveAborted!: () => void;
  /** Resolves when a "hang" execution has emitted its first event. */
  readonly hanging: Promise<void>;
  private resolveHanging!: () => void;

  constructor() {
    this.aborted = new Promise((resolve) => (this.resolveAborted = resolve));
    this.hanging = new Promise((resolve) => (this.resolveHanging = resolve));
  }

  async execute(request: ValidatedRequest, sink: EventSink, signal: AbortSignal): Promise<void> {
    this.received.push(request);

    const id = request.executionId;

    if (id === "boom") throw new Error("secret /internal/path detail");

    const base = { execution_id: id, occurred_at: { seconds: 0, nanos: 0 } };

    if (!(await sink({ ...base, sequence_number: 1, execution_started: {} }))) return;

    if (id === "hang") {
      this.resolveHanging();

      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));

      this.resolveAborted();

      return;
    }

    await sink({ ...base, sequence_number: 2, execution_completed: {} });
  }

  async cancel(id: string): Promise<CancelExecutionResponse> {
    if (id !== "known") throw new EngineError("NOT_FOUND", "execution not found");

    return { status: "CANCELLATION_STATUS_CANCEL_REQUESTED" };
  }

  async getStatus(id: string): Promise<ExecutionStatusResponse> {
    if (id !== "known") throw new EngineError("NOT_FOUND", "execution not found");

    return { execution_id: id, status: "EXECUTION_STATUS_RUNNING", test_cases: [] };
  }
}
