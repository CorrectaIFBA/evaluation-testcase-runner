import * as grpc from "@grpc/grpc-js";
import { errorMessage, log } from "../../common";
import { runnerServiceDefinition, type RunnerHandlers } from "../../proto";
import { bindInsecure, drainWithin } from "./grpc-lifecycle";

type State = "created" | "starting" | "serving" | "stopping" | "stopped";

export interface GrpcServerOptions {
  maxReceiveMessageBytes: number;
}

/** Servidor gRPC do Runner. Cada instância inicia e encerra uma única vez. */
export class GrpcServer {
  private readonly server: grpc.Server;
  private state: State = "created";
  private boundPort = 0;
  private shutdownPromise: Promise<void> | undefined;
  private readonly stopped = Promise.withResolvers<void>();

  /** Registra os handlers do serviço; a porta só é aberta em `start`. */
  constructor(
    private readonly address: string,
    handlers: RunnerHandlers,
    private readonly options: GrpcServerOptions,
  ) {
    this.server = new grpc.Server({ "grpc.max_receive_message_length": options.maxReceiveMessageBytes });
    this.server.addService(runnerServiceDefinition, handlers);
  }

  /** Porta em uso; `0` antes de o servidor iniciar. */
  get port(): number {
    return this.boundPort;
  }

  /** Abre a porta e passa a atender; lança erro se já foi iniciado ou se a porta não puder ser aberta. */
  async start(): Promise<void> {
    if (this.state !== "created") throw new Error(`cannot start gRPC server: state is ${this.state}`);

    this.state = "starting";

    try {
      this.boundPort = await bindInsecure(this.server, this.address);
    } catch (error) {
      const reason = errorMessage(error);

      log.error("server_start_failed", { address: this.address, error: reason });

      this.state = "stopped";
      this.server.forceShutdown();
      this.stopped.resolve();

      throw new Error(`failed to start gRPC server on ${this.address}: ${reason}`);
    }

    this.state = "serving";

    log.info("server_started", {
      address: this.address,
      port: this.boundPort,
      max_receive_message_bytes: this.options.maxReceiveMessageBytes,
    });
  }

  /** Aguarda o encerramento do servidor. */
  wait(): Promise<void> {
    return this.stopped.promise;
  }

  /** Encerra o servidor, dando até `graceMs` às chamadas em andamento. Chamadas repetidas retornam a mesma promessa. */
  shutdown(graceMs: number): Promise<void> {
    this.shutdownPromise ??= this.doShutdown(graceMs);

    return this.shutdownPromise;
  }

  /** Aguarda as chamadas em andamento e força o encerramento se o prazo acabar. */
  private async doShutdown(graceMs: number): Promise<void> {
    if (this.state === "stopped") return;

    this.state = "stopping";

    log.info("server_stopping", { grace_ms: graceMs });

    if (!(await drainWithin(this.server, graceMs))) {
      log.warn("shutdown_grace_expired", { grace_ms: graceMs });

      this.server.forceShutdown();
    }

    this.state = "stopped";
    log.info("server_stopped");
    this.stopped.resolve();
  }
}
