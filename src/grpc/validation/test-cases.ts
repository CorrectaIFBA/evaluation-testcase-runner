import type { Limits } from "../../common";
import type { ValidatedTestCase } from "../../execution";
import type { ExecuteRequest } from "../../proto";
import { fail } from "./failure";
import { checkMaxBytes, parseLimit } from "./fields";
import { validateTestCaseId } from "./identifiers";

type TestCase = ExecuteRequest["test_cases"][number];

/** Valida um caso de teste; `field` identifica sua posição nas mensagens de erro. */
function parseTestCase(testCase: TestCase, field: string, limits: Limits): ValidatedTestCase {
  const idError = validateTestCaseId(field, testCase.testcase_id);

  if (idError) fail(idError);

  checkMaxBytes(`${field}.input`, testCase.input, limits.maxInputBytes);

  return {
    id: testCase.testcase_id,
    input: testCase.input,
    timeLimitMs: parseLimit(`${field}.time_limit_ms`, testCase.time_limit_ms, limits.maxTestCaseTimeMs),
    memoryLimitBytes: parseLimit(`${field}.memory_limit_bytes`, testCase.memory_limit_bytes, limits.maxTestCaseMemoryBytes),
  };
}

/** Valida a lista de casos de teste: quantidade, conteúdo e ids únicos. */
export function parseTestCases(testCases: TestCase[], limits: Limits): ValidatedTestCase[] {
  if (testCases.length === 0) fail("at least one test case is required");
  if (testCases.length > limits.maxTestCases) fail(`at most ${limits.maxTestCases} test cases are allowed`);

  const seen = new Set<string>();

  return testCases.map((testCase, index) => {
    const parsed = parseTestCase(testCase, `test_cases[${index}]`, limits);

    if (seen.has(parsed.id)) fail(`duplicate testcase_id: ${parsed.id}`);

    seen.add(parsed.id);

    return parsed;
  });
}
