import { log } from "../../common";
import type { CancelExecutionResponse, ExecutionStatusResponse } from "../../proto";
import type { Sandbox } from "../../sandbox";
import type { ValidatedRequest } from "../model/request";
import type { ExecutionRepository } from "../repository/execution-repository";
import { ActiveExecutions } from "./active-executions";
import { EngineError, type EventSink, type ExecutionEngine } from "./engine";
import { TERMINAL } from "./execution-record";
import { superviseExecution } from "./supervise-execution";
import { toStatusResponse } from "./to-proto";

/** Motor que compila e executa os casos de teste dentro de um sandbox. */
export class SandboxedExecutionEngine implements ExecutionEngine {
  private readonly active: ActiveExecutions;

  /** Recebe o sandbox, o repositório de estado e o máximo de execuções simultâneas (sem limite por padrão). */
  constructor(
    private readonly sandbox: Sandbox,
    private readonly repository: ExecutionRepository,
    maxExecutions: number = Number.POSITIVE_INFINITY,
  ) {
    this.active = new ActiveExecutions(maxExecutions);
  }

  /**
   * Executa a requisição até um status terminal, enviando os eventos a `sink`.
   * Um id já usado é recusado com ALREADY_EXISTS, mesmo que a execução anterior tenha terminado.
   */
  execute(request: ValidatedRequest, sink: EventSink, signal: AbortSignal): Promise<void> {
    const id = request.executionId;

    return this.active.run(id, async (cancelSignal) => {
      if (await this.repository.getExecution(id)) throw new EngineError("ALREADY_EXISTS", "execution already exists");

      await superviseExecution({
        request,
        sandbox: this.sandbox,
        repository: this.repository,
        sink,
        clientSignal: signal,
        cancelSignal,
      });
    });
  }

  /** Solicita o cancelamento e responde sem esperar a execução parar. */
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

  /** Retorna o status atual da execução; lança NOT_FOUND se o id for desconhecido. */
  async getStatus(executionId: string): Promise<ExecutionStatusResponse> {
    const execution = await this.repository.getExecution(executionId);

    if (!execution) throw new EngineError("NOT_FOUND", "execution not found");

    const cancelling = this.active.get(executionId)?.signal.aborted === true && !TERMINAL.has(execution.status);

    return toStatusResponse(execution, cancelling);
  }
}
