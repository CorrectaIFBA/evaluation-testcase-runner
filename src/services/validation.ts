import type { Limits, SupportedLanguage } from "../common/config";
import type { ValidatedRequest, ValidatedTestCase } from "../execution/request";
import type { ExecuteRequest } from "../proto";

const MAX_ID_LENGTH = 128;

export type ValidationResult = { ok: true; request: ValidatedRequest } | { ok: false; error: string };

/** Thrown by the checks below; caught only by validateExecuteRequest. */
class ValidationFailure extends Error {}

function fail(message: string): never {
  throw new ValidationFailure(message);
}

/** Returns an error message, or null when valid. */
export function validateExecutionId(id: string): string | null {
  if (id.length === 0) return "execution_id must not be empty";
  if (id.length > MAX_ID_LENGTH) return "execution_id is too long";

  return null;
}

/**
 * Parses a uint64 wire value (a decimal string after decoding) and checks it is in 1..max.
 * BigInt keeps values above Number.MAX_SAFE_INTEGER exact until they are rejected; every
 * cap is a safe integer, so the converted result is exact too.
 */
function parseLimit(field: string, raw: string | number, max: number): number {
  const text = String(raw);

  if (!/^\d+$/.test(text)) fail(`${field} must be an unsigned integer`);

  const value = BigInt(text);

  if (value === 0n) fail(`${field} must be greater than 0`);
  if (value > BigInt(max)) fail(`${field} must be at most ${max}`);

  return Number(value);
}

function checkMaxBytes(field: string, text: string, max: number): void {
  if (Buffer.byteLength(text, "utf8") > max) fail(`${field} must be at most ${max} bytes`);
}

function parseLanguage(language: string, limits: Limits): SupportedLanguage {
  if (!language) fail("language must not be empty");

  const allowed = limits.languages.find((candidate) => candidate === language);

  if (!allowed) fail(`unsupported language: ${language}`);

  return allowed;
}

function parseTestCases(request: ExecuteRequest, limits: Limits): ValidatedTestCase[] {
  const testCases = request.test_cases;

  if (testCases.length === 0) fail("at least one test case is required");
  if (testCases.length > limits.maxTestCases) fail(`at most ${limits.maxTestCases} test cases are allowed`);

  const seen = new Set<string>();

  return testCases.map((testCase, index) => {
    const id = testCase.testcase_id;
    const field = `test_cases[${index}]`;

    if (!id) fail(`${field}.testcase_id must not be empty`);
    if (id.length > MAX_ID_LENGTH) fail(`${field}.testcase_id is too long`);
    if (seen.has(id)) fail(`duplicate testcase_id: ${id}`);

    seen.add(id);
    checkMaxBytes(`${field}.input`, testCase.input, limits.maxInputBytes);

    return {
      id,
      input: testCase.input,
      timeLimitMs: parseLimit(`${field}.time_limit_ms`, testCase.time_limit_ms, limits.maxTestCaseTimeMs),
      memoryLimitBytes: parseLimit(
        `${field}.memory_limit_bytes`,
        testCase.memory_limit_bytes,
        limits.maxTestCaseMemoryBytes,
      ),
    };
  });
}

function parseRequest(request: ExecuteRequest, limits: Limits): ValidatedRequest {
  const idError = validateExecutionId(request.execution_id);

  if (idError) fail(idError);

  const language = parseLanguage(request.language, limits);

  if (!request.source_code) fail("source_code must not be empty");

  checkMaxBytes("source_code", request.source_code, limits.maxSourceBytes);

  const testCases = parseTestCases(request, limits);
  const compilation = request.compilation_limits;

  if (!compilation) fail("compilation_limits is required");

  // Parallelism only affects speed, not results: clamp it instead of rejecting. 0 means 1.
  const parallel = Math.min(Math.max(request.max_parallel_test_cases, 1), limits.maxParallelTestCases);

  return {
    executionId: request.execution_id,
    language,
    sourceCode: request.source_code,
    testCases,
    compilation: {
      timeLimitMs: parseLimit("compilation_limits.time_limit_ms", compilation.time_limit_ms, limits.maxCompilationTimeMs),
      memoryLimitBytes: parseLimit(
        "compilation_limits.memory_limit_bytes",
        compilation.memory_limit_bytes,
        limits.maxCompilationMemoryBytes,
      ),
    },
    maxOutputBytes: parseLimit("max_output_bytes", request.max_output_bytes, limits.maxOutputBytes),
    maxParallelTestCases: parallel,
  };
}

/**
 * Validates a decoded ExecuteRequest against the Runner's limits and normalizes it.
 * Resource limits above a cap are rejected so grading never runs under different limits
 * than the ones the teacher configured.
 */
export function validateExecuteRequest(request: ExecuteRequest, limits: Limits): ValidationResult {
  try {
    return { ok: true, request: parseRequest(request, limits) };
  } catch (error) {
    if (error instanceof ValidationFailure) return { ok: false, error: error.message };

    throw error;
  }
}
