import * as grpc from "@grpc/grpc-js";
import { log } from "../common/logging";
import { runnerServiceDefinition, type RunnerHandlers } from "../proto";

type State = "created" | "starting" | "serving" | "stopping" | "stopped";

export interface GrpcServerOptions {
  /** Largest request message accepted; bigger ones fail with RESOURCE_EXHAUSTED before decoding. */
  maxReceiveMessageBytes: number;
}

/** Owns the grpc.Server lifecycle. Plaintext only. Holds no business logic. */
export class GrpcServer {
  private readonly server: grpc.Server;
  private state: State = "created";
  private boundPort = 0;
  private shutdownPromise: Promise<void> | undefined;
  private resolveStopped!: () => void;
  private readonly stopped = new Promise<void>((resolve) => (this.resolveStopped = resolve));

  constructor(
    private readonly address: string,
    handlers: RunnerHandlers,
    private readonly options: GrpcServerOptions,
  ) {
    this.server = new grpc.Server({ "grpc.max_receive_message_length": options.maxReceiveMessageBytes });
    this.server.addService(runnerServiceDefinition, handlers);
  }

  /** Port actually bound (useful when the address asked for port 0). 0 before start(). */
  get port(): number {
    return this.boundPort;
  }

  /** Binds and starts serving. Rejects if the address cannot be bound or start() was already called. */
  async start(): Promise<void> {
    if (this.state !== "created") throw new Error(`cannot start gRPC server: state is ${this.state}`);

    this.state = "starting";

    try {
      this.boundPort = await new Promise<number>((resolve, reject) => {
        this.server.bindAsync(this.address, grpc.ServerCredentials.createInsecure(), (error, port) => {
          if (error) reject(error);
          else if (port === 0) reject(new Error("no port bound"));
          else resolve(port);
        });
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);

      log.error("server_start_failed", { address: this.address, error: reason });

      this.state = "stopped";
      this.server.forceShutdown();
      this.resolveStopped();

      throw new Error(`failed to start gRPC server on ${this.address}: ${reason}`);
    }

    this.state = "serving";

    log.info("server_started", {
      address: this.address,
      port: this.boundPort,
      max_receive_message_bytes: this.options.maxReceiveMessageBytes,
    });
  }

  /** Resolves once the server has stopped (after shutdown() or a failed start()). */
  wait(): Promise<void> {
    return this.stopped;
  }

  /**
   * Stops accepting calls; in-flight calls get `graceMs` to finish before being cancelled.
   * Idempotent: later calls return the same promise.
   */
  shutdown(graceMs: number): Promise<void> {
    this.shutdownPromise ??= this.doShutdown(graceMs);

    return this.shutdownPromise;
  }

  private async doShutdown(graceMs: number): Promise<void> {
    if (this.state === "stopped") return;

    this.state = "stopping";

    log.info("server_stopping", { grace_ms: graceMs });

    let timer: ReturnType<typeof setTimeout> | undefined;

    const drained = new Promise<boolean>((resolve) => this.server.tryShutdown((error) => resolve(!error)));
    const expired = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), graceMs);
    });
    const clean = await Promise.race([drained, expired]);

    clearTimeout(timer);

    if (!clean) {
      log.warn("shutdown_grace_expired", { grace_ms: graceMs });

      this.server.forceShutdown();
    }

    this.state = "stopped";
    log.info("server_stopped");
    this.resolveStopped();
  }
}
