import { EngineError, type EventSink, type ExecutionEngine } from "../src/execution/engine/engine";
import type { ValidatedRequest } from "../src/execution/model/request";
import type { CancelExecutionResponse, ExecutionStatusResponse } from "../src/proto";

// Execute: "boom" lança erro, "taken" é ALREADY_EXISTS, "hang" envia um evento e espera o aborto;
// os demais enviam started + completed. Cancel / GetExecutionStatus: só "known" existe.
export class FakeExecutionEngine implements ExecutionEngine {
  readonly received: ValidatedRequest[] = [];
  readonly aborted: Promise<void>;
  private resolveAborted!: () => void;
  readonly hanging: Promise<void>;
  private resolveHanging!: () => void;

  /** Prepara as promessas que os testes aguardam. */
  constructor() {
    this.aborted = new Promise((resolve) => (this.resolveAborted = resolve));
    this.hanging = new Promise((resolve) => (this.resolveHanging = resolve));
  }

  /** Simula a execução conforme o id da requisição. */
  async execute(request: ValidatedRequest, sink: EventSink, signal: AbortSignal): Promise<void> {
    this.received.push(request);

    const id = request.executionId;

    if (id === "boom") throw new Error("secret /internal/path detail");
    if (id === "taken") throw new EngineError("ALREADY_EXISTS", "execution already exists");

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

  /** Só reconhece o id "known". */
  async cancel(id: string): Promise<CancelExecutionResponse> {
    if (id !== "known") return { status: "CANCELLATION_STATUS_NOT_FOUND" };

    return { status: "CANCELLATION_STATUS_CANCEL_REQUESTED" };
  }

  /** Só reconhece o id "known"; os demais lançam NOT_FOUND. */
  async getStatus(id: string): Promise<ExecutionStatusResponse> {
    if (id !== "known") throw new EngineError("NOT_FOUND", "execution not found");

    return { execution_id: id, status: "EXECUTION_STATUS_RUNNING", test_cases: [] };
  }
}
