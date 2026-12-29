import { join } from "node:path";
import { runCommand } from "../run-command";
import type { BlockedAttempt, SandboxResult, SandboxRun } from "../sandbox";
import { copyIntoBox, copyOutOfBox, readBoxOutput } from "./box-files";
import { mountBoxTmpfs } from "./box-tmpfs";
import { IsolateAudit } from "./isolate-audit";
import { boxArgs } from "./isolate-args";
import { resultFromMeta, type IsolateMeta } from "./isolate-meta";
import { runIsolate } from "./isolate-process";

const BOX_DIR = "box";

/** Uma caixa do isolate, reaberta do zero a cada execução. Atende uma execução por vez. */
export class IsolateBox {
  /** Descreve a caixa `id`; nada é criado no disco até a primeira execução. */
  constructor(
    private readonly binary: string,
    private readonly auditBinary: string,
    private readonly id: number,
    private readonly sizeBytes: number,
  ) { }

  /** Executa o comando em uma caixa nova: copia as entradas, roda e recolhe os resultados. */
  run(run: SandboxRun): Promise<SandboxResult> {
    return this.open(async (root) => {
      await copyIntoBox(root, run);

      const { meta, blocked } = run.audit ? await this.runAudited(run) : { meta: await runIsolate(this.binary, this.id, run) };

      await copyOutOfBox(root, run);

      const { stdout, stderr } = await readBoxOutput(root, run.limits.maxOutputBytes);

      return { ...resultFromMeta(meta, stdout, stderr), blocked };
    });
  }

  /** Roda o comando sob o supervisor que registra o que o sandbox recusou. */
  private async runAudited(run: SandboxRun): Promise<{ meta: IsolateMeta; blocked: BlockedAttempt[] }> {
    const audit = await IsolateAudit.start(this.auditBinary, this.id);

    try {
      const meta = await runIsolate(this.binary, this.id, { ...run, command: audit.wrap(run.command) }, audit.isolateOptions);

      const { started, execError, blocked } = await audit.finish();

      // Sem isto, um programa que nem iniciou pareceria ter terminado normalmente com código 126 ou 127.
      if (!started && meta.exitcode !== undefined) {
        throw new Error(`program did not start in the sandbox: exit code ${meta.exitcode}, exec errno ${execError}`);
      }

      return { meta, blocked };
    } catch (error) {
      await audit.stop();

      throw error;
    }
  }

  /** Abre a caixa, entrega seu diretório raiz a `task` e sempre a limpa ao final. */
  private async open<T>(task: (root: string) => Promise<T>): Promise<T> {
    const boxPath = (await this.command("--init")).trim();
    const root = join(boxPath, BOX_DIR);

    let unmount: (() => Promise<void>) | undefined;

    try {
      unmount = await mountBoxTmpfs(boxPath, root, this.sizeBytes);

      return await task(root);
    } finally {
      try {
        await unmount?.();
      } finally {
        await this.command("--cleanup");
      }
    }
  }

  /** Roda um comando administrativo do isolate para esta caixa e retorna sua saída. */
  private command(action: "--init" | "--cleanup"): Promise<string> {
    return runCommand(this.binary, [...boxArgs(this.id), action]);
  }
}
