# Task: Implement the C++ gRPC Runner Server Foundation

## 1. Objective

Implement the gRPC server foundation for the Correcta Evaluation Testcase Runner.

The Runner is a C++ service responsible for receiving execution requests from the Evaluation Testcase Worker, executing student code in an isolated environment (future implementation), and streaming execution lifecycle events back to the Worker.

For this task, implement the complete gRPC infrastructure and application-facing service integration. Do not implement actual compilation, process execution, sandboxing, or testcase evaluation.

The implementation must integrate with the existing project structure and conventions. Inspect the repository before making changes.

## 2. Existing application entry point

The current `main.cpp` is already responsible for:

- Blocking SIGINT and SIGTERM before starting application threads.
- Loading configuration through `common::LoadConfig(common::ProcessEnvironment())`.
- Initializing logging through `common::InitLogging`.
- Instantiating an execution engine.
- Injecting the engine into `services::TestcaseRunnerService`.
- Instantiating `server::GrpcServer`.
- Waiting for termination signals and initiating graceful shutdown.

Current composition:

```cpp
services::TestcaseRunnerService service(
    std::make_shared<execution::UnimplementedExecutionEngine>()
);

server::GrpcServer rpc_server(
    config.ListenAddress(),
    service
);
```

Preserve this separation of responsibilities.

Do not unnecessarily rewrite `main.cpp`, the configuration system, or the logging infrastructure.

## 3. Protobuf contract

Create or update `proto/runner.proto` with the following contract:

```protobuf
syntax = "proto3";

package correcta.runner.v1;

import "google/protobuf/timestamp.proto";

service Runner {
  rpc Execute(ExecuteRequest) returns (stream ExecutionEvent);
  rpc Cancel(CancelExecutionRequest) returns (CancelExecutionResponse);
  rpc GetExecutionStatus(GetExecutionRequest) returns (ExecutionStatusResponse);
}

// Execution request

message ExecuteRequest {
  string execution_id = 1;
  string language = 2;
  string source_code = 3;

  repeated TestCase test_cases = 4;

  CompilationLimits compilation_limits = 5;
  uint64 max_output_bytes = 6;
  uint32 max_parallel_test_cases = 7;
}

message TestCase {
  string testcase_id = 1;
  string input = 2;

  uint64 time_limit_ms = 3;
  uint64 memory_limit_bytes = 4;
}

message CompilationLimits {
  uint64 time_limit_ms = 1;
  uint64 memory_limit_bytes = 2;
}

// Execution events

message ExecutionStartedPayload {}

message CompilationStartedPayload {}

message CompilationCompletedPayload {
  bool success = 1;
  optional string compiler_output = 2;
}

message TestCaseStartedPayload {
  string testcase_id = 1;
}

enum TestCaseTerminationReason {
  TEST_CASE_TERMINATION_REASON_UNSPECIFIED = 0;
  TEST_CASE_TERMINATION_REASON_NORMAL = 1;
  TEST_CASE_TERMINATION_REASON_TIME_LIMIT_EXCEEDED = 2;
  TEST_CASE_TERMINATION_REASON_MEMORY_LIMIT_EXCEEDED = 3;
  TEST_CASE_TERMINATION_REASON_OUTPUT_LIMIT_EXCEEDED = 4;
  TEST_CASE_TERMINATION_REASON_SIGNAL_TERMINATED = 5;
  TEST_CASE_TERMINATION_REASON_INTERNAL_ERROR = 6;
}

message TestCaseExecutionResult {
  optional int32 exit_code = 1;

  bytes stdout = 2;
  bytes stderr = 3;

  uint64 execution_time_ms = 4;
  uint64 memory_usage_bytes = 5;

  optional TestCaseTerminationReason termination_reason = 6;
  optional int32 signal_number = 7;
}

message TestCaseCompletedPayload {
  string testcase_id = 1;
  TestCaseExecutionResult result = 2;
}

message ExecutionCompletedPayload {}

message ExecutionFailedPayload {
  string error_message = 1;
}

message ExecutionCancelledPayload {}

message ExecutionEvent {
  string execution_id = 1;
  uint64 sequence_number = 2;
  google.protobuf.Timestamp occurred_at = 3;

  oneof payload {
    ExecutionStartedPayload execution_started = 4;
    CompilationStartedPayload compilation_started = 5;
    CompilationCompletedPayload compilation_completed = 6;
    TestCaseStartedPayload test_case_started = 7;
    TestCaseCompletedPayload test_case_completed = 8;
    ExecutionCompletedPayload execution_completed = 9;
    ExecutionFailedPayload execution_failed = 10;
    ExecutionCancelledPayload execution_cancelled = 11;
  }
}

// Cancellation

message CancelExecutionRequest {
  string execution_id = 1;
}

enum CancellationStatus {
  CANCELLATION_STATUS_UNSPECIFIED = 0;
  CANCELLATION_STATUS_CANCEL_REQUESTED = 1;
  CANCELLATION_STATUS_ALREADY_CANCELLING = 2;
  CANCELLATION_STATUS_ALREADY_COMPLETED = 3;
  CANCELLATION_STATUS_NOT_FOUND = 4;
  CANCELLATION_STATUS_INTERNAL_ERROR = 5;
}

message CancelExecutionResponse {
  CancellationStatus status = 1;
  optional string error_message = 2;
}

// Execution status and recovery

message GetExecutionRequest {
  string execution_id = 1;
}

enum ExecutionStatus {
  EXECUTION_STATUS_UNSPECIFIED = 0;
  EXECUTION_STATUS_ACCEPTED = 1;
  EXECUTION_STATUS_COMPILING = 2;
  EXECUTION_STATUS_RUNNING = 3;
  EXECUTION_STATUS_COMPLETED = 4;
  EXECUTION_STATUS_FAILED = 5;
  EXECUTION_STATUS_CANCELLING = 6;
  EXECUTION_STATUS_CANCELLED = 7;
  EXECUTION_STATUS_UNKNOWN = 8;
}

message TestCaseStatus {
  string testcase_id = 1;

  enum Status {
    UNSPECIFIED = 0;
    PENDING = 1;
    RUNNING = 2;
    COMPLETED = 3;
    CANCELLED = 4;
    SKIPPED = 5;
  }

  Status status = 2;
  optional TestCaseExecutionResult result = 3;
}

message ExecutionStatusResponse {
  string execution_id = 1;
  ExecutionStatus status = 2;
  optional string error_message = 3;

  repeated TestCaseStatus test_cases = 4;
}
```

