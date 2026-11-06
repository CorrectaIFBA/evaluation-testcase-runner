import type { SupportedLanguage } from "../common/config";

/** A test case that passed validation. All numbers are within the Runner's limits. */
export interface ValidatedTestCase {
  id: string;
  input: string;
  timeLimitMs: number;
  memoryLimitBytes: number;
}

/**
 * An ExecuteRequest that passed validation and normalization. Engines only accept this type,
 * so unvalidated wire input can never reach them.
 */
export interface ValidatedRequest {
  executionId: string;
  language: SupportedLanguage;
  sourceCode: string;
  testCases: ValidatedTestCase[];
  compilation: { timeLimitMs: number; memoryLimitBytes: number };
  maxOutputBytes: number;
  /** Already clamped to the Runner's cap; at least 1. */
  maxParallelTestCases: number;
}
