import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import { join } from "node:path";
import type { RunnerClient, RunnerDefinition } from "../generated/correcta/runner/v1/Runner";
import type { ProtoGrpcType } from "../generated/runner";

export const PROTO_PATH = join(import.meta.dir, "..", "..", "proto", "runner.proto");

// Deve coincidir com as opções de `proto:gen` no package.json; senão, os tipos gerados ficam errados.
const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});

const loaded = grpc.loadPackageDefinition(packageDefinition) as unknown as ProtoGrpcType;
const Runner = loaded.correcta.runner.v1.Runner;

export const runnerServiceDefinition: RunnerDefinition = Runner.service;

/** Cria um cliente do Runner; sem credenciais informadas, a conexão não é criptografada. */
export function createRunnerClient(
  address: string,
  credentials: grpc.ChannelCredentials = grpc.credentials.createInsecure(),
): RunnerClient {
  return new Runner(address, credentials);
}
