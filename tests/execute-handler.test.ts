import * as grpc from "@grpc/grpc-js";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { EventEmitter } from "node:events";
import { DEFAULT_LIMITS } from "../src/common";
import { EngineError, type EngineErrorCode, type ExecutionEngine } from "../src/execution";
import { createEventSink, type ExecuteCall } from "../src/grpc/service/event-sink";
import { createExecuteHandler } from "../src/grpc/service/execute-handler";
import { toFailure } from "../src/grpc/service/rpc-failure";
import type { ExecuteRequest } from "../src/proto";
import { neverAborted, spyLog } from "./support";

const REQUEST: ExecuteRequest = {
  execution_id: "e1",
  language: "C",
  harness: "",
  source_code: "int main(void) { return 0; }",
  test_cases: [{ testcase_id: "t1", input: "", time_limit_ms: "1000", memory_limit_bytes: "1048576" }],
  compilation_limits: { time_limit_ms: "1000", memory_limit_bytes: "1048576" },
  max_output_bytes: "1024",
  max_parallel_test_cases: 1,
};

const EVENT = { execution_id: "e1", sequence_number: 1, execution_started: {} };

/** Server stream without transport; `accepts` is what `write` returns. */
class FakeCall extends EventEmitter {
  cancelled = false;
  ended = false;
  readonly written: unknown[] = [];
  readonly failures: unknown[] = [];

  constructor(readonly request: ExecuteRequest = REQUEST, private readonly accepts = true) {
    super();
    this.on("error", (failure) => this.failures.push(failure));
  }

  write(event: unknown): boolean {
    this.written.push(event);

    return this.accepts;
  }

  end(): void {
    this.ended = true;
  }

  get asCall(): ExecuteCall {
    return this as unknown as ExecuteCall;
  }
}

const isSettled = async (promise: Promise<unknown>) => {
  await Bun.sleep(0);

  return Bun.peek.status(promise) !== "pending";
};

let error: ReturnType<typeof spyLog>;

beforeEach(() => {
  spyLog("info");
  spyLog("warn");
  error = spyLog("error");
});
afterEach(() => mock.restore());

describe("createEventSink", () => {
  test("writes the event and keeps going when the stream accepts it", async () => {
    const call = new FakeCall();

    expect(await createEventSink(call.asCall, neverAborted())(EVENT)).toBe(true);
    expect(call.written).toEqual([EVENT]);
  });

  test("writes nothing after the abort", async () => {
    const call = new FakeCall();

    expect(await createEventSink(call.asCall, AbortSignal.abort())(EVENT)).toBe(false);
    expect(call.written).toEqual([]);
  });

  test("a full stream blocks until drain, and leaves no listener behind", async () => {
    const call = new FakeCall(REQUEST, false);
    const sending = createEventSink(call.asCall, neverAborted())(EVENT);

    expect(await isSettled(sending)).toBe(false);

    call.emit("drain");

    expect(await sending).toBe(true);
    expect(call.listenerCount("drain")).toBe(0);
  });

  test("an abort releases a blocked write and reports that the client is gone", async () => {
    const call = new FakeCall(REQUEST, false);
    const client = new AbortController();
    const sending = createEventSink(call.asCall, client.signal)(EVENT);

    client.abort();

    expect(await sending).toBe(false);
    expect(call.listenerCount("drain")).toBe(0);
  });
});

describe("createExecuteHandler", () => {
  const handle = async (call: FakeCall, execute: ExecutionEngine["execute"]) => {
    const engine = { execute } as ExecutionEngine;

    await createExecuteHandler(engine, DEFAULT_LIMITS)(call.asCall);
  };

  test("ends the call when the engine finishes", async () => {
    const call = new FakeCall();

    await handle(call, async (_, sink) => void (await sink(EVENT)));

    expect(call).toMatchObject({ written: [EVENT], failures: [], ended: true });
  });

  test("an invalid request fails without reaching the engine", async () => {
    const call = new FakeCall({ ...REQUEST, source_code: "" });
    const execute = mock(async () => {});

    await handle(call, execute);

    expect(execute).not.toHaveBeenCalled();
    expect(call.failures).toEqual([{ code: grpc.status.INVALID_ARGUMENT, details: "source_code must not be empty" }]);
  });

  test("a call cancelled before the handler starts gives the engine an aborted signal", async () => {
    const call = new FakeCall();
    let aborted: boolean | undefined;

    call.cancelled = true;
    await handle(call, async (_request, _sink, signal) => void (aborted = signal.aborted));

    expect(aborted).toBe(true);
    expect(call.ended).toBe(false);
  });

  test("an engine error after cancellation is not sent to the client", async () => {
    const call = new FakeCall();

    await handle(call, async () => {
      call.emit("cancelled");

      throw new Error("aborted");
    });

    expect(call).toMatchObject({ failures: [], ended: false });
  });

  test("a nullish thrown value is still a failure", async () => {
    const call = new FakeCall();

    await handle(call, () => Promise.reject(undefined));

    expect(call.failures).toEqual([{ code: grpc.status.INTERNAL, details: "internal error" }]);
    expect(call.ended).toBe(false);
  });
});

describe("toFailure", () => {
  test.each([
    "INVALID_ARGUMENT", "NOT_FOUND", "ALREADY_EXISTS", "CANCELLED", "UNIMPLEMENTED", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "INTERNAL",
  ] satisfies EngineErrorCode[])("EngineError %s keeps its code and message", (code) => {
    expect(toFailure("Execute", "e1", new EngineError(code, "reason"))).toEqual({ code: grpc.status[code], details: "reason" });
    expect(error).not.toHaveBeenCalled();
  });

  test("an unexpected error is logged, and the client sees only a generic message", () => {
    expect(toFailure("Execute", "e1", new Error("secret"))).toEqual({ code: grpc.status.INTERNAL, details: "internal error" });
    expect(error.mock.calls).toEqual([["engine_exception", { rpc: "Execute", execution_id: "e1", error: "secret" }]]);
  });
});
