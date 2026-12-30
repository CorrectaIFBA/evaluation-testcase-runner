import { join } from "node:path";
import { log, MIB } from "../../common";
import type { Sandbox, SandboxResult } from "../../sandbox";

export const BINARY_FILE = "program";

const SOURCE_FILE = "source.c";
const HARNESS_FILE = "harness.c";
const SOURCE_OBJECT = "source.o";
const HARNESS_OBJECT = "harness.o";
const GCC = "/usr/bin/gcc";
const COMMAND_NOT_FOUND = 127;
const MAX_BINARY_BYTES = 64 * MIB;
const MAX_COMPILER_PROCESSES = 16;
const COMPILER_FLAGS = ["-std=gnu17", "-O2", "-pipe"];
const HARNESS_ERROR = "the question harness could not be compiled";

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
 * Com harness, cada unidade é compilada em uma caixa própria: o código do aluno não pode ler o harness
 * durante a compilação (`#include "harness.c"`, `.incbin`).
 * Um erro de compilação é um resultado; só lança erro se o gcc não estiver disponível ou o sandbox falhar.
 */
export async function compileC(
  sandbox: Sandbox,
  { sourceCode, harness }: CompilationSources,
  workDir: string,
  limits: CompilationLimits,
  signal: AbortSignal,
): Promise<CompilationResult> {
  let remainingMs = limits.timeLimitMs;

  /** O limite de tempo vale para a compilação inteira, então cada etapa recebe o que sobrou da anterior. */
  const gcc = async (args: string[], inputs: string[], output: string): Promise<CompilationResult> => {
    const result = await sandbox.run({
      command: [GCC, ...COMPILER_FLAGS, ...args],
      workDir,
      inputs,
      outputs: [output],
      stdin: "",
      limits: { ...limits, timeLimitMs: remainingMs, maxFileBytes: MAX_BINARY_BYTES, maxProcesses: MAX_COMPILER_PROCESSES },
      signal,
    });

    if (result.exitCode === COMMAND_NOT_FOUND) throw new Error(`${GCC} is not available`);

    remainingMs = Math.max(1, remainingMs - result.timeMs);

    return toCompilationResult(result);
  };

  await Bun.write(join(workDir, SOURCE_FILE), sourceCode);

  if (harness === null) return gcc(["-o", BINARY_FILE, SOURCE_FILE, "-lm"], [SOURCE_FILE], BINARY_FILE);

  const source = await gcc(["-c", "-o", SOURCE_OBJECT, SOURCE_FILE], [SOURCE_FILE], SOURCE_OBJECT);

  if (!source.success) return source;

  // Só agora: até aqui o harness não existe nem no diretório de trabalho.
  await Bun.write(join(workDir, HARNESS_FILE), harness);

  const compiledHarness = await gcc(["-c", "-o", HARNESS_OBJECT, HARNESS_FILE], [HARNESS_FILE], HARNESS_OBJECT);

  // Os diagnósticos do gcc citam linhas do harness, e a saída da compilação chega ao aluno.
  if (!compiledHarness.success) {
    log.warn("harness_compilation_failed", { output: compiledHarness.output });

    return { success: false, output: HARNESS_ERROR };
  }

  const objects = [SOURCE_OBJECT, HARNESS_OBJECT];
  const linked = await gcc(["-o", BINARY_FILE, ...objects, "-lm"], objects, BINARY_FILE);

  return { success: linked.success, output: [source.output, linked.output].filter(Boolean).join("\n") };
}
