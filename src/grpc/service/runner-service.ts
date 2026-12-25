import type { Limits } from "../../common";
import type { ExecutionEngine } from "../../execution";
import type { RunnerHandlers } from "../../proto";
import { createExecuteHandler } from "./execute-handler";
import { createUnaryHandler } from "./unary-handler";

/** Associa cada RPC do Runner ao método correspondente do motor. */
export function createRunnerService(engine: ExecutionEngine, limits: Limits): RunnerHandlers {
  return {
    Execute: createExecuteHandler(engine, limits),
    Cancel: createUnaryHandler("Cancel", (id) => engine.cancel(id)),
    GetExecutionStatus: createUnaryHandler("GetExecutionStatus", (id) => engine.getStatus(id)),
  };
}
