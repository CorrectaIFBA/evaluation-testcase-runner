import type { CancelExecutionResponse, ExecutionEvent, ExecutionStatusResponse } from "../../proto";
import type { ValidatedRequest } from "../model/request";

export type EngineErrorCode =
  | "INVALID_ARGUMENT"
  | "NOT_FOUND"
  | "ALREADY_EXISTS"
  | "CANCELLED"
  | "UNIMPLEMENTED"
  | "RESOURCE_EXHAUSTED"
  | "UNAVAILABLE"
  | "INTERNAL";

/** Falha esperada do motor; o código é repassado ao cliente gRPC. */
export class EngineError extends Error {
  /** Cria a falha com um código e uma mensagem visível ao cliente. */
  constructor(
    readonly code: EngineErrorCode,
    message: string,
  ) {
    super(message);

    this.name = "EngineError";
  }
}

/** Entrega um evento ao cliente; resolve com `false` quando ele não recebe mais eventos. */
export type EventSink = (event: ExecutionEvent) => Promise<boolean>;

export interface ExecutionEngine {
  /** Executa a requisição, enviando os eventos a `sink`, até terminar ou `signal` ser abortado. */
  execute(request: ValidatedRequest, sink: EventSink, signal: AbortSignal): Promise<void>;
  /** Solicita o cancelamento de uma execução. */
  cancel(executionId: string): Promise<CancelExecutionResponse>;
  /** Consulta o status de uma execução; lança NOT_FOUND se o id for desconhecido. */
  getStatus(executionId: string): Promise<ExecutionStatusResponse>;
}
