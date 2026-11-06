import * as grpc from "@grpc/grpc-js";
import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_LIMITS, maxReceiveMessageBytes, type Limits } from "../src/common/config";
import type { ExecutionEngine } from "../src/execution/engine";
import { UnimplementedExecutionEngine } from "../src/execution/unimplemented-engine";
import { createRunnerClient, type ExecuteRequest, type ReceivedExecutionEvent, type RunnerClient } from "../src/proto";
import { GrpcServer } from "../src/server/grpc-server";
import { createRunnerService } from "../src/services/runner-service";
import { FakeExecutionEngine } from "./fake-engine";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function createServer(engine: ExecutionEngine, address = "127.0.0.1:0", limits: Limits = DEFAULT_LIMITS) {
  return new GrpcServer(address, createRunnerService(engine, limits), {
    maxReceiveMessageBytes: maxReceiveMessageBytes(limits),
  });
}

async function startServer(engine: ExecutionEngine, limits: Limits = DEFAULT_LIMITS) {
  const server = createServer(engine, "127.0.0.1:0", limits);

  await server.start();

  const client = createRunnerClient(`127.0.0.1:${server.port}`);

  cleanups.push(async () => {
    client.close();
    await server.shutdown(100);
  });

  return { server, client };
}

const validRequest = (id: string): ExecuteRequest => ({
  execution_id: id,
  language: "cpp",
  source_code: "int main() {}",
  test_cases: [{ testcase_id: "t1", input: "", time_limit_ms: "1000", memory_limit_bytes: "67108864" }],
  compilation_limits: { time_limit_ms: "5000", memory_limit_bytes: "268435456" },
  max_output_bytes: "65536",
  max_parallel_test_cases: 0,
});

/** Collects all events of an Execute call, plus the final gRPC error code (OK when none). */
function runExecute(client: RunnerClient, request: Partial<ExecuteRequest>) {
  return new Promise<{ events: ReceivedExecutionEvent[]; code: grpc.status; message: string }>((resolve) => {
    const events: ReceivedExecutionEvent[] = [];
    const stream = client.Execute(request);

    stream.on("data", (event: ReceivedExecutionEvent) => events.push(event));
    stream.on("error", (error: grpc.ServiceError) => resolve({ events, code: error.code, message: error.details }));
    stream.on("end", () => resolve({ events, code: grpc.status.OK, message: "" }));
  });
}

function unary<Res>(
  client: RunnerClient,
  method: "Cancel" | "GetExecutionStatus",
  request: { execution_id?: string },
): Promise<{ code: grpc.status; response?: Res }> {
  return new Promise((resolve) => {
    const callback = (error: grpc.ServiceError | null, response?: Res) =>
      resolve({ code: error ? error.code : grpc.status.OK, response });

    (client[method] as (r: object, cb: typeof callback) => void).call(client, request, callback);
  });
}

describe("server lifecycle", () => {
  test("starts on ephemeral port and wait() resolves after shutdown", async () => {
    const { server } = await startServer(new UnimplementedExecutionEngine());

    expect(server.port).toBeGreaterThan(0);

    const waited = server.wait();

    await server.shutdown(100);
    await waited;
  });

  test("shutdown is idempotent", async () => {
    const { server } = await startServer(new UnimplementedExecutionEngine());
    const first = server.shutdown(100);

    expect(server.shutdown(100)).toBe(first);

    await first;
  });

  test("start rejects when address cannot be bound, and wait() resolves", async () => {
    const server = createServer(new FakeExecutionEngine(), "not an address:::");

    await expect(server.start()).rejects.toThrow(/failed to start/);
    await server.wait();
  });

  test("start rejects when port is already in use", async () => {
    const { server } = await startServer(new FakeExecutionEngine());
    const second = createServer(new FakeExecutionEngine(), `127.0.0.1:${server.port}`);

    await expect(second.start()).rejects.toThrow();
  });

  test("start twice rejects", async () => {
    const { server } = await startServer(new FakeExecutionEngine());

    await expect(server.start()).rejects.toThrow(/state is serving/);
  });

  test("force shutdown cancels in-flight Execute and aborts the engine", async () => {
    const engine = new FakeExecutionEngine();
    const { server, client } = await startServer(engine);
    const result = runExecute(client, validRequest("hang"));

    await engine.hanging;
    await server.shutdown(50);
    await engine.aborted;

    expect((await result).code).not.toBe(grpc.status.OK);
  });
});