Preserve field numbers and enum values. Do not reuse field numbers or rename existing wire fields without a compatibility reason.

## 4. Protobuf and gRPC C++ code generation

Integrate Protobuf and gRPC code generation into the existing CMake build.

Requirements:

- Discover Protobuf and gRPC through CMake package discovery.
- Generate `.pb.h`, `.pb.cc`, `.grpc.pb.h`, and `.grpc.pb.cc` from `runner.proto`.
- Use the installed `protoc` compiler and `grpc_cpp_plugin`.
- Ensure generated files are produced automatically during the build.
- Avoid requiring developers to manually invoke `protoc`.
- Avoid committing generated build artifacts unless the existing repository convention explicitly requires them.
- Make generated headers available to the application and service targets.
- Link the appropriate Protobuf and gRPC C++ libraries.
- Ensure changes work with the project's existing C++ standard, compiler settings, and build system.

Use proper CMake targets and dependencies rather than hardcoded system paths.

## 5. GrpcServer

Implement the server abstraction in:

- `runner/server/grpc_server.h`
- `runner/server/grpc_server.cpp`

Responsibilities:

- Accept a listen address and a `TestcaseRunnerService` reference or another appropriate service abstraction.
- Configure and construct a `grpc::Server` using `grpc::ServerBuilder`.
- Register the generated `correcta::runner::v1::Runner::Service` implementation.
- Start the server.
- Expose a blocking `Wait()` operation.
- Expose `Shutdown(std::chrono::milliseconds grace_period)` for graceful shutdown.
- Handle startup failures explicitly.
- Log meaningful server lifecycle events through the existing logging infrastructure.

