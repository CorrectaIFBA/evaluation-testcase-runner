import { log } from "./common";
import type { GrpcServer } from "./grpc";

const SHUTDOWN_GRACE_MS = 10_000;

/** O primeiro sinal encerra o servidor de forma ordenada; o segundo finaliza o processo na hora. */
export function shutdownOnSignal(server: GrpcServer): void {
  let shuttingDown = false;

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (shuttingDown) {
        log.warn("forced_exit", { signal });
        process.exit(130);
      }

      shuttingDown = true;

      log.info("signal_received", { signal });

      void server.shutdown(SHUTDOWN_GRACE_MS);
    });
  }
}
