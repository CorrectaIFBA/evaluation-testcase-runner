import { constants } from "node:os";
import { Pool } from "../pool";
import { readCapped } from "./read-capped";
import type { Sandbox, SandboxResult, SandboxRun, Termination } from "../sandbox";

const BLOCK_BYTES = 512;

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch { }
}

export class LocalSandbox implements Sandbox {
  private readonly slots: Pool<number>;

  constructor(concurrency: number) {
    this.slots = new Pool(Array.from({ length: concurrency }, (_, slot) => slot));
  }

  run(run: SandboxRun): Promise<SandboxResult> {
    return this.slots.use(run.signal, () => this.spawn(run));
  }

  private async spawn({ command, workDir, stdin, limits, signal }: SandboxRun): Promise<SandboxResult> {
    const memoryKib = Math.ceil(limits.memoryLimitBytes / 1024);
    const fileBlocks = Math.ceil(limits.maxFileBytes / BLOCK_BYTES);
    const script = `ulimit -v ${memoryKib} && ulimit -f ${fileBlocks} && exec "$@"`;

    const child = Bun.spawn(["sh", "-c", script, "sh", ...command], {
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

      const usage = child.resourceUsage();
      const signalName = child.signalCode as NodeJS.Signals | null;
      const signalNumber = signalName ? constants.signals[signalName] : undefined;

      let termination: Termination = "normal";

      if (timeout.aborted) termination = "time_limit";
      else if (stdout.truncated || stderr.truncated || signalName === "SIGXFSZ") termination = "output_limit";
      else if (signalName) termination = "signaled";

      return {
        termination,
        exitCode: child.exitCode ?? undefined,
        signal: signalNumber,
        stdout: stdout.bytes,
        stderr: stderr.bytes,
        timeMs: Math.round(Number(usage?.cpuTime.total ?? 0n) / 1000),
        memoryBytes: (usage?.maxRSS ?? 0) * 1024,
      };
    } finally {
      stop.removeEventListener("abort", kill);
      kill();
    }
  }
}
