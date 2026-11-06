export const LOG_LEVELS = ["trace", "debug", "info", "warning", "error", "critical", "off"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Languages this Runner build knows how to handle. RUNNER_LANGUAGES may only narrow this list. */
export const SUPPORTED_LANGUAGES = ["cpp"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

/**
 * Runner-owned limits applied to every ExecuteRequest. Resource limits above a cap are rejected;
 * max_parallel_test_cases is a performance hint and is clamped to maxParallelTestCases instead.
 */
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

type NumericLimit = Exclude<keyof Limits, "languages">;

const KIB = 1024;
const MIB = 1024 * KIB;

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

/** Environment variable for each numeric limit. */
const LIMIT_ENV: Record<NumericLimit, string> = {
  maxSourceBytes: "RUNNER_MAX_SOURCE_BYTES",
  maxTestCases: "RUNNER_MAX_TEST_CASES",
  maxInputBytes: "RUNNER_MAX_INPUT_BYTES",
  maxTestCaseTimeMs: "RUNNER_MAX_TEST_CASE_TIME_MS",
  maxTestCaseMemoryBytes: "RUNNER_MAX_TEST_CASE_MEMORY_BYTES",
  maxCompilationTimeMs: "RUNNER_MAX_COMPILATION_TIME_MS",
  maxCompilationMemoryBytes: "RUNNER_MAX_COMPILATION_MEMORY_BYTES",
  maxOutputBytes: "RUNNER_MAX_OUTPUT_BYTES",
  maxParallelTestCases: "RUNNER_MAX_PARALLEL_TEST_CASES",
};

/** Bytes of protobuf framing allowed per test case (testcase_id, tags, numeric fields). */
const TEST_CASE_OVERHEAD_BYTES = 512;

/** Headroom on top of the largest valid request, for the remaining fields and framing. */
const MESSAGE_HEADROOM_BYTES = 64 * KIB;

export interface Config {
  host: string;
  port: number;
  logLevel: LogLevel;
  limits: Limits;
}

export type Environment = Record<string, string | undefined>;

export function listenAddress(config: Config): string {
  return `${config.host}:${config.port}`;
}

/**
 * Largest gRPC message the server accepts: the biggest request the limits allow, plus headroom.
 * Bigger messages fail at the transport layer before they are decoded into memory.
 */
export function maxReceiveMessageBytes(limits: Limits): number {
  const testCases = limits.maxTestCases * (limits.maxInputBytes + TEST_CASE_OVERHEAD_BYTES);

  return limits.maxSourceBytes + testCases + MESSAGE_HEADROOM_BYTES;
}

function parsePositiveInteger(name: string, raw: string): number {
  const value = Number(raw);

  if (!/^\d+$/.test(raw) || value < 1 || !Number.isSafeInteger(value)) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }

  return value;
}

function loadLimits(env: Environment): Limits {
  const limits: Limits = { ...DEFAULT_LIMITS };

  for (const [key, name] of Object.entries(LIMIT_ENV) as [NumericLimit, string][]) {
    const raw = env[name];

    if (raw) limits[key] = parsePositiveInteger(name, raw);
  }

  if (env.RUNNER_LANGUAGES) {
    const languages = env.RUNNER_LANGUAGES.split(",").map((language) => language.trim());

    for (const language of languages) {
      if (!SUPPORTED_LANGUAGES.includes(language as SupportedLanguage)) {
        throw new Error(`RUNNER_LANGUAGES contains an unsupported language: "${language}"`);
      }
    }

    limits.languages = languages as SupportedLanguage[];
  }

  return limits;
}

/** Reads RUNNER_HOST, RUNNER_PORT, RUNNER_LOG_LEVEL, RUNNER_LANGUAGES, RUNNER_MAX_*. Throws on invalid values. */
export function loadConfig(env: Environment = process.env): Config {
  const config: Config = { host: "0.0.0.0", port: 50051, logLevel: "info", limits: loadLimits(env) };

  if (env.RUNNER_HOST) config.host = env.RUNNER_HOST;

  if (env.RUNNER_PORT) {
    const port = Number(env.RUNNER_PORT);

    if (!/^\d+$/.test(env.RUNNER_PORT) || port < 1 || port > 65535) {
      throw new Error(`RUNNER_PORT must be an integer in 1..65535, got "${env.RUNNER_PORT}"`);
    }

    config.port = port;
  }

  if (env.RUNNER_LOG_LEVEL) {
    const level = env.RUNNER_LOG_LEVEL as LogLevel;

    if (!LOG_LEVELS.includes(level)) {
      throw new Error(`RUNNER_LOG_LEVEL is not a valid level: "${env.RUNNER_LOG_LEVEL}"`);
    }

    config.logLevel = level;
  }

  return config;
}
