import { join } from "node:path";
import type { Sandbox, SandboxResult } from "../../sandbox";

export const BINARY_FILE = "program";

const SOURCE_FILE = "source.c";
const HARNESS_FILE = "harness.c";
const GCC = "/usr/bin/gcc";
const COMMAND_NOT_FOUND = 127;
const MAX_BINARY_BYTES = 64 * 1024 * 1024;
const MAX_COMPILER_PROCESSES = 16;

export interface CompilationLimits {
  timeLimitMs: number;
  memoryLimitBytes: number;
  maxOutputBytes: number;
}

export interface CompilationSources {
  sourceCode: string;
  /** Separate translation unit linked with the source, or null when the source is a full program. */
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

export async function compileC(
  sandbox: Sandbox,
  { sourceCode, harness }: CompilationSources,
  workDir: string,
  limits: CompilationLimits,
  signal: AbortSignal,
): Promise<CompilationResult> {
  const files = [SOURCE_FILE];

  await Bun.write(join(workDir, SOURCE_FILE), sourceCode);

  if (harness !== null) {
    await Bun.write(join(workDir, HARNESS_FILE), harness);
    files.push(HARNESS_FILE);
  }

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

  const diagnostics = new TextDecoder().decode(Buffer.concat([result.stdout, result.stderr]));
  const note = NOTES[result.termination];
  const output = note ? `${diagnostics}\n${note}`.trim() : diagnostics;

  return { success: result.termination === "normal" && result.exitCode === 0, output };
}
