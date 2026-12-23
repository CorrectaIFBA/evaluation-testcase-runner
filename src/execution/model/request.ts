import type { SupportedLanguage } from "../../common";

export interface ValidatedTestCase {
  id: string;
  input: string;
  timeLimitMs: number;
  memoryLimitBytes: number;
}

export interface ValidatedRequest {
  executionId: string;
  language: SupportedLanguage;
  sourceCode: string;
  /** C translation unit linked with sourceCode (usually holds main), or null when the source is a full program. */
  harness: string | null;
  testCases: ValidatedTestCase[];
  compilation: { timeLimitMs: number; memoryLimitBytes: number };
  maxOutputBytes: number;
  maxParallelTestCases: number;
}
