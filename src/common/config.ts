import { z } from "zod";
import { DEFAULT_LIMITS, SUPPORTED_LANGUAGES, type Limits } from "./limits";
import { MIB } from "./units";

export const LOG_LEVELS = ["trace", "debug", "info", "warning", "error", "critical", "off"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const SANDBOX_KINDS = ["isolate", "local"] as const;

export interface SandboxConfig {
  kind: (typeof SANDBOX_KINDS)[number];
  slots: number;
  isolatePath: string;
  auditPath: string;
  firstBoxId: number;
  boxBytes: number;
}

export interface Config {
  host: string;
  port: number;
  logLevel: LogLevel;
  /** Execuções simultâneas; a excedente é recusada com RESOURCE_EXHAUSTED em vez de esperar. */
  maxExecutions: number;
  limits: Limits;
  sandbox: SandboxConfig;
}

export type Environment = Record<string, string | undefined>;

/** Trata a variável vazia como ausente, para que o valor padrão se aplique. */
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === "" ? undefined : value), schema);

/** Aceita um inteiro decimal entre `min` e `max`. */
const integer = (min: number, max: number) =>
  z.string().regex(/^\d+$/, "must be a decimal integer").transform(Number).pipe(z.number().min(min).max(max));

/** Aceita um limite inteiro positivo, com `fallback` como padrão. */
const limit = (fallback: number) => optional(integer(1, Number.MAX_SAFE_INTEGER).default(fallback));

const languages = z
  .string()
  .transform((list) => list.split(",").map((language) => language.trim()))
  .pipe(z.array(z.enum(SUPPORTED_LANGUAGES)).min(1));

const EnvSchema = z.object({
  RUNNER_HOST: optional(z.string().default("0.0.0.0")),
  RUNNER_PORT: optional(integer(1, 65535).default(50051)),
  RUNNER_LOG_LEVEL: optional(z.enum(LOG_LEVELS).default("info")),
  RUNNER_MAX_EXECUTIONS: optional(integer(1, 1000).default(4)),
  RUNNER_LANGUAGES: optional(languages.default([...DEFAULT_LIMITS.languages])),
  RUNNER_MAX_SOURCE_BYTES: limit(DEFAULT_LIMITS.maxSourceBytes),
  RUNNER_MAX_TEST_CASES: limit(DEFAULT_LIMITS.maxTestCases),
  RUNNER_MAX_INPUT_BYTES: limit(DEFAULT_LIMITS.maxInputBytes),
  RUNNER_MAX_TEST_CASE_TIME_MS: limit(DEFAULT_LIMITS.maxTestCaseTimeMs),
  RUNNER_MAX_TEST_CASE_MEMORY_BYTES: limit(DEFAULT_LIMITS.maxTestCaseMemoryBytes),
  RUNNER_MAX_COMPILATION_TIME_MS: limit(DEFAULT_LIMITS.maxCompilationTimeMs),
  RUNNER_MAX_COMPILATION_MEMORY_BYTES: limit(DEFAULT_LIMITS.maxCompilationMemoryBytes),
  RUNNER_MAX_OUTPUT_BYTES: limit(DEFAULT_LIMITS.maxOutputBytes),
  RUNNER_MAX_PARALLEL_TEST_CASES: limit(DEFAULT_LIMITS.maxParallelTestCases),
  RUNNER_SANDBOX: optional(z.enum(SANDBOX_KINDS).default("isolate")),
  RUNNER_SANDBOX_SLOTS: optional(integer(1, 1000).default(4)),
  RUNNER_ISOLATE_PATH: optional(z.string().default("isolate")),
  RUNNER_AUDIT_PATH: optional(z.string().default("runner-audit")),
  RUNNER_ISOLATE_FIRST_BOX_ID: optional(integer(0, 999).default(0)),
  RUNNER_ISOLATE_BOX_BYTES: optional(integer(MIB, Number.MAX_SAFE_INTEGER).default(256 * MIB)),
});

/** Retorna o endereço de escuta no formato `host:porta`. */
export function listenAddress(config: Config): string {
  return `${config.host}:${config.port}`;
}

/** Lê e valida a configuração do ambiente; lança erro listando as variáveis inválidas. */
export function loadConfig(env: Environment = process.env): Config {
  const parsed = EnvSchema.safeParse(env);

  if (!parsed.success) throw new Error(`invalid configuration:\n${z.prettifyError(parsed.error)}`);

  const vars = parsed.data;

  return {
    host: vars.RUNNER_HOST,
    port: vars.RUNNER_PORT,
    logLevel: vars.RUNNER_LOG_LEVEL,
    maxExecutions: vars.RUNNER_MAX_EXECUTIONS,
    limits: {
      languages: vars.RUNNER_LANGUAGES,
      maxSourceBytes: vars.RUNNER_MAX_SOURCE_BYTES,
      maxTestCases: vars.RUNNER_MAX_TEST_CASES,
      maxInputBytes: vars.RUNNER_MAX_INPUT_BYTES,
      maxTestCaseTimeMs: vars.RUNNER_MAX_TEST_CASE_TIME_MS,
      maxTestCaseMemoryBytes: vars.RUNNER_MAX_TEST_CASE_MEMORY_BYTES,
      maxCompilationTimeMs: vars.RUNNER_MAX_COMPILATION_TIME_MS,
      maxCompilationMemoryBytes: vars.RUNNER_MAX_COMPILATION_MEMORY_BYTES,
      maxOutputBytes: vars.RUNNER_MAX_OUTPUT_BYTES,
      maxParallelTestCases: vars.RUNNER_MAX_PARALLEL_TEST_CASES,
    },
    sandbox: {
      kind: vars.RUNNER_SANDBOX,
      slots: vars.RUNNER_SANDBOX_SLOTS,
      isolatePath: vars.RUNNER_ISOLATE_PATH,
      auditPath: vars.RUNNER_AUDIT_PATH,
      firstBoxId: vars.RUNNER_ISOLATE_FIRST_BOX_ID,
      boxBytes: vars.RUNNER_ISOLATE_BOX_BYTES,
    },
  };
}
