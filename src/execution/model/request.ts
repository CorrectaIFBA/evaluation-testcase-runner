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
  /** Unidade de tradução C ligada a sourceCode (em geral contém main), ou null se o código for um programa completo. */
  harness: string | null;
  testCases: ValidatedTestCase[];
  compilation: { timeLimitMs: number; memoryLimitBytes: number };
  maxOutputBytes: number;
  maxParallelTestCases: number;
}
