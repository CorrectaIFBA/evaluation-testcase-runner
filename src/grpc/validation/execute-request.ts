import type { Limits } from "../../common";
import type { ValidatedRequest } from "../../execution";
import type { ExecuteRequest } from "../../proto";
import { fail, ValidationFailure } from "./failure";
import { checkMaxBytes, clampParallelism, parseLanguage, parseLimit } from "./fields";
import { validateExecutionId } from "./identifiers";
import { parseTestCases } from "./test-cases";

export type ValidationResult = { ok: true; request: ValidatedRequest } | { ok: false; error: string };

type CompilationLimits = NonNullable<ExecuteRequest["compilation_limits"]>;

/** Valida os limites de compilação, que são obrigatórios. */
function parseCompilation(compilation: CompilationLimits | null, limits: Limits): ValidatedRequest["compilation"] {
  if (!compilation) fail("compilation_limits is required");

  return {
    timeLimitMs: parseLimit("compilation_limits.time_limit_ms", compilation.time_limit_ms, limits.maxCompilationTimeMs),
    memoryLimitBytes: parseLimit(
      "compilation_limits.memory_limit_bytes",
      compilation.memory_limit_bytes,
      limits.maxCompilationMemoryBytes,
    ),
  };
}

/** Valida o código-fonte, que não pode ser vazio. */
function parseSourceCode(sourceCode: string, limits: Limits): string {
  if (!sourceCode) fail("source_code must not be empty");

  checkMaxBytes("source_code", sourceCode, limits.maxSourceBytes);

  return sourceCode;
}

/** Valida o harness opcional; vazio equivale a `null`. */
function parseHarness(harness: string, limits: Limits): string | null {
  if (!harness) return null;

  checkMaxBytes("harness", harness, limits.maxSourceBytes);

  return harness;
}

/** Valida todos os campos e monta a requisição do motor; lança `ValidationFailure` no primeiro erro. */
function parseRequest(request: ExecuteRequest, limits: Limits): ValidatedRequest {
  const idError = validateExecutionId(request.execution_id);

  if (idError) fail(idError);

  return {
    executionId: request.execution_id,
    language: parseLanguage(request.language, limits),
    sourceCode: parseSourceCode(request.source_code, limits),
    harness: parseHarness(request.harness, limits),
    testCases: parseTestCases(request.test_cases, limits),
    compilation: parseCompilation(request.compilation_limits, limits),
    maxOutputBytes: parseLimit("max_output_bytes", request.max_output_bytes, limits.maxOutputBytes),
    maxParallelTestCases: clampParallelism(request.max_parallel_test_cases, limits),
  };
}

/** Valida a requisição contra os limites do Runner e retorna a versão validada ou a mensagem de erro. */
export function validateExecuteRequest(request: ExecuteRequest, limits: Limits): ValidationResult {
  try {
    return { ok: true, request: parseRequest(request, limits) };
  } catch (error) {
    if (error instanceof ValidationFailure) return { ok: false, error: error.message };

    throw error;
  }
}
