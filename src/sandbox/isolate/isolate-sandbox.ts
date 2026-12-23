import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "../pool";
import { runCommand } from "../run-command";
import type { Sandbox, SandboxResult, SandboxRun } from "../sandbox";
import { mountBoxTmpfs } from "./box-tmpfs";
import { boxArgs, isolateRunArgs, STDERR_FILE, STDIN_FILE, STDOUT_FILE } from "./isolate-args";
import { parseMeta, resultFromMeta, type IsolateMeta } from "./isolate-meta";

const ISOLATE_INTERNAL_ERROR = 2;
const BOX_DIR = "box";

async function readBoxFile(path: string, maxBytes: number) {
  const file = Bun.file(path);

  if (!(await file.exists())) return { bytes: new Uint8Array(), truncated: false };

  return { bytes: await file.slice(0, maxBytes).bytes(), truncated: file.size > maxBytes };
}

export class IsolateSandbox implements Sandbox {
  private readonly boxes: Pool<number>;

  constructor(
    private readonly binary: string,
    boxIds: number[],
    private readonly boxBytes: number,
  ) {
    this.boxes = new Pool(boxIds);
  }

  run(run: SandboxRun): Promise<SandboxResult> {
    return this.boxes.use(run.signal, (box) => this.runInBox(box, run));
  }

  private async runInBox(box: number, run: SandboxRun): Promise<SandboxResult> {
    const boxPath = (await runCommand(this.binary, [...boxArgs(box), "--init"])).trim();
    const root = join(boxPath, BOX_DIR);

    let unmount: (() => Promise<void>) | undefined;

    try {
      unmount = await mountBoxTmpfs(boxPath, root, this.boxBytes);

      for (const name of run.inputs) await copyFile(join(run.workDir, name), join(root, name));

      await Bun.write(join(root, STDIN_FILE), run.stdin);

      const meta = await this.execute(box, run);

      for (const name of run.outputs) {
        await copyFile(join(root, name), join(run.workDir, name)).catch(() => undefined);
      }

      const stdout = await readBoxFile(join(root, STDOUT_FILE), run.limits.maxOutputBytes);
      const stderr = await readBoxFile(join(root, STDERR_FILE), run.limits.maxOutputBytes);

      return resultFromMeta(meta, stdout, stderr);
    } finally {
      try {
        await unmount?.();
      } finally {
        await runCommand(this.binary, [...boxArgs(box), "--cleanup"]);
      }
    }
  }

  private async execute(box: number, run: SandboxRun): Promise<IsolateMeta> {
    const metaPath = join(run.workDir, `.isolate-meta-${box}`);
    const exitCode = await this.spawnRun(isolateRunArgs(box, metaPath, run), run.signal);

    run.signal.throwIfAborted();

    const meta = parseMeta(await Bun.file(metaPath).text());

    if (exitCode >= ISOLATE_INTERNAL_ERROR || meta.status === "XX") {
      throw new Error(`isolate internal error: ${meta.message ?? `exit code ${exitCode}`}`);
    }

    return meta;
  }

  private async spawnRun(args: string[], signal: AbortSignal): Promise<number> {
    const child = Bun.spawn([this.binary, ...args], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
    const kill = () => child.kill("SIGTERM");

    signal.addEventListener("abort", kill, { once: true });

    try {
      return await child.exited;
    } finally {
      signal.removeEventListener("abort", kill);
    }
  }
}
