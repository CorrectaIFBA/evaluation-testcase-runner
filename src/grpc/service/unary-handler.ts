import type * as grpc from "@grpc/grpc-js";
import { log } from "../../common";
import { invalidArgument, logFailure, toFailure, type RpcFailure } from "./rpc-failure";
import { validateExecutionId } from "../validation/identifiers";

/** Cria o handler de uma RPC unária que recebe só o id da execução: valida, chama `handler` e responde. */
export function createUnaryHandler<Req extends { execution_id: string }, Res>(
  rpc: string,
  handler: (executionId: string) => Promise<Res>,
): grpc.handleUnaryCall<Req, Res> {
  return async (call, callback) => {
    const id = call.request.execution_id;

    const reply = (failure: RpcFailure) => {
      logFailure(rpc, id, failure);
      callback(failure);
    };

    const invalid = validateExecutionId(id);

    if (invalid) return reply(invalidArgument(invalid));

    let response: Res;

    try {
      response = await handler(id);
    } catch (error) {
      return reply(toFailure(rpc, id, error));
    }

    log.info("rpc_completed", { rpc, execution_id: id });
    callback(null, response);
  };
}
