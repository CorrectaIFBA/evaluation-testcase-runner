import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import type { CapturedOutput } from "../captured-output";
import type { SandboxRun } from "../sandbox";
import { STDERR_FILE, STDIN_FILE, STDOUT_FILE } from "./isolate-args";

/** Copia os arquivos de entrada para a caixa e grava o stdin do comando. */
export async function copyIntoBox(root: string, run: SandboxRun): Promise<void> {
  for (const name of run.inputs) await copyFile(join(run.workDir, name), join(root, name));

  await Bun.write(join(root, STDIN_FILE), run.stdin);
}

/** Copia as saídas da caixa para o diretório de trabalho, ignorando as que o comando não gerou. */
export async function copyOutOfBox(root: string, run: SandboxRun): Promise<void> {
  for (const name of run.outputs) {
    await copyFile(join(root, name), join(run.workDir, name)).catch(() => undefined);
  }
}

/** Lê até `maxBytes` de um arquivo; se ele não existir, retorna vazio. */
async function readBoxFile(path: string, maxBytes: number): Promise<CapturedOutput> {
  const file = Bun.file(path);

  if (!(await file.exists())) return { bytes: new Uint8Array(), truncated: false };

  return { bytes: await file.slice(0, maxBytes).bytes(), truncated: file.size > maxBytes };
}

/** Lê o stdout e o stderr capturados na caixa. */
export async function readBoxOutput(
  root: string,
  maxBytes: number,
): Promise<{ stdout: CapturedOutput; stderr: CapturedOutput }> {
  const stdout = await readBoxFile(join(root, STDOUT_FILE), maxBytes);
  const stderr = await readBoxFile(join(root, STDERR_FILE), maxBytes);

  return { stdout, stderr };
}