The server abstraction owns the `grpc::Server` lifecycle.

Avoid putting execution business logic in this class.

Ensure that service and server lifetimes are safe: the registered service must remain alive for the entire lifetime of the gRPC server.

## 6. TestcaseRunnerService

Implement the service in:

- `runner/services/testcase_runner_service.h`
- `runner/services/testcase_runner_service.cpp`

The service must implement the generated:

`correcta::runner::v1::Runner::Service`

It must expose the three RPC methods:

### Execute

```cpp
grpc::Status Execute(
    grpc::ServerContext* context,
    const correcta::runner::v1::ExecuteRequest* request,
    grpc::ServerWriter<correcta::runner::v1::ExecutionEvent>* writer
) override;
```

Follow the actual generated method signature if it differs.

Responsibilities:

- Validate basic request structure.
- Reject missing execution IDs and invalid required fields.
- Delegate execution to the injected execution engine.
- Stream events through the supplied gRPC writer.
- Respect client cancellation through `ServerContext`.
- Return appropriate gRPC status codes for invalid requests and infrastructure errors.

Do not implement compilation or execution logic.

### Cancel

Implement the cancellation RPC.

For this initial foundation, delegate to the execution engine abstraction.

Return a meaningful response for supported cancellation outcomes.

Do not pretend cancellation succeeded if the underlying engine cannot perform it.

### GetExecutionStatus

Implement the execution status RPC.

Delegate status retrieval to the execution engine abstraction.

Return an appropriate status for unknown execution IDs and unsupported operations.

## 7. Execution engine abstraction

Inspect the existing:

- `runner/execution/unimplemented_execution_engine.h`
- Any corresponding `.cpp` implementation.
- Existing execution interfaces and models.

Preserve the separation between the gRPC transport layer and execution logic.

The service must depend on an abstraction, not a concrete execution implementation.

If the current interface does not support all three RPC operations, extend it minimally and consistently.

The `UnimplementedExecutionEngine` must remain a valid placeholder implementation.

It must not pretend to execute student code.

Return explicit unsupported-operation errors or equivalent results.

Do not introduce a complete execution engine as part of this task.

## 8. Error handling and gRPC status mapping

Use appropriate gRPC status codes.

Examples:

- `INVALID_ARGUMENT`: malformed or invalid request.
- `NOT_FOUND`: execution ID does not exist.
- `ALREADY_EXISTS`: execution ID already exists and cannot be started again.
- `CANCELLED`: operation interrupted by cancellation.
- `UNIMPLEMENTED`: functionality not implemented by the current engine.
- `INTERNAL`: unexpected internal failure.
- `RESOURCE_EXHAUSTED`: resource limits or capacity prevent accepting the request.
- `UNAVAILABLE`: service dependency unavailable.

Do not expose internal stack traces, filesystem paths, or sensitive execution details through RPC error messages.

Use structured logs with execution IDs for correlation.

## 9. Concurrency and lifecycle

The gRPC service must support concurrent RPC requests safely.

Requirements:

- Do not assume gRPC invokes service methods sequentially.
- Avoid mutable shared state without synchronization.
- Do not hold global locks while performing potentially long-running operations.
- Respect gRPC cancellation.
- Ensure shutdown does not destroy the service or execution engine while requests are still using them.
- Keep the configured graceful shutdown period.
- Avoid detached threads.
- Do not block the gRPC server's entire execution infrastructure with unbounded work.

The actual execution engine will later manage isolated compilation and testcase processes independently of the gRPC transport layer.

## 10. main.cpp integration

Preserve the current composition-root structure.

The application should continue to:

1. Block SIGINT and SIGTERM before creating threads.
2. Load configuration.
3. Initialize logging.
4. Instantiate the execution engine.
5. Inject it into `TestcaseRunnerService`.
6. Construct `GrpcServer`.
7. Start the signal waiter.
8. Wait for the server.
9. Gracefully shut down on SIGINT or SIGTERM.

Avoid unnecessary refactoring.

Check the return codes of `pthread_sigmask` and `sigwait` where appropriate. These functions return error codes directly rather than relying on `errno`.

