import { chmod, chown, mkdir, stat } from "node:fs/promises";
import { runCommand } from "../run-command";

interface Ownership {
  uid: number;
  gid: number;
  mode: number;
}

async function ownership(path: string): Promise<Ownership> {
  const { uid, gid, mode } = await stat(path);

  return { uid, gid, mode: mode & 0o7777 };
}

export function tmpfsOptions(sizeBytes: number, owner: Ownership): string {
  return [`size=${sizeBytes}`, `mode=${owner.mode.toString(8)}`, `uid=${owner.uid}`, `gid=${owner.gid}`, "nosuid", "nodev"].join(",");
}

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
