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

export class EngineError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
  ) {
    super(message);

    this.name = "EngineError";
  }
}

export type EventSink = (event: ExecutionEvent) => Promise<boolean>;

export interface ExecutionEngine {
  execute(request: ValidatedRequest, sink: EventSink, signal: AbortSignal): Promise<void>;
  cancel(executionId: string): Promise<CancelExecutionResponse>;
  getStatus(executionId: string): Promise<ExecutionStatusResponse>;
}
