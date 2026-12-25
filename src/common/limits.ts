import { KIB, MIB } from "./units";

export const SUPPORTED_LANGUAGES = ["C"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export interface Limits {
  languages: readonly SupportedLanguage[];
  maxSourceBytes: number;
  maxTestCases: number;
  maxInputBytes: number;
  maxTestCaseTimeMs: number;
  maxTestCaseMemoryBytes: number;
  maxCompilationTimeMs: number;
  maxCompilationMemoryBytes: number;
  maxOutputBytes: number;
  maxParallelTestCases: number;
}

export const DEFAULT_LIMITS: Limits = {
  languages: SUPPORTED_LANGUAGES,
  maxSourceBytes: 256 * KIB,
  maxTestCases: 100,
  maxInputBytes: 256 * KIB,
  maxTestCaseTimeMs: 10_000,
  maxTestCaseMemoryBytes: 512 * MIB,
  maxCompilationTimeMs: 30_000,
  maxCompilationMemoryBytes: 1024 * MIB,
  maxOutputBytes: 16 * MIB,
  maxParallelTestCases: 4,
};
