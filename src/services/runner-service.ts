import * as grpc from "@grpc/grpc-js";
import type { Limits } from "../common/config";
import { log } from "../common/logging";
import { EngineError, type EngineErrorCode, type EventSink, type ExecutionEngine } from "../execution/engine";
import type { ExecuteRequest, ExecutionEvent, RunnerHandlers } from "../proto";
import { validateExecuteRequest, validateExecutionId } from "./validation";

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

interface RpcFailure {
  code: grpc.status;
  details: string;
}

/** Maps any thrown value to a client-safe failure. Unexpected errors are logged, never leaked. */
function toFailure(rpc: string, executionId: string, error: unknown): RpcFailure {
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

function logFailure(rpc: string, executionId: string, failure: RpcFailure): void {
  log.warn("rpc_failed", { rpc, execution_id: executionId, code: grpc.status[failure.code], message: failure.details });
}

/**
 * Builds the event sink handed to the engine. Applies write backpressure and reports false
 * once the client is gone, so the engine can stop producing events.
 */
function createSink(call: grpc.ServerWritableStream<ExecuteRequest, ExecutionEvent>, signal: AbortSignal): EventSink {
  return async (event) => {
    if (signal.aborted) return false;

    if (!call.write(event)) {
      await new Promise<void>((resolve) => {
        const done = () => {
          call.off("drain", done);
          signal.removeEventListener("abort", done);

          resolve();
        };

        call.on("drain", done);
        signal.addEventListener("abort", done);
      });
    }

    return !signal.aborted;
  };
}

/** gRPC adapter: validates requests and delegates to an ExecutionEngine. Holds no state of its own. */
export function createRunnerService(engine: ExecutionEngine, limits: Limits): RunnerHandlers {
  async function execute(call: grpc.ServerWritableStream<ExecuteRequest, ExecutionEvent>): Promise<void> {
    const request = call.request;
    const id = request.execution_id;

    const validation = validateExecuteRequest(request, limits);

    if (!validation.ok) {
      const failure = { code: grpc.status.INVALID_ARGUMENT, details: validation.error };

      logFailure("Execute", id, failure);
      call.emit("error", failure);

      return;
    }

    // Client cancellation, deadline expiry and server force-shutdown all surface as "cancelled".
    const abort = new AbortController();

    call.once("cancelled", () => abort.abort());

    if (call.cancelled) abort.abort();

    const validated = validation.request;

    log.info("rpc_started", {
      rpc: "Execute",
      execution_id: id,
      language: validated.language,
      test_cases: validated.testCases.length,
      max_parallel_test_cases: validated.maxParallelTestCases,
    });

    try {
      await engine.execute(validated, createSink(call, abort.signal), abort.signal);
    } catch (error) {
      if (abort.signal.aborted) {
        log.info("rpc_cancelled", { rpc: "Execute", execution_id: id });
        return;
      }

      const failure = toFailure("Execute", id, error);

      logFailure("Execute", id, failure);
      call.emit("error", failure);

      return;
    }

    if (abort.signal.aborted) {
      log.info("rpc_cancelled", { rpc: "Execute", execution_id: id });
      return;
    }

    log.info("rpc_completed", { rpc: "Execute", execution_id: id });
    call.end();
  }

  /** Shared flow for the unary RPCs keyed by execution_id: validate, delegate, map errors. */
  function unary<Req extends { execution_id: string }, Res>(
    rpc: string,
    handler: (executionId: string) => Promise<Res>,
  ): grpc.handleUnaryCall<Req, Res> {
    return async (call, callback) => {
      const id = call.request.execution_id;
      const invalid = validateExecutionId(id);

      if (invalid) {
        const failure = { code: grpc.status.INVALID_ARGUMENT, details: invalid };

        logFailure(rpc, id, failure);
        callback(failure);

        return;
      }

      let response: Res;

      try {
        response = await handler(id);
      } catch (error) {
        const failure = toFailure(rpc, id, error);

        logFailure(rpc, id, failure);
        callback(failure);

        return;
      }

      log.info("rpc_completed", { rpc, execution_id: id });
      callback(null, response);
    };
  }

  return {
    Execute: execute,
    Cancel: unary("Cancel", (id) => engine.cancel(id)),
    GetExecutionStatus: unary("GetExecutionStatus", (id) => engine.getStatus(id)),
  };
}