describe("Execute", () => {
  test("rejects invalid request", async () => {
    const { client } = await startServer(new FakeExecutionEngine());
    const result = await runExecute(client, {});

    expect(result.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(result.events).toHaveLength(0);
  });

  test("unimplemented engine returns UNIMPLEMENTED and no events", async () => {
    const { client } = await startServer(new UnimplementedExecutionEngine());
    const result = await runExecute(client, validRequest("e1"));

    expect(result.code).toBe(grpc.status.UNIMPLEMENTED);
    expect(result.events).toHaveLength(0);
  });

  test("streams events in order", async () => {
    const { client } = await startServer(new FakeExecutionEngine());
    const result = await runExecute(client, validRequest("e1"));

    expect(result.code).toBe(grpc.status.OK);
    expect(result.events.map((e) => Number(e.sequence_number))).toEqual([1, 2]);
    expect(result.events[0]?.payload).toBe("execution_started");
    expect(result.events[1]?.payload).toBe("execution_completed");
  });

  test("passes the validated, normalized request to the engine", async () => {
    const engine = new FakeExecutionEngine();
    const { client } = await startServer(engine);

    await runExecute(client, validRequest("e1"));

    expect(engine.received[0]).toEqual({
      executionId: "e1",
      language: "cpp",
      sourceCode: "int main() {}",
      testCases: [{ id: "t1", input: "", timeLimitMs: 1000, memoryLimitBytes: 67108864 }],
      compilation: { timeLimitMs: 5000, memoryLimitBytes: 268435456 },
      maxOutputBytes: 65536,
      maxParallelTestCases: 1,
    });
  });

  test("rejects missing compilation_limits and unknown language before the engine", async () => {
    const engine = new FakeExecutionEngine();
    const { client } = await startServer(engine);
    const { compilation_limits: _, ...withoutLimits } = validRequest("e1");
    const missingLimits = await runExecute(client, withoutLimits);
    const unknownLanguage = await runExecute(client, { ...validRequest("e2"), language: "cobol-9000" });

    expect(missingLimits.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(missingLimits.message).toContain("compilation_limits");
    expect(unknownLanguage.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(unknownLanguage.message).toContain("unsupported language");
    expect(engine.received).toHaveLength(0);
  });

  test("oversized message fails at the transport with RESOURCE_EXHAUSTED", async () => {
    const limits: Limits = { ...DEFAULT_LIMITS, maxSourceBytes: 1024, maxTestCases: 1, maxInputBytes: 1024 };
    const engine = new FakeExecutionEngine();
    const { client } = await startServer(engine, limits);
    const huge = "x".repeat(maxReceiveMessageBytes(limits) + 1);
    const result = await runExecute(client, { ...validRequest("e1"), source_code: huge });

    expect(result.code).toBe(grpc.status.RESOURCE_EXHAUSTED);
    expect(engine.received).toHaveLength(0);
  });

  test("unexpected engine exception becomes generic INTERNAL", async () => {
    const { client } = await startServer(new FakeExecutionEngine());
    const result = await runExecute(client, validRequest("boom"));

    expect(result.code).toBe(grpc.status.INTERNAL);
    expect(result.message).not.toContain("secret");
    expect(result.message).not.toContain("/internal/path");
  });

  test("client cancellation aborts the engine", async () => {
    const engine = new FakeExecutionEngine();
    const { client } = await startServer(engine);
    const stream = client.Execute(validRequest("hang"));
    const code = new Promise<grpc.status>((resolve) =>
      stream.on("error", (error: grpc.ServiceError) => resolve(error.code)),
    );

    stream.on("data", () => {});

    await engine.hanging;

    stream.cancel();

    await engine.aborted;

    expect(await code).toBe(grpc.status.CANCELLED);
  });

  test("16 concurrent calls all complete", async () => {
    const { client } = await startServer(new FakeExecutionEngine());
    const results = await Promise.all(Array.from({ length: 16 }, (_, i) => runExecute(client, validRequest(`e${i}`))));

    for (const result of results) {
      expect(result.code).toBe(grpc.status.OK);
      expect(result.events).toHaveLength(2);
    }
  });
});

describe("Cancel and GetExecutionStatus", () => {
  test("reject empty id", async () => {
    const { client } = await startServer(new FakeExecutionEngine());

    expect((await unary(client, "Cancel", {})).code).toBe(grpc.status.INVALID_ARGUMENT);
    expect((await unary(client, "GetExecutionStatus", {})).code).toBe(grpc.status.INVALID_ARGUMENT);
  });

  test("delegate to engine", async () => {
    const { client } = await startServer(new FakeExecutionEngine());
    const cancel = await unary<{ status: string }>(client, "Cancel", { execution_id: "known" });

    expect(cancel.code).toBe(grpc.status.OK);
    expect(cancel.response?.status).toBe("CANCELLATION_STATUS_CANCEL_REQUESTED");

    const status = await unary<{ status: string }>(client, "GetExecutionStatus", { execution_id: "known" });

    expect(status.response?.status).toBe("EXECUTION_STATUS_RUNNING");
  });

  test("unknown id is NOT_FOUND", async () => {
    const { client } = await startServer(new FakeExecutionEngine());

    expect((await unary(client, "Cancel", { execution_id: "nope" })).code).toBe(grpc.status.NOT_FOUND);
    expect((await unary(client, "GetExecutionStatus", { execution_id: "nope" })).code).toBe(grpc.status.NOT_FOUND);
  });

  test("unimplemented engine returns UNIMPLEMENTED, never success", async () => {
    const { client } = await startServer(new UnimplementedExecutionEngine());

    expect((await unary(client, "Cancel", { execution_id: "e1" })).code).toBe(grpc.status.UNIMPLEMENTED);
    expect((await unary(client, "GetExecutionStatus", { execution_id: "e1" })).code).toBe(grpc.status.UNIMPLEMENTED);
  });

  test("concurrent unary calls are independent", async () => {
    const { client } = await startServer(new FakeExecutionEngine());
    const ids = Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? "known" : `missing${i}`));
    const results = await Promise.all(ids.map((id) => unary(client, "GetExecutionStatus", { execution_id: id })));

    results.forEach((result, i) =>
      expect(result.code).toBe(i % 2 === 0 ? grpc.status.OK : grpc.status.NOT_FOUND),
    );
  });
});
