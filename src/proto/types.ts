import type { CancelExecutionResponse as CancelExecutionResponseInput } from "../generated/correcta/runner/v1/CancelExecutionResponse";
import type { ExecuteRequest__Output } from "../generated/correcta/runner/v1/ExecuteRequest";
import type {
  ExecutionEvent as ExecutionEventInput,
  ExecutionEvent__Output,
} from "../generated/correcta/runner/v1/ExecutionEvent";
import type { ExecutionStatusResponse as ExecutionStatusResponseInput } from "../generated/correcta/runner/v1/ExecutionStatusResponse";
import type { RunnerClient, RunnerHandlers } from "../generated/correcta/runner/v1/Runner";

// Nos arquivos gerados, `Foo` é o formato enviado e `Foo__Output` o recebido, após a decodificação.
// Visão do servidor: requisições chegam decodificadas, respostas são enviadas. Só há tipos nesses arquivos.
export type ExecuteRequest = ExecuteRequest__Output;
export type ExecutionEvent = ExecutionEventInput;
export type CancelExecutionResponse = CancelExecutionResponseInput;
export type ExecutionStatusResponse = ExecutionStatusResponseInput;

export type ReceivedExecutionEvent = ExecutionEvent__Output;

export type { RunnerClient, RunnerHandlers };
