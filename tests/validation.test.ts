import { describe, expect, test } from "bun:test";
import { DEFAULT_LIMITS, type Limits } from "../src/common/limits";
import type { ExecuteRequest } from "../src/proto";
import { validateExecuteRequest } from "../src/grpc/validation/execute-request";

const UINT64_MAX = "18446744073709551615";

const limits: Limits = {
  ...DEFAULT_LIMITS,
  maxSourceBytes: 100,
  maxTestCases: 3,
  maxInputBytes: 50,
  maxTestCaseTimeMs: 2000,
  maxTestCaseMemoryBytes: 1000,
  maxCompilationTimeMs: 5000,
  maxCompilationMemoryBytes: 4000,
  maxOutputBytes: 300,
  maxParallelTestCases: 2,
};

const valid = (): ExecuteRequest => ({
  execution_id: "e1",
  language: "C",
  harness: "",
  source_code: "int main() {}",
  test_cases: [{ testcase_id: "t1", input: "1 2", time_limit_ms: "1000", memory_limit_bytes: "500" }],
  compilation_limits: { time_limit_ms: "3000", memory_limit_bytes: "2000" },
  max_output_bytes: "100",
  max_parallel_test_cases: 1,
});

function errorOf(request: ExecuteRequest, customLimits: Limits = limits): string | null {
  const result = validateExecuteRequest(request, customLimits);

  return result.ok ? null : result.error;
}

function withTestCase(patch: Partial<ExecuteRequest["test_cases"][number]>): ExecuteRequest {
  const request = valid();

  request.test_cases = [{ ...request.test_cases[0]!, ...patch }];

  return request;
}

function withCompilation(patch: Partial<NonNullable<ExecuteRequest["compilation_limits"]>>): ExecuteRequest {
  const request = valid();

  request.compilation_limits = { ...request.compilation_limits!, ...patch };

  return request;
}

describe("validateExecuteRequest: result", () => {
  test("accepts a valid request and returns it normalized", () => {
    const result = validateExecuteRequest(valid(), limits);

    expect(result).toEqual({
      ok: true,
      request: {
        executionId: "e1",
        language: "C",
        sourceCode: "int main() {}",
        harness: null,
        testCases: [{ id: "t1", input: "1 2", timeLimitMs: 1000, memoryLimitBytes: 500 }],
        compilation: { timeLimitMs: 3000, memoryLimitBytes: 2000 },
        maxOutputBytes: 100,
        maxParallelTestCases: 1,
      },
    });
  });
});

describe("validateExecuteRequest: identifiers and required fields", () => {
  test("rejects empty required fields", () => {
    for (const patch of [{ execution_id: "" }, { language: "" }, { source_code: "" }, { test_cases: [] }]) {
      expect(errorOf({ ...valid(), ...patch })).not.toBeNull();
    }
  });

  test("execution_id: 128 characters passes, 129 fails", () => {
    expect(errorOf({ ...valid(), execution_id: "x".repeat(128) })).toBeNull();
    expect(errorOf({ ...valid(), execution_id: "x".repeat(129) })).toBe("execution_id is too long");
  });

  test("testcase_id: empty, too long and duplicate fail", () => {
    const duplicate = valid();

    duplicate.test_cases.push({ ...duplicate.test_cases[0]! });

    expect(errorOf(withTestCase({ testcase_id: "" }))).toContain("testcase_id must not be empty");
    expect(errorOf(withTestCase({ testcase_id: "x".repeat(129) }))).toContain("testcase_id is too long");
    expect(errorOf(duplicate)).toBe("duplicate testcase_id: t1");
  });

  test("compilation_limits is required", () => {
    expect(errorOf({ ...valid(), compilation_limits: null })).toBe("compilation_limits is required");
  });
});

describe("validateExecuteRequest: language allowlist", () => {
  test("unknown language fails", () => {
    expect(errorOf({ ...valid(), language: "cobol-9000" })).toBe("unsupported language: cobol-9000");
  });

  test("supported language outside the configured allowlist fails", () => {
    expect(errorOf(valid(), { ...limits, languages: [] })).toBe("unsupported language: C");
  });

  test("language match is exact", () => {
    expect(errorOf({ ...valid(), language: "c" })).not.toBeNull();
    expect(errorOf({ ...valid(), language: "C " })).not.toBeNull();
  });
});

