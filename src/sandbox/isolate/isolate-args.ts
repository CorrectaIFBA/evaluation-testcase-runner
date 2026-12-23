import type { SandboxRun } from "../sandbox";

export const STDIN_FILE = ".stdin";
export const STDOUT_FILE = ".stdout";
export const STDERR_FILE = ".stderr";

const seconds = (ms: number) => String(ms / 1000);
const kib = (bytes: number) => String(Math.ceil(bytes / 1024));

export const boxArgs = (box: number) => ["--cg", `--box-id=${box}`];

export function isolateRunArgs(box: number, metaPath: string, run: SandboxRun): string[] {
  const { limits } = run;

  return [
    ...boxArgs(box),
    `--meta=${metaPath}`,
    `--time=${seconds(limits.timeLimitMs)}`,
    `--wall-time=${seconds(limits.timeLimitMs * 2 + 1000)}`,
    `--cg-mem=${kib(limits.memoryLimitBytes)}`,
    `--fsize=${kib(Math.max(limits.maxFileBytes, limits.maxOutputBytes))}`,
    `--processes=${limits.maxProcesses}`,
    `--stdin=${STDIN_FILE}`,
    `--stdout=${STDOUT_FILE}`,
    `--stderr=${STDERR_FILE}`,
    "--env=PATH=/usr/bin:/bin",
    "--env=LC_ALL=C",
    "--run",
    "--",
    ...run.command,
  ];
}
