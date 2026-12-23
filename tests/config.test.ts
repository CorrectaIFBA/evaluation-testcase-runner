import { describe, expect, test } from "bun:test";
import { listenAddress, loadConfig } from "../src/common/config";
import { DEFAULT_LIMITS } from "../src/common/limits";
import { maxReceiveMessageBytes } from "../src/grpc/server/message-size";

describe("loadConfig", () => {
  test("defaults", () => {
    const config = loadConfig({});

    expect(listenAddress(config)).toBe("0.0.0.0:50051");
    expect(config.logLevel).toBe("info");
    expect(config.maxExecutions).toBe(4);
  });

  test("RUNNER_MAX_EXECUTIONS overrides and rejects 0", () => {
    expect(loadConfig({ RUNNER_MAX_EXECUTIONS: "8" }).maxExecutions).toBe(8);
    expect(() => loadConfig({ RUNNER_MAX_EXECUTIONS: "0" })).toThrow(/RUNNER_MAX_EXECUTIONS/);
  });

  test("overrides", () => {
    const config = loadConfig({ RUNNER_HOST: "127.0.0.1", RUNNER_PORT: "6000", RUNNER_LOG_LEVEL: "debug" });

    expect(listenAddress(config)).toBe("127.0.0.1:6000");
    expect(config.logLevel).toBe("debug");
  });

  test("rejects bad port", () => {
    for (const port of ["abc", "70000", "0", "12x"]) {
      expect(() => loadConfig({ RUNNER_PORT: port })).toThrow();
    }
  });

  test("rejects bad log level", () => {
    expect(() => loadConfig({ RUNNER_LOG_LEVEL: "loud" })).toThrow();
  });

  test("isolate box size defaults to 256 MiB and rejects less than 1 MiB", () => {
    expect(loadConfig({}).sandbox.boxBytes).toBe(256 * 1024 * 1024);
    expect(loadConfig({ RUNNER_ISOLATE_BOX_BYTES: "1048576" }).sandbox.boxBytes).toBe(1048576);
    expect(() => loadConfig({ RUNNER_ISOLATE_BOX_BYTES: "1048575" })).toThrow(/RUNNER_ISOLATE_BOX_BYTES/);
  });
});

describe("limits", () => {
  test("defaults", () => {
    expect(loadConfig({}).limits).toEqual(DEFAULT_LIMITS);
  });

  test("env overrides numeric limits", () => {
    const limits = loadConfig({ RUNNER_MAX_SOURCE_BYTES: "2048", RUNNER_MAX_PARALLEL_TEST_CASES: "8" }).limits;

    expect(limits.maxSourceBytes).toBe(2048);
    expect(limits.maxParallelTestCases).toBe(8);
    expect(limits.maxTestCases).toBe(DEFAULT_LIMITS.maxTestCases);
  });

  test("rejects zero, negative, non-integer and unsafe limits", () => {
    for (const raw of ["0", "-1", "1.5", "abc", "9007199254740993"]) {
      expect(() => loadConfig({ RUNNER_MAX_OUTPUT_BYTES: raw })).toThrow(/RUNNER_MAX_OUTPUT_BYTES/);
    }
  });

  test("RUNNER_LANGUAGES may narrow the allowlist but not add to it", () => {
    expect(loadConfig({ RUNNER_LANGUAGES: "C" }).limits.languages).toEqual(["C"]);
    expect(() => loadConfig({ RUNNER_LANGUAGES: "C,python" })).toThrow(/RUNNER_LANGUAGES/);
  });

  test("message cap covers the largest valid request", () => {
    const largest = 2 * DEFAULT_LIMITS.maxSourceBytes + DEFAULT_LIMITS.maxTestCases * DEFAULT_LIMITS.maxInputBytes;

    expect(maxReceiveMessageBytes(DEFAULT_LIMITS)).toBeGreaterThan(largest);
  });
});