describe("validateExecuteRequest: sizes", () => {
  test("source_code: cap passes, cap + 1 fails", () => {
    expect(errorOf({ ...valid(), source_code: "x".repeat(100) })).toBeNull();
    expect(errorOf({ ...valid(), source_code: "x".repeat(101) })).toBe("source_code must be at most 100 bytes");
  });

  test("harness: empty means none, cap passes, cap + 1 fails", () => {
    const harnessOf = (harness: string) => {
      const result = validateExecuteRequest({ ...valid(), harness }, limits);

      return result.ok ? result.request.harness : result.error;
    };

    expect(harnessOf("")).toBeNull();
    expect(harnessOf("x".repeat(100))).toBe("x".repeat(100));
    expect(harnessOf("x".repeat(101))).toBe("harness must be at most 100 bytes");
  });

  test("source_code is measured in UTF-8 bytes, not characters", () => {
    // "é" is 2 bytes in UTF-8.
    expect(errorOf({ ...valid(), source_code: "é".repeat(50) })).toBeNull();
    expect(errorOf({ ...valid(), source_code: "é".repeat(51) })).not.toBeNull();
  });

  test("input: cap passes, cap + 1 fails; empty input is allowed", () => {
    expect(errorOf(withTestCase({ input: "" }))).toBeNull();
    expect(errorOf(withTestCase({ input: "x".repeat(50) }))).toBeNull();
    expect(errorOf(withTestCase({ input: "x".repeat(51) }))).toBe("test_cases[0].input must be at most 50 bytes");
  });

  test("test case count: cap passes, cap + 1 fails", () => {
    const testCases = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ ...valid().test_cases[0]!, testcase_id: `t${i}` }));

    expect(errorOf({ ...valid(), test_cases: testCases(3) })).toBeNull();
    expect(errorOf({ ...valid(), test_cases: testCases(4) })).toBe("at most 3 test cases are allowed");
  });
});

describe("validateExecuteRequest: resource limits (uint64)", () => {
  const cases: Array<{ field: string; cap: number; build: (value: string) => ExecuteRequest }> = [
    { field: "test_cases[0].time_limit_ms", cap: 2000, build: (v) => withTestCase({ time_limit_ms: v }) },
    { field: "test_cases[0].memory_limit_bytes", cap: 1000, build: (v) => withTestCase({ memory_limit_bytes: v }) },
    { field: "compilation_limits.time_limit_ms", cap: 5000, build: (v) => withCompilation({ time_limit_ms: v }) },
    {
      field: "compilation_limits.memory_limit_bytes",
      cap: 4000,
      build: (v) => withCompilation({ memory_limit_bytes: v }),
    },
    { field: "max_output_bytes", cap: 300, build: (v) => ({ ...valid(), max_output_bytes: v }) },
  ];

  for (const { field, cap, build } of cases) {
    test(`${field}: 1 and cap pass; 0, cap + 1 and uint64 max fail`, () => {
      expect(errorOf(build("1"))).toBeNull();
      expect(errorOf(build(String(cap)))).toBeNull();
      expect(errorOf(build("0"))).toBe(`${field} must be greater than 0`);
      expect(errorOf(build(String(cap + 1)))).toBe(`${field} must be at most ${cap}`);
      expect(errorOf(build(UINT64_MAX))).toBe(`${field} must be at most ${cap}`);
    });
  }

  test("values above Number.MAX_SAFE_INTEGER do not round down into range", () => {
    // 2^53 + 1 rounds to 2^53 as a JS number.
    const bigLimits = { ...limits, maxOutputBytes: Number.MAX_SAFE_INTEGER };

    expect(errorOf({ ...valid(), max_output_bytes: "9007199254740993" }, bigLimits)).not.toBeNull();
    expect(errorOf({ ...valid(), max_output_bytes: String(Number.MAX_SAFE_INTEGER) }, bigLimits)).toBeNull();
  });

  test("non-numeric wire value fails cleanly", () => {
    expect(errorOf({ ...valid(), max_output_bytes: "12abc" })).toBe("max_output_bytes must be an unsigned integer");
  });
});

describe("validateExecuteRequest: parallelism is clamped, not rejected", () => {
  const parallelOf = (value: number) => {
    const result = validateExecuteRequest({ ...valid(), max_parallel_test_cases: value }, limits);

    return result.ok ? result.request.maxParallelTestCases : result.error;
  };

  test("0 becomes 1", () => {
    expect(parallelOf(0)).toBe(1);
  });

  test("values within the cap are kept", () => {
    expect(parallelOf(1)).toBe(1);
    expect(parallelOf(2)).toBe(2);
  });

  test("values above the cap are clamped to it", () => {
    expect(parallelOf(3)).toBe(2);
    expect(parallelOf(4294967295)).toBe(2);
  });
});
