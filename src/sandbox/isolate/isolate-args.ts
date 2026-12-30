import { KIB } from "../../common";
import type { SandboxRun } from "../sandbox";

export const STDIN_FILE = ".stdin";
export const STDOUT_FILE = ".stdout";
export const STDERR_FILE = ".stderr";

/** Converte milissegundos em segundos, no formato do isolate. */
const seconds = (ms: number) => String(ms / 1000);
/** Converte bytes em KiB, arredondando para cima. */
const kib = (bytes: number) => String(Math.ceil(bytes / KIB));

/** Argumentos que selecionam a caixa, comuns a todos os comandos do isolate. */
export const boxArgs = (box: number) => ["--cg", `--box-id=${box}`];

/** Traduz a execução e seus limites em argumentos de `isolate --run`. */
export function isolateRunArgs(box: number, metaPath: string, run: SandboxRun, options: string[] = []): string[] {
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
    // O padrão do isolate é um tmpfs próprio, fora do limite da caixa. Assim fica no tmpfs dela, como /tmp.
    "--dir=dev/shm:tmp",
    ...options,
    "--run",
    "--",
    ...run.command,
  ];
}
