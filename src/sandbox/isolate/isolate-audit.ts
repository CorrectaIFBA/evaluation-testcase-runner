import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { BlockedAttempt } from "../sandbox";

const AUDIT_ROOT = "/run/runner-audit";
const SOCKET_FILE = "socket";
/** Onde o isolate mostra, dentro da caixa, o diretório do socket. */
const BOX_AUDIT_DIR = "audit";
const READY = "READY\n";
const STOP_GRACE_MS = 1000;

const ReportSchema = z.object({
  attached: z.boolean(),
  exec_error: z.number(),
  unlisted: z.number(),
  attempts: z.array(
    z.object({
      kind: z.enum(["process", "network", "file", "privilege"]),
      syscall: z.string(),
      target: z.string(),
      reason: z.string(),
      count: z.number(),
    }),
  ),
});

export interface AuditReport {
  /** Falso quando o comando não chegou a iniciar; `execError` traz o errno, se houver. */
  started: boolean;
  execError: number;
  blocked: BlockedAttempt[];
}

/** Interpreta o relatório impresso pelo runner-audit. */
export function parseAuditReport(text: string): AuditReport {
  const { attached, exec_error, unlisted, attempts } = ReportSchema.parse(JSON.parse(text));
  const rest: BlockedAttempt[] = unlisted > 0 ? [{ kind: "other", syscall: "", target: "", reason: "too many distinct attempts", count: unlisted }] : [];

  return { started: attached, execError: exec_error, blocked: [...attempts, ...rest] };
}

/** Supervisor de uma execução: fica fora da caixa e recebe as chamadas que o filtro do programa informa. */
export class IsolateAudit {
  private constructor(
    private readonly binary: string,
    private readonly dir: string,
    private readonly child: Bun.Subprocess<"ignore", "pipe", "pipe">,
    private readonly output: Promise<string>,
    private readonly errors: Promise<string>,
  ) { }

  /** Inicia o supervisor da caixa e espera o socket ficar pronto. */
  static async start(binary: string, box: number): Promise<IsolateAudit> {
    const dir = join(AUDIT_ROOT, String(box));

    await mkdir(dir, { recursive: true, mode: 0o755 });

    const child = Bun.spawn([binary, "watch", join(dir, SOCKET_FILE)], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const ready = Promise.withResolvers<boolean>();
    const errors = new Response(child.stderr).text();
    const output = (async () => {
      const decoder = new TextDecoder();
      let text = "";

      for await (const chunk of child.stdout) {
        text += decoder.decode(chunk, { stream: true });
        if (text.startsWith(READY)) ready.resolve(true);
      }
      ready.resolve(false);

      return text;
    })();
    const audit = new IsolateAudit(binary, dir, child, output, errors);

    // O stdout fecha antes de `exitCode` ser preenchido; por isso o que vale é ter recebido READY.
    if (!(await ready.promise)) {
      await audit.stop();

      throw new Error(`runner-audit did not start: ${(await errors).trim()}`);
    }

    return audit;
  }

  /** Opção do isolate que mostra o diretório do socket na caixa, só para leitura. */
  get isolateOptions(): string[] {
    return [`--dir=${BOX_AUDIT_DIR}=${this.dir}`];
  }

  /** Envolve o comando no lançador que instala o filtro. */
  wrap(command: string[]): string[] {
    return [this.binary, "exec", `/${BOX_AUDIT_DIR}/${SOCKET_FILE}`, ...command];
  }

  /** Espera o supervisor terminar, o que ocorre com o fim do programa, e retorna seu relatório. */
  async finish(): Promise<AuditReport> {
    await this.stop();

    const text = await this.output;

    if (this.child.exitCode !== 0) throw new Error(`runner-audit failed: ${(await this.errors).trim()}`);

    return parseAuditReport(text.slice(READY.length));
  }

  /** Encerra o supervisor, à força se ele não responder, e remove o socket. */
  async stop(): Promise<void> {
    this.child.kill("SIGTERM");

    const force = setTimeout(() => this.child.kill("SIGKILL"), STOP_GRACE_MS);

    await this.child.exited;
    clearTimeout(force);
    await rm(this.dir, { recursive: true, force: true });
  }
}
