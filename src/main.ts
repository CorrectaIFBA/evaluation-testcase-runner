import { listenAddress, loadConfig, maxReceiveMessageBytes } from "./common/config";
import { initLogging, log } from "./common/logging";
import { UnimplementedExecutionEngine } from "./execution/unimplemented-engine";
import { createRunnerService } from "./services/runner-service";
import { GrpcServer } from "./server/grpc-server";

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const config = loadConfig();

  initLogging(config.logLevel);

  // Plug in a real engine here by implementing ExecutionEngine.
  const service = createRunnerService(new UnimplementedExecutionEngine(), config.limits);
  const server = new GrpcServer(listenAddress(config), service, {
    maxReceiveMessageBytes: maxReceiveMessageBytes(config.limits),
  });

  await server.start();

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

  await server.wait();
}

main().catch((error: unknown) => {
  log.fatal("fatal", { error: error instanceof Error ? error.message : String(error) });

  process.exit(1);
});