Ensure the signal-waiting thread cannot remain blocked indefinitely during a normal shutdown path.

## 11. Tests

Add tests using the project's existing testing framework.

At minimum, cover:

- Protobuf generation as part of the build.
- Server startup and shutdown.
- Service registration.
- Invalid Execute requests.
- Unimplemented execution engine behavior.
- Unknown execution IDs.
- Cancellation behavior when execution is unsupported.
- Concurrent RPC requests where relevant.

Prefer testing service behavior independently from the actual network server when possible.

Add an integration test that starts a local gRPC server and invokes at least one RPC through a generated client stub.

Do not require Docker, Kubernetes, or an actual compiler to run these tests.

## 12. Scope exclusions

Do not implement:

- Student source compilation.
- Student process execution.
- `isolate` integration.
- Kata Containers integration.
- Kubernetes integration.
- Worker-to-Runner authentication or mTLS.
- Resource enforcement.
- Testcase output comparison.
- Evaluation scoring.
- Redis or PostgreSQL persistence.
- RabbitMQ or Kafka integration.

These belong to later implementation tasks.

## 13. Engineering constraints

- Follow existing naming conventions and directory structure.
- Prefer RAII and explicit ownership.
- Use smart pointers where ownership is shared.
- Avoid raw owning pointers.
- Avoid unnecessary abstractions and speculative extensibility.
- Avoid introducing new dependencies unless justified.
- Keep transport, application service, and execution engine responsibilities separate.
- Do not rewrite unrelated modules.
- Do not silently swallow errors.
- Do not leave placeholder implementations that report false success.

## 14. Acceptance criteria

The task is complete when:

1. The project configures successfully with CMake.
2. Protobuf and gRPC sources are generated automatically.
3. The Runner executable compiles and links.
4. The gRPC server starts on the configured listen address.
5. The generated Runner service is registered.
6. The three RPC methods are implemented and correctly delegate to the execution abstraction.
7. Unsupported execution operations return explicit errors rather than false success.
8. SIGINT and SIGTERM trigger graceful shutdown.
9. Tests pass.
10. Existing project functionality remains intact.

Before modifying files, inspect the repository and report the proposed changes briefly. Implement incrementally, run the build and tests, and report any remaining limitations.

## 15. Code style: vertical spacing

Use blank lines to separate the logical steps inside a function body. Apply these rules to all new and edited code, in every language in the repository.

- Put a blank line after a group of variable declarations, before the next statement (`if`, `try`, a call, a log line). Keep closely related declarations together in one group without blank lines between them.
- Put a blank line after a single-line guard clause such as `if (x) return;` or `if (x) throw ...;`.
- Put a blank line before and after `if`, `try`/`catch`, and loop blocks when other statements precede or follow them.
- Put a blank line after a `let` declaration that has no initializer.
- Put a blank line after a state assignment that begins a step, before the log line for that step.
- Put a blank line before a standalone log call that follows other statements, and after it when it is followed by an unrelated statement.
- Put a blank line before `return` when it follows other statements in the same block. Exception: a block with only two lines (one statement plus `return`) stays compact.
- Put a blank line after a local function or closure definition, before the code that uses it. Inside a closure, separate cleanup statements from the final `resolve()` or `return` with a blank line.
- Keep a short final sequence that completes one step together, for example `log.info("rpc_completed", ...)` followed by `call.end()`.

Example:

```ts
const id = call.request.execution_id;
const invalid = validateExecutionId(id);

if (invalid) {
  const failure = { code: grpc.status.INVALID_ARGUMENT, details: invalid };

  logFailure(rpc, id, failure);
  callback(failure);

  return;
}

let response: Res;

try {
  response = await handler(id);
} catch (error) {
  if (aborted) {
    log.info("rpc_cancelled", { rpc, execution_id: id });
    return;
  }

  const failure = toFailure(rpc, id, error);

  logFailure(rpc, id, failure);
  callback(failure);

  return;
}

log.info("rpc_completed", { rpc, execution_id: id });
callback(null, response);
```
