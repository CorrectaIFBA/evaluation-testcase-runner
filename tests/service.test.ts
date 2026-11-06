import * as grpc from "@grpc/grpc-js";
import { describe, expect, test } from "bun:test";
import { DEFAULT_LIMITS } from "../src/common/config";
import type { ExecutionEngine } from "../src/execution/engine";
import { UnimplementedExecutionEngine } from "../src/execution/unimplemented-engine";
import { runnerServiceDefinition } from "../src/proto";
import { createRunnerService } from "../src/services/runner-service";
import { FakeExecutionEngine } from "./fake-engine";

describe("proto contract", () => {
  test("Runner service is loaded with the three RPCs and correct streaming shape", () => {
    expect(Object.keys(runnerServiceDefinition).sort()).toEqual(["Cancel", "Execute", "GetExecutionStatus"]);

    const execute = runnerServiceDefinition.Execute!;

    expect(execute.path).toBe("/correcta.runner.v1.Runner/Execute");
    expect(execute.requestStream).toBe(false);
    expect(execute.responseStream).toBe(true);

    for (const name of ["Cancel", "GetExecutionStatus"]) {
      expect(runnerServiceDefinition[name]!.responseStream).toBe(false);
    }
  });

  test("service implements every RPC in the definition", () => {
    const handlers = createRunnerService(new UnimplementedExecutionEngine(), DEFAULT_LIMITS);

    for (const name of Object.keys(runnerServiceDefinition)) {
      expect(typeof handlers[name]).toBe("function");
    }
  });
});

/** Invokes a unary handler directly, without a network server. */
function callUnary(engine: ExecutionEngine, method: "Cancel" | "GetExecutionStatus", executionId: string) {
  const handler = createRunnerService(engine, DEFAULT_LIMITS)[method] as grpc.handleUnaryCall<{ execution_id: string }, unknown>;

  return new Promise<{ error: Partial<grpc.StatusObject> | null; response: unknown }>((resolve) => {
    const call = { request: { execution_id: executionId } } as grpc.ServerUnaryCall<{ execution_id: string }, unknown>;

    handler(call, (error, response) => resolve({ error: error as Partial<grpc.StatusObject> | null, response }));
  });
}

describe("service without transport", () => {
  test("Cancel on unimplemented engine is UNIMPLEMENTED, not a fake success", async () => {
    const { error, response } = await callUnary(new UnimplementedExecutionEngine(), "Cancel", "e1");

    expect(error?.code).toBe(grpc.status.UNIMPLEMENTED);
    expect(response).toBeUndefined();
  });

  test("GetExecutionStatus unknown id is NOT_FOUND", async () => {
    const { error } = await callUnary(new FakeExecutionEngine(), "GetExecutionStatus", "missing");

    expect(error?.code).toBe(grpc.status.NOT_FOUND);
  });

  test("overlong id is INVALID_ARGUMENT and never reaches the engine", async () => {
    let reached = false;
    const engine: ExecutionEngine = {
      execute: async () => {},
      cancel: async () => {
        reached = true;

        return { status: "CANCELLATION_STATUS_CANCEL_REQUESTED" };
      },
      getStatus: async () => {
        throw new Error("unused");
      },
    };

    const { error } = await callUnary(engine, "Cancel", "x".repeat(129));

    expect(error?.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(reached).toBe(false);
  });
});
