import { join } from "node:path";
import type { SandboxRun } from "../sandbox";
import { isolateRunArgs } from "./isolate-args";
import { parseMeta, type IsolateMeta } from "./isolate-meta";

const ISOLATE_INTERNAL_ERROR = 2;

/** Inicia o isolate e retorna seu código de saída; encerra o processo se `signal` for abortado. */
async function spawnIsolate(binary: string, args: string[], signal: AbortSignal): Promise<number> {
  const child = Bun.spawn([binary, ...args], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const kill = () => child.kill("SIGTERM");

  signal.addEventListener("abort", kill, { once: true });

  try {
    return await child.exited;
  } finally {
    signal.removeEventListener("abort", kill);
  }
}

/** Executa o comando em uma caixa aberta. Lança erro se o próprio isolate falhar, não se o comando falhar. */
export async function runIsolate(binary: string, box: number, run: SandboxRun, options: string[] = []): Promise<IsolateMeta> {
  // Um sinal já abortado não dispara "abort": sem isto, o programa rodaria até o fim.
  run.signal.throwIfAborted();

  const metaPath = join(run.workDir, `.isolate-meta-${box}`);
  const exitCode = await spawnIsolate(binary, isolateRunArgs(box, metaPath, run, options), run.signal);

  run.signal.throwIfAborted();

  const meta = parseMeta(await Bun.file(metaPath).text());

  if (exitCode >= ISOLATE_INTERNAL_ERROR || meta.status === "XX") {
    throw new Error(`isolate internal error: ${meta.message ?? `exit code ${exitCode}`}`);
  }

  return meta;
}
