import { errorMessage, initLogging, listenAddress, loadConfig, log } from "./common";
import { InMemoryExecutionRepository, SandboxedExecutionEngine } from "./execution";
import { createSandbox } from "./sandbox";
import { createRunnerService, GrpcServer, maxReceiveMessageBytes } from "./grpc";
import { shutdownOnSignal } from "./shutdown";

/** Monta as dependências, inicia o servidor e aguarda seu encerramento. */
async function main(): Promise<void> {
  const config = loadConfig();

  initLogging(config.logLevel);

  const engine = new SandboxedExecutionEngine(
    createSandbox(config.sandbox),
    new InMemoryExecutionRepository(),
    config.maxExecutions,
  );
  const service = createRunnerService(engine, config.limits);
  const server = new GrpcServer(listenAddress(config), service, {
    maxReceiveMessageBytes: maxReceiveMessageBytes(config.limits),
  });

  await server.start();

  shutdownOnSignal(server);

  await server.wait();
}

main().catch((error: unknown) => {
  log.fatal("fatal", { error: errorMessage(error) });

  process.exit(1);
});
