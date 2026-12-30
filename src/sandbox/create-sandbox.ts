import { log, type SandboxConfig } from "../common";
import { IsolateSandbox } from "./isolate/isolate-sandbox";
import { LocalSandbox } from "./local/local-sandbox";
import type { Sandbox } from "./sandbox";

/** Cria o sandbox configurado; lança erro se o isolate ou o runner-audit não estiver instalado. */
export function createSandbox(config: SandboxConfig): Sandbox {
  if (config.kind === "local") {
    log.warn("sandbox_unisolated", { sandbox: "local", slots: config.slots });

    return new LocalSandbox(config.slots);
  }

  if (!Bun.which(config.isolatePath)) {
    throw new Error(`isolate not found at "${config.isolatePath}"`);
  }

  const auditPath = Bun.which(config.auditPath);

  if (!auditPath) throw new Error(`runner-audit not found at "${config.auditPath}"`);

  const boxIds = Array.from({ length: config.slots }, (_, index) => config.firstBoxId + index);

  log.info("sandbox_ready", {
    sandbox: "isolate",
    first_box_id: config.firstBoxId,
    slots: config.slots,
    box_bytes: config.boxBytes,
  });

  return new IsolateSandbox(config.isolatePath, auditPath, boxIds, config.boxBytes);
}
