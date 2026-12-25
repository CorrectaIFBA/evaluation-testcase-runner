import type * as grpc from "@grpc/grpc-js";
import type { EventSink } from "../../execution";
import type { ExecuteRequest, ExecutionEvent } from "../../proto";

export type ExecuteCall = grpc.ServerWritableStream<ExecuteRequest, ExecutionEvent>;

/** Aguarda o stream aceitar mais dados ou a chamada ser cancelada. */
function waitForDrain(call: ExecuteCall, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      call.off("drain", done);
      signal.removeEventListener("abort", done);

      resolve();
    };

    call.on("drain", done);
    signal.addEventListener("abort", done);
  });
}

/** Cria o destino que escreve os eventos na chamada, no ritmo em que o cliente os consome. */
export function createEventSink(call: ExecuteCall, signal: AbortSignal): EventSink {
  return async (event) => {
    if (signal.aborted) return false;

    if (!call.write(event)) await waitForDrain(call, signal);

    return !signal.aborted;
  };
}
