import { join } from "node:path";
import { MIB } from "../../common";
import type { Sandbox, SandboxResult } from "../../sandbox";

export const BINARY_FILE = "program";

const SOURCE_FILE = "source.c";
const HARNESS_FILE = "harness.c";
const GCC = "/usr/bin/gcc";
const COMMAND_NOT_FOUND = 127;
const MAX_BINARY_BYTES = 64 * MIB;
const MAX_COMPILER_PROCESSES = 16;

export interface CompilationLimits {
  timeLimitMs: number;
  memoryLimitBytes: number;
  maxOutputBytes: number;
}

export interface CompilationSources {
  sourceCode: string;
  /** Unidade de tradução separada, ligada ao código, ou null se o código for um programa completo. */
  harness: string | null;
}

export interface CompilationResult {
  success: boolean;
  output: string;
}

const NOTES: Partial<Record<SandboxResult["termination"], string>> = {
  time_limit: "compilation time limit exceeded",
  memory_limit: "compilation memory limit exceeded",
  output_limit: "[output truncated]",
};

/** Grava os códigos no diretório de trabalho e retorna os nomes dos arquivos a compilar. */
async function writeSources(workDir: string, { sourceCode, harness }: CompilationSources): Promise<string[]> {
  await Bun.write(join(workDir, SOURCE_FILE), sourceCode);

  if (harness === null) return [SOURCE_FILE];

  await Bun.write(join(workDir, HARNESS_FILE), harness);

  return [SOURCE_FILE, HARNESS_FILE];
}

/** Junta os diagnósticos do compilador e, se um limite foi excedido, a nota que explica o motivo. */
function toCompilationResult(result: SandboxResult): CompilationResult {
  const diagnostics = new TextDecoder().decode(Buffer.concat([result.stdout, result.stderr]));
  const note = NOTES[result.termination];

  return {
    success: result.termination === "normal" && result.exitCode === 0,
    output: note ? `${diagnostics}\n${note}`.trim() : diagnostics,
  };
}

/**
 * Compila o código C no sandbox e deixa o binário em `workDir`.
 * Um erro de compilação é um resultado; só lança erro se o gcc não estiver disponível ou o sandbox falhar.
 */
export async function compileC(
  sandbox: Sandbox,
  sources: CompilationSources,
  workDir: string,
  limits: CompilationLimits,
  signal: AbortSignal,
): Promise<CompilationResult> {
  const files = await writeSources(workDir, sources);
  const result = await sandbox.run({
    command: [GCC, "-std=gnu17", "-O2", "-pipe", "-o", BINARY_FILE, ...files, "-lm"],
    workDir,
    inputs: files,
    outputs: [BINARY_FILE],
    stdin: "",
    limits: { ...limits, maxFileBytes: MAX_BINARY_BYTES, maxProcesses: MAX_COMPILER_PROCESSES },
    signal,
  });

  if (result.exitCode === COMMAND_NOT_FOUND) throw new Error(`${GCC} is not available`);

  return toCompilationResult(result);
}
