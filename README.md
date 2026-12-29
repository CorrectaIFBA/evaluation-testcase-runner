# Correcta Evaluation Testcase Runner

Bun/TypeScript gRPC service that receives execution requests from the Evaluation Testcase Worker
and streams execution events back. `SandboxedExecutionEngine` compiles C sources with gcc and runs
each test case in a sandbox (isolate, or an unisolated local sandbox for development). Execution state
lives in memory: `Cancel` and `GetExecutionStatus` only know executions started by this process.

## Layout

```text
proto/runner.proto           API contract (source of truth, loaded at runtime)
src/main.ts                  Composition root
src/generated/               TS types from proto-loader-gen-types (generated, git-ignored)
src/proto/                   Loads the proto; re-exports generated types under server-side names
src/common/                  Env config, Runner limits, signale logging
src/grpc/                    Transport: maps RPCs to the ExecutionEngine
  server/                    GrpcServer: bind, start, graceful shutdown, message size cap
  service/                   Runner handlers, event sink, engine error to gRPC status
  validation/                ExecuteRequest checks against Runner limits
src/execution/               Execution engine
  engine/                    ExecutionEngine contract + SandboxedExecutionEngine (lifecycle, cancel, status)
  model/                     ValidatedRequest, stored execution state
  compilation/               C compilation in the sandbox
  testing/                   Test case runs, parallel queue
  repository/                Execution state storage (in memory)
src/sandbox/                 Runs one command under limits
  isolate/                   isolate boxes, per-box tmpfs, meta parsing, audit supervisor
  local/                     Unisolated development sandbox
audit/runner-audit.c         Reports what a sandboxed program was refused (seccomp user notification)
tests/                       bun:test suites (unit + in-process gRPC integration)
```

Each package under `src/` exposes its public API through `index.ts`. Code in another package
imports that index, never a file inside the package. Dependencies point one way:
`grpc` → `execution` → `sandbox` → `common`. `grpc` and `execution` also use `proto`.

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
same options `src/proto/index.ts` passes to `loadSync`. Generated files are type-only: `bun run start`
and the Docker image work without them. Run `proto:gen` after editing `proto/runner.proto`.

## Configuration

| Variable           | Default   | Meaning                                       |
|--------------------|-----------|-----------------------------------------------|
| `RUNNER_HOST`      | `0.0.0.0` | Listen host                                   |
| `RUNNER_PORT`      | `50051`   | Listen port                                   |
| `RUNNER_LOG_LEVEL` | `info`    | `trace debug info warning error critical off` |
| `RUNNER_MAX_EXECUTIONS` | `4`  | Executions running at once; one more gets `RESOURCE_EXHAUSTED` |

### Capacity

At most `RUNNER_MAX_EXECUTIONS` executions run at once. `Execute` for one more fails at once with
`RESOURCE_EXHAUSTED` ("runner at capacity"), before anything is recorded, so evaluation-worker sends
it to another runner or puts it back in its retry queue. The runner is the only one that knows its
own load, so it is the one that refuses: several worker replicas can share runners without
coordinating. Inside the cap, sandboxed runs still share `RUNNER_SANDBOX_SLOTS` (see Sandbox).
Keep the worker's slots for this runner (`correcta.io/runner-slots` pod annotation,
`correcta.runner-slots` container label, or `ENV_RUNNER_DEFAULT_SLOTS`) equal to this value.

Execution ids are remembered after the execution ends (`ALREADY_EXISTS` on reuse). The worker
sends `<dispatcherId>:<run>` so a dispatch it runs again gets a new id.

### Execution limits

Every `ExecuteRequest` is checked against Runner-owned limits before it reaches the engine.
Resource limits (time, memory, output) above a cap are rejected with `INVALID_ARGUMENT`, so grading
never runs under limits other than the ones the teacher configured. `max_parallel_test_cases` is
only a performance hint: `0` becomes `1`, and values above the cap are clamped to it.

| Variable                              | Default      | Cap on                                        |
|---------------------------------------|--------------|-----------------------------------------------|
| `RUNNER_LANGUAGES`                    | `C`          | Allowed languages (comma list, may only narrow) |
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

### Harness

`harness` is optional C code compiled as a second translation unit (`harness.c`) and linked with
the student's `source.c`. Use it when the exercise asks for a function instead of a full program:
the harness holds `main`, reads the test case input from stdin, calls the student's function
(declared by a prototype in the harness) and prints the result. An empty `harness` means
`source_code` is a full program. `harness` has the same cap as `source_code`
(`RUNNER_MAX_SOURCE_BYTES`). Student code that also defines `main`, or a non-`static` symbol with the
same name as one in the harness, fails at link time and is reported as a compilation failure.
Compiler diagnostics can quote harness lines, so do not put secrets in the harness.

### Sandbox

Compilation and every test case run in a sandbox. Each run gets its own sandbox; at most
`RUNNER_SANDBOX_SLOTS` run at once across all executions (of the at most `RUNNER_MAX_EXECUTIONS`
admitted), and the rest wait in a queue.
Within one execution, test cases run up to `max_parallel_test_cases` at a time.

