import { chmod, chown, mkdir, stat } from "node:fs/promises";
import { runCommand } from "../run-command";

/**
 * Máximo de arquivos e diretórios por caixa. Sem ele, um programa que cria arquivos vazios só pararia no
 * limite de memória, perto do qual o kernel fica lento e o motivo do término varia.
 */
const MAX_BOX_INODES = 16384;

interface Ownership {
  uid: number;
  gid: number;
  mode: number;
}

/** Lê o dono, o grupo e as permissões de um caminho. */
async function ownership(path: string): Promise<Ownership> {
  const { uid, gid, mode } = await stat(path);

  return { uid, gid, mode: mode & 0o7777 };
}

/** Monta as opções do tmpfs com o tamanho e o dono informados. */
export function tmpfsOptions(sizeBytes: number, owner: Ownership): string {
  return [`size=${sizeBytes}`, `nr_inodes=${MAX_BOX_INODES}`, `mode=${owner.mode.toString(8)}`, `uid=${owner.uid}`, `gid=${owner.gid}`, "nosuid", "nodev"].join(",");
}

/**
 * Monta um tmpfs sobre a caixa, recria o diretório raiz e retorna a função que desmonta.
 * O tamanho do tmpfs limita tudo o que o programa pode gravar.
 */
export async function mountBoxTmpfs(boxPath: string, root: string, sizeBytes: number): Promise<() => Promise<void>> {
  const rootOwner = await ownership(root);
  const options = tmpfsOptions(sizeBytes, await ownership(boxPath));

  await runCommand("mount", ["-t", "tmpfs", "-o", options, "tmpfs", boxPath]);

  const unmount = async () => {
    await runCommand("umount", ["--lazy", boxPath]);
  };

  try {
    await mkdir(root);
    await chown(root, rootOwner.uid, rootOwner.gid);
    await chmod(root, rootOwner.mode);
  } catch (error) {
    await unmount();

    throw error;
  }

  return unmount;
}
