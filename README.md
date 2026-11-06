# Correcta Evaluation Testcase Runner

Bun/TypeScript gRPC service that receives execution requests from the Evaluation Testcase Worker
and streams execution events back. Compilation, sandboxing and execution are not implemented yet:
`UnimplementedExecutionEngine` answers every RPC with `UNIMPLEMENTED`.

The previous C++ implementation is kept in `legacy-cpp/` for reference.

## Layout

```text
proto/runner.proto        API contract (source of truth, loaded at runtime)
src/proto.ts              Loads the proto; re-exports generated types under server-side names
src/generated/            TS types from proto-loader-gen-types (generated, git-ignored)
src/common/               Env config, signale logging
src/execution/            ExecutionEngine interface + UnimplementedExecutionEngine
src/services/             Request validation, gRPC adapter (createRunnerService)
src/server/               GrpcServer: bind, start, graceful shutdown
src/main.ts               Composition root
tests/                    bun:test suites (unit + in-process gRPC integration)
```

Plug in a real engine by implementing `ExecutionEngine` and passing it to `createRunnerService`
in `src/main.ts`. Engines signal expected failures by throwing `EngineError`; anything else
becomes a generic `INTERNAL` (details are logged, never sent to the client).

## Run

```bash
bun install
bun run proto:gen    # generate src/generated/ from proto/runner.proto
bun run start        # listens on 0.0.0.0:50051
bun run test         # regenerates types, then runs bun test
bun run typecheck    # regenerates types, then runs tsc
```

Types are generated with `proto-loader-gen-types` (ships with `@grpc/proto-loader`), using the
same options `src/proto.ts` passes to `loadSync`. Generated files are type-only: `bun run start`
and the Docker image work without them. Run `proto:gen` after editing `proto/runner.proto`.

## Configuration

| Variable           | Default   | Meaning                                       |
|--------------------|-----------|-----------------------------------------------|
| `RUNNER_HOST`      | `0.0.0.0` | Listen host                                   |
| `RUNNER_PORT`      | `50051`   | Listen port                                   |
| `RUNNER_LOG_LEVEL` | `info`    | `trace debug info warning error critical off` |

### Execution limits

Every `ExecuteRequest` is checked against Runner-owned limits before it reaches the engine.
Resource limits (time, memory, output) above a cap are rejected with `INVALID_ARGUMENT`, so grading
never runs under limits other than the ones the teacher configured. `max_parallel_test_cases` is
only a performance hint: `0` becomes `1`, and values above the cap are clamped to it.

| Variable                              | Default      | Cap on                                        |
|---------------------------------------|--------------|-----------------------------------------------|
| `RUNNER_LANGUAGES`                    | `cpp`        | Allowed languages (comma list, may only narrow) |
| `RUNNER_MAX_SOURCE_BYTES`             | `262144`     | `source_code` size, UTF-8 bytes               |
| `RUNNER_MAX_TEST_CASES`               | `100`        | Number of test cases                          |
| `RUNNER_MAX_INPUT_BYTES`              | `262144`     | `input` size per test case, UTF-8 bytes       |
| `RUNNER_MAX_TEST_CASE_TIME_MS`        | `10000`      | `time_limit_ms` per test case                 |
| `RUNNER_MAX_TEST_CASE_MEMORY_BYTES`   | `536870912`  | `memory_limit_bytes` per test case            |
| `RUNNER_MAX_COMPILATION_TIME_MS`      | `30000`      | `compilation_limits.time_limit_ms`            |
| `RUNNER_MAX_COMPILATION_MEMORY_BYTES` | `1073741824` | `compilation_limits.memory_limit_bytes`       |
| `RUNNER_MAX_OUTPUT_BYTES`             | `16777216`   | `max_output_bytes`                            |
| `RUNNER_MAX_PARALLEL_TEST_CASES`      | `4`          | `max_parallel_test_cases` (clamped)           |

All resource limits must be greater than 0. The server's `grpc.max_receive_message_length` is derived
from the source, input and test case limits plus headroom, so an oversized request fails with
`RESOURCE_EXHAUSTED` at the transport, before it is decoded.

Logs use [signale](https://github.com/klaussinani/signale), one `event=... key=value` line per event.
`SIGINT`/`SIGTERM` start graceful shutdown (10 s grace); a second signal exits immediately.
Transport is plaintext gRPC; security is a deployment concern for now.

## Docker

```bash
docker build -t correcta/evaluation-testcase-runner:dev .
docker run --rm -p 50051:50051 correcta/evaluation-testcase-runner:dev
```

## Try it

With [grpcurl](https://github.com/fullstorydev/grpcurl) (no reflection, so pass the proto):

```bash
grpcurl -plaintext -import-path proto -proto runner.proto \
  -d '{"execution_id":"e1"}' localhost:50051 correcta.runner.v1.Runner/Cancel
```