| Variable                      | Default   | Meaning                                                   |
|-------------------------------|-----------|-----------------------------------------------------------|
| `RUNNER_SANDBOX`              | `isolate` | `isolate`, or `local` for development (no isolation)      |
| `RUNNER_SANDBOX_SLOTS`        | `4`       | Concurrent sandboxed runs (isolate boxes)                 |
| `RUNNER_ISOLATE_PATH`         | `isolate` | isolate binary                                            |
| `RUNNER_AUDIT_PATH`           | `runner-audit` | Helper that reports blocked attempts, built from `audit/` |
| `RUNNER_ISOLATE_FIRST_BOX_ID` | `0`       | Boxes `first .. first + slots - 1` are used               |
| `RUNNER_ISOLATE_BOX_BYTES`    | `268435456` | Size of each box's tmpfs (min 1 MiB)                    |

`isolate` needs isolate 2.x installed setuid root with cgroup v2 (`--cg`). The server refuses to
start when it or `runner-audit` is missing.

If the sandbox cannot start a program, the execution fails with `INTERNAL` instead of reporting a
normal end with exit code 126 or 127.

#### UIDs

isolate limits processes with `RLIMIT_NPROC`, which the kernel counts per UID on the whole machine.
Runners that share a kernel (plain containers on one node, unlike Kata) must therefore not share box
UIDs. `docker/entrypoint.sh` draws a random block of 1000 UIDs at every start, one of two million.

#### Blocked attempts

Each test case runs under a seccomp filter that reports attempts to `runner-audit`, outside the box
(`audit/runner-audit.c`). The runner logs one line per distinct attempt when the test case ends:

```text
event=blocked_attempt execution_id=e1 testcase_id=t1 kind=network syscall=connect target=203.0.113.10:443 reason="no network" count=2
event=limit_exceeded execution_id=e1 testcase_id=t1 limit=memory_limit
```

| `kind`      | Reported                                                                               |
|-------------|----------------------------------------------------------------------------------------|
| `process`   | `fork`, threads                                                                        |
| `network`   | Connecting or sending to an IP address, the box's own loopback included                |
| `file`      | Opening a file that is hidden, read-only or not permitted                              |
| `privilege` | `mount`, `ptrace`, `chroot`, `unshare`, `setuid(0)`, device nodes, ... (refused here, `EPERM`) |

`limit_exceeded` covers time, memory and output, so filling the disk shows up there when it ends the
program. The log does not change the grade, and it is only a log: nothing reaches the client.
At most 32 distinct attempts are listed per test case; the rest are counted in one `kind=other` line.
`target` is chosen by the program: control characters are replaced and it is cut at 200 characters.

Not reported: calls isolate's own filter refuses first (`io_uring`, vsock, `keyctl`), a write that
fails with `ENOSPC`, file calls other than opening, a device whose driver
refuses to open although its file permissions allow it (`/dev/kmsg`), and the compilation. 32-bit system calls would
escape the filter, so they kill the program.

Each box path is mounted as a tmpfs of `RUNNER_ISOLATE_BOX_BYTES` for the duration of one run. It
holds the program's working directory and its `/tmp`, including the input files, the compiled binary
and the captured stdout and stderr. A program that writes past the size gets `ENOSPC`, so it cannot
fill the node disk. `--fsize` still limits each single file. Size the box for the largest binary
(64 MiB) plus twice `RUNNER_MAX_OUTPUT_BYTES`. Mounting needs `mount`/`umount` and `CAP_SYS_ADMIN`
in the Runner process. tmpfs pages are memory: budget `RUNNER_SANDBOX_SLOTS × RUNNER_ISOLATE_BOX_BYTES`
in the pod memory limit. `local` runs gcc and student programs as the Runner user with only
`ulimit` limits: never use it with untrusted code.

Logs use [signale](https://github.com/klaussinani/signale), one `event=... key=value` line per event.
`SIGINT`/`SIGTERM` start graceful shutdown (10 s grace); a second signal exits immediately.
Transport is plaintext gRPC; security is a deployment concern for now.

## Docker

```bash
docker build -t correcta/evaluation-testcase-runner:dev .
docker run --rm --privileged -p 50051:50051 correcta/evaluation-testcase-runner:dev
```

The image ships isolate 2.7 from `vendor/isolate/isolate`, a binary committed to this repository.
`vendor/isolate/SOURCE` records the upstream commit and checksum. To rebuild it (for example after
changing the `oven/bun` base image), run `scripts/build-isolate.sh` and commit the result. The script
builds in the base image with Docker, so the binary matches the image's glibc, libcap and libseccomp.
isolate is GPL-2.0 (`vendor/isolate/LICENSE`): anyone who receives the image is entitled to its source.

The container runs as root and must be privileged. `docker/entrypoint.sh` moves the Runner into a
leaf cgroup and creates `/sys/fs/cgroup/isolate` with the memory controller for `isolate --cg`
(configuration: `docker/isolate.cf`). The per-box tmpfs mounts also need `CAP_SYS_ADMIN`. With
`RUNNER_SANDBOX=local` the entrypoint skips the cgroup setup.

## Try it

With [grpcurl](https://github.com/fullstorydev/grpcurl) (no reflection, so pass the proto):

```bash
grpcurl -plaintext -import-path proto -proto runner.proto \
  -d '{"execution_id":"e1"}' localhost:50051 correcta.runner.v1.Runner/Cancel
```
