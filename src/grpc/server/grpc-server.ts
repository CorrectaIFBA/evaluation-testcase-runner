import * as grpc from "@grpc/grpc-js";
import { log } from "../../common";
import { runnerServiceDefinition, type RunnerHandlers } from "../../proto";
import { bindInsecure, drainWithin } from "./grpc-lifecycle";

type State = "created" | "starting" | "serving" | "stopping" | "stopped";

export interface GrpcServerOptions {
  maxReceiveMessageBytes: number;
}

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

  get port(): number {
    return this.boundPort;
  }

  async start(): Promise<void> {
    if (this.state !== "created") throw new Error(`cannot start gRPC server: state is ${this.state}`);

    this.state = "starting";

    try {
      this.boundPort = await bindInsecure(this.server, this.address);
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

  wait(): Promise<void> {
    return this.stopped;
  }

  shutdown(graceMs: number): Promise<void> {
    this.shutdownPromise ??= this.doShutdown(graceMs);

    return this.shutdownPromise;
  }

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
    this.resolveStopped();
  }
}
