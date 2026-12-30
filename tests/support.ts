import { spyOn } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { log } from "../src/common";
import type { ValidatedRequest } from "../src/execution";
import type { StoredExecution } from "../src/execution/model/stored-execution";
import type { Sandbox, SandboxResult, SandboxRun } from "../src/sandbox";

const bytes = (text: string) => new TextEncoder().encode(text);

export const neverAborted = () => new AbortController().signal;

export function sandboxResult(overrides: Partial<Omit<SandboxResult, "stdout" | "stderr">> & { stdout?: string; stderr?: string } = {}): SandboxResult {
  const { stdout = "", stderr = "", ...rest } = overrides;

  return { termination: "normal", exitCode: 0, timeMs: 1, memoryBytes: 1024, ...rest, stdout: bytes(stdout), stderr: bytes(stderr) };
}

export function sandboxRun(overrides: Partial<SandboxRun> = {}): SandboxRun {
  return {
    command: ["./program"],
    workDir: "/nonexistent",
    inputs: [],
    outputs: [],
    stdin: "",
    limits: { timeLimitMs: 5000, memoryLimitBytes: 1024 ** 3, maxOutputBytes: 1024, maxFileBytes: 1024 * 1024, maxProcesses: 1 },
    signal: neverAborted(),
    ...overrides,
  };
}

/** Records every run and answers with `respond`, without starting any process. */
export class RecordingSandbox implements Sandbox {
  readonly runs: SandboxRun[] = [];

  constructor(private readonly respond: (run: SandboxRun) => SandboxResult | Promise<SandboxResult> = () => sandboxResult()) {}

  async run(run: SandboxRun): Promise<SandboxResult> {
    this.runs.push(run);

    return this.respond(run);
  }
}

export function validatedRequest(overrides: Partial<ValidatedRequest> = {}): ValidatedRequest {
  return {
    executionId: "e1",
    language: "C",
    sourceCode: "int main(void) { return 0; }",
    harness: null,
    testCases: ["t1", "t2"].map((id) => ({ id, input: "", timeLimitMs: 1000, memoryLimitBytes: 1024 * 1024 })),
    compilation: { timeLimitMs: 1000, memoryLimitBytes: 1024 * 1024 },
    maxOutputBytes: 1024,
    maxParallelTestCases: 1,
    ...overrides,
  };
}

export function storedExecution(overrides: Partial<StoredExecution> = {}): StoredExecution {
  return {
    execution_id: "e1",
    status: "ACCEPTED",
    sequence_number: 0,
    test_cases: [{ testcase_id: "t1", status: "PENDING" }, { testcase_id: "t2", status: "PENDING" }],
    created_at: new Date(0),
    updated_at: new Date(0),
    ...overrides,
  };
}

export async function withTempDir<T>(task: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "unit-"));

  try {
    return await task(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Writes an executable shell script that stands in for an external binary. */
export async function writeScript(path: string, body: string): Promise<string> {
  await Bun.write(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);

  return path;
}

/** Silences a log method and exposes its calls. Undo with `mock.restore()`. */
export const spyLog = (method: keyof typeof log) => spyOn(log, method).mockImplementation(() => {});
