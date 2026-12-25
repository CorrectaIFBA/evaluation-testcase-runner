import { type Limits, log } from "../../common";
import type { ExecutionEngine } from "../../execution";
import type { RunnerHandlers } from "../../proto";
import { createEventSink, type ExecuteCall } from "./event-sink";
import { invalidArgument, logFailure, toFailure, type RpcFailure } from "./rpc-failure";
import { validateExecuteRequest } from "../validation/execute-request";

const RPC = "Execute";

/** Registra a falha no log e encerra a chamada com ela. */
function failCall(call: ExecuteCall, id: string, failure: RpcFailure): void {
  logFailure(RPC, id, failure);
  call.emit("error", failure);
}

/** Retorna um sinal abortado quando o cliente cancela a chamada ou se desconecta. */
function abortOnCancel(call: ExecuteCall): AbortSignal {
  const abort = new AbortController();

  call.once("cancelled", () => abort.abort());

  if (call.cancelled) abort.abort();

  return abort.signal;
}

/** Cria o handler da RPC Execute: valida a requisição, executa e transmite os eventos. */
export function createExecuteHandler(engine: ExecutionEngine, limits: Limits): RunnerHandlers["Execute"] {
  return async (call) => {
    const id = call.request.execution_id;
    const validation = validateExecuteRequest(call.request, limits);

    if (!validation.ok) return failCall(call, id, invalidArgument(validation.error));

    const request = validation.request;
    const signal = abortOnCancel(call);

    log.info("rpc_started", {
      rpc: RPC,
      execution_id: id,
      language: request.language,
      test_cases: request.testCases.length,
      max_parallel_test_cases: request.maxParallelTestCases,
    });

    let error: unknown;

    try {
      await engine.execute(request, createEventSink(call, signal), signal);
    } catch (thrown) {
      error = thrown ?? new Error("engine threw a nullish value");
    }

    if (signal.aborted) {
      log.info("rpc_cancelled", { rpc: RPC, execution_id: id });
      return;
    }

    if (error !== undefined) return failCall(call, id, toFailure(RPC, id, error));

    log.info("rpc_completed", { rpc: RPC, execution_id: id });
    call.end();
  };
}
