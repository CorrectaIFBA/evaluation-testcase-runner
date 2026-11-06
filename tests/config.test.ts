import { describe, expect, test } from "bun:test";
import { DEFAULT_LIMITS, listenAddress, loadConfig, maxReceiveMessageBytes } from "../src/common/config";

describe("loadConfig", () => {
  test("defaults", () => {
    const config = loadConfig({});

    expect(listenAddress(config)).toBe("0.0.0.0:50051");
    expect(config.logLevel).toBe("info");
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
    expect(loadConfig({ RUNNER_LANGUAGES: "cpp" }).limits.languages).toEqual(["cpp"]);
    expect(() => loadConfig({ RUNNER_LANGUAGES: "cpp,python" })).toThrow(/python/);
  });

  test("message cap covers the largest valid request", () => {
    const largest = DEFAULT_LIMITS.maxSourceBytes + DEFAULT_LIMITS.maxTestCases * DEFAULT_LIMITS.maxInputBytes;

    expect(maxReceiveMessageBytes(DEFAULT_LIMITS)).toBeGreaterThan(largest);
  });
});
