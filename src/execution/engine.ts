import type { CancelExecutionResponse, ExecutionEvent, ExecutionStatusResponse } from "../proto";
import type { ValidatedRequest } from "./request";

/** Transport-agnostic failure codes. The service layer maps them to gRPC status codes. */
export type EngineErrorCode =
  | "INVALID_ARGUMENT"
  | "NOT_FOUND"
  | "ALREADY_EXISTS"
  | "CANCELLED"
  | "UNIMPLEMENTED"
  | "RESOURCE_EXHAUSTED"
  | "UNAVAILABLE"
  | "INTERNAL";

/** Expected engine failure. Its message is safe to show to clients. */
export class EngineError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
  ) {
    super(message);

    this.name = "EngineError";
  }
}

/** Receives one event. Resolves false when the consumer is gone and the engine should stop. */
export type EventSink = (event: ExecutionEvent) => Promise<boolean>;

/** All methods may run concurrently. Failures are thrown as EngineError. */
export interface ExecutionEngine {
  /** Runs the request, emitting events in order through `sink`. Resolves when execution ends. */
  execute(request: ValidatedRequest, sink: EventSink, signal: AbortSignal): Promise<void>;
  cancel(executionId: string): Promise<CancelExecutionResponse>;
  getStatus(executionId: string): Promise<ExecutionStatusResponse>;
}
