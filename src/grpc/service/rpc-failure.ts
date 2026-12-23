import * as grpc from "@grpc/grpc-js";
import { log } from "../../common";
import { EngineError, type EngineErrorCode } from "../../execution";

const GRPC_CODE: Record<EngineErrorCode, grpc.status> = {
  INVALID_ARGUMENT: grpc.status.INVALID_ARGUMENT,
  NOT_FOUND: grpc.status.NOT_FOUND,
  ALREADY_EXISTS: grpc.status.ALREADY_EXISTS,
  CANCELLED: grpc.status.CANCELLED,
  UNIMPLEMENTED: grpc.status.UNIMPLEMENTED,
  RESOURCE_EXHAUSTED: grpc.status.RESOURCE_EXHAUSTED,
  UNAVAILABLE: grpc.status.UNAVAILABLE,
  INTERNAL: grpc.status.INTERNAL,
};

export interface RpcFailure {
  code: grpc.status;
  details: string;
}

export function invalidArgument(details: string): RpcFailure {
  return { code: grpc.status.INVALID_ARGUMENT, details };
}

export function toFailure(rpc: string, executionId: string, error: unknown): RpcFailure {
  if (error instanceof EngineError) {
    return { code: GRPC_CODE[error.code], details: error.message };
  }

  log.error("engine_exception", {
    rpc,
    execution_id: executionId,
    error: error instanceof Error ? error.message : String(error),
  });

  return { code: grpc.status.INTERNAL, details: "internal error" };
}

export function logFailure(rpc: string, executionId: string, failure: RpcFailure): void {
  log.warn("rpc_failed", { rpc, execution_id: executionId, code: grpc.status[failure.code], message: failure.details });
}
