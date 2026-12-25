import * as grpc from "@grpc/grpc-js";
import { errorMessage, log } from "../../common";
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

/** Cria uma falha INVALID_ARGUMENT. */
export function invalidArgument(details: string): RpcFailure {
  return { code: grpc.status.INVALID_ARGUMENT, details };
}

/**
 * Converte um erro do motor em falha gRPC.
 * Erros inesperados vão para o log, e o cliente recebe apenas um INTERNAL genérico.
 */
export function toFailure(rpc: string, executionId: string, error: unknown): RpcFailure {
  if (error instanceof EngineError) {
    return { code: GRPC_CODE[error.code], details: error.message };
  }

  log.error("engine_exception", {
    rpc,
    execution_id: executionId,
    error: errorMessage(error),
  });

  return { code: grpc.status.INTERNAL, details: "internal error" };
}

/** Registra no log a falha de uma RPC. */
export function logFailure(rpc: string, executionId: string, failure: RpcFailure): void {
  log.warn("rpc_failed", { rpc, execution_id: executionId, code: grpc.status[failure.code], message: failure.details });
}
