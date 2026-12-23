import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import { join } from "node:path";
import type { CancelExecutionResponse as CancelExecutionResponseInput } from "../generated/correcta/runner/v1/CancelExecutionResponse";
import type { ExecuteRequest__Output } from "../generated/correcta/runner/v1/ExecuteRequest";
import type {
  ExecutionEvent as ExecutionEventInput,
  ExecutionEvent__Output,
} from "../generated/correcta/runner/v1/ExecutionEvent";
import type { ExecutionStatusResponse as ExecutionStatusResponseInput } from "../generated/correcta/runner/v1/ExecutionStatusResponse";
import type { RunnerClient, RunnerDefinition, RunnerHandlers } from "../generated/correcta/runner/v1/Runner";
import type { ProtoGrpcType } from "../generated/runner";

// Generated `Foo` is the shape sent, `Foo__Output` the shape received after decoding.
// Server view: requests arrive decoded, responses are sent. Generated files are type-only.
export type ExecuteRequest = ExecuteRequest__Output;
export type ExecutionEvent = ExecutionEventInput;
export type CancelExecutionResponse = CancelExecutionResponseInput;
export type ExecutionStatusResponse = ExecutionStatusResponseInput;

export type ReceivedExecutionEvent = ExecutionEvent__Output;

export type { RunnerClient, RunnerHandlers };

export const PROTO_PATH = join(import.meta.dir, "..", "..", "proto", "runner.proto");

// Must match the `proto:gen` flags in package.json, or the generated types lie.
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

export function createRunnerClient(
  address: string,
  credentials: grpc.ChannelCredentials = grpc.credentials.createInsecure(),
): RunnerClient {
  return new Runner(address, credentials);
}
