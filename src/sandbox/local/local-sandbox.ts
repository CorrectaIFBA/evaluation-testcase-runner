import { KIB } from "../../common";
import { Pool } from "../pool";
import { resultFromProcess } from "./process-result";
import { readCapped } from "./read-capped";
import type { Sandbox, SandboxLimits, SandboxResult, SandboxRun } from "../sandbox";

const BLOCK_BYTES = 512;

/** Mata o grupo de processos inteiro; ignora o erro se ele já terminou. */
function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch { }
}

/** Envolve o comando em um shell que aplica os limites de memória e de tamanho de arquivo. */
function withUlimits(command: string[], limits: SandboxLimits): string[] {
  const memoryKib = Math.ceil(limits.memoryLimitBytes / KIB);
  const fileBlocks = Math.ceil(limits.maxFileBytes / BLOCK_BYTES);

  return ["sh", "-c", `ulimit -v ${memoryKib} && ulimit -f ${fileBlocks} && exec "$@"`, "sh", ...command];
}

/** Sandbox de desenvolvimento, sem isolamento. Nunca use com código não confiável. */
export class LocalSandbox implements Sandbox {
  private readonly slots: Pool<number>;

  /** Define quantos comandos podem rodar ao mesmo tempo. */
  constructor(concurrency: number) {
    this.slots = new Pool(Array.from({ length: concurrency }, (_, slot) => slot));
  }

  /** Executa o comando quando houver uma vaga livre. */
  run(run: SandboxRun): Promise<SandboxResult> {
    return this.slots.use(run.signal, () => this.spawn(run));
  }

  /** Executa o comando e mata seu grupo de processos ao exceder o tempo ou a saída, ou se for cancelado. */
  private async spawn({ command, workDir, stdin, limits, signal }: SandboxRun): Promise<SandboxResult> {
    const child = Bun.spawn(withUlimits(command, limits), {
      cwd: workDir,
      env: { PATH: process.env.PATH, LC_ALL: "C" },
      stdin: Buffer.from(stdin),
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    });

    const kill = () => killGroup(child.pid);
    const timeout = AbortSignal.timeout(limits.timeLimitMs);
    const stop = AbortSignal.any([signal, timeout]);

    stop.addEventListener("abort", kill, { once: true });

    try {
      const [stdout, stderr] = await Promise.all([
        readCapped(child.stdout, limits.maxOutputBytes, kill),
        readCapped(child.stderr, limits.maxOutputBytes, kill),
        child.exited,
      ]);

      signal.throwIfAborted();

      return resultFromProcess(child, timeout.aborted, stdout, stderr);
    } finally {
      stop.removeEventListener("abort", kill);
      kill();
    }
  }
}
