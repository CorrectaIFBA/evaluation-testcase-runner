import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { compileC, type CompilationSources } from "../src/execution/compilation/c-compiler";
import type { SandboxResult } from "../src/sandbox";
import { neverAborted, RecordingSandbox, sandboxResult, withTempDir } from "./support";

const LIMITS = { timeLimitMs: 1000, memoryLimitBytes: 2048, maxOutputBytes: 512 };

const compile = (result: SandboxResult, sources: CompilationSources = { sourceCode: "source", harness: null }) =>
  withTempDir(async (dir) => {
    const sandbox = new RecordingSandbox(() => result);
    const outcome = await compileC(sandbox, sources, dir, LIMITS, neverAborted());
    const files = Object.fromEntries(
      await Promise.all(sandbox.runs[0]!.inputs.map(async (name) => [name, await Bun.file(join(dir, name)).text()] as const)),
    );

    return { outcome, run: sandbox.runs[0]!, files };
  });

describe("compileC", () => {
  test("writes the source and asks the sandbox for the binary, within the limits", async () => {
    const { outcome, run, files } = await compile(sandboxResult());

    expect(outcome).toEqual({ success: true, output: "" });
    expect(files).toEqual({ "source.c": "source" });
    expect(run.command).toEqual(["/usr/bin/gcc", "-std=gnu17", "-O2", "-pipe", "-o", "program", "source.c", "-lm"]);
    expect(run.outputs).toEqual(["program"]);
    expect(run.limits).toEqual({ ...LIMITS, maxFileBytes: 64 * 1024 * 1024, maxProcesses: 16 });
    expect(run.audit).toBeFalsy();
  });

  test("compiles the harness as a second translation unit", async () => {
    const { run, files } = await compile(sandboxResult(), { sourceCode: "source", harness: "harness" });

    expect(files).toEqual({ "source.c": "source", "harness.c": "harness" });
    expect(run.command.slice(-3)).toEqual(["source.c", "harness.c", "-lm"]);
  });

  test("a compiler error is a failed result with stdout and stderr", async () => {
    const { outcome } = await compile(sandboxResult({ exitCode: 1, stdout: "out;", stderr: "err" }));

    expect(outcome).toEqual({ success: false, output: "out;err" });
  });

  test.each([
    ["time_limit", "compilation time limit exceeded"],
    ["memory_limit", "compilation memory limit exceeded"],
    ["output_limit", "[output truncated]"],
  ] as const)("%s fails and appends a note", async (termination, note) => {
    expect((await compile(sandboxResult({ termination, stderr: "partial" }))).outcome).toEqual({ success: false, output: `partial\n${note}` });
    expect((await compile(sandboxResult({ termination }))).outcome.output).toBe(note);
  });

  test("a compiler killed by a signal fails", async () => {
    expect((await compile(sandboxResult({ termination: "signaled", exitCode: undefined, signal: 11 }))).outcome.success).toBe(false);
  });

  test("a missing gcc is an error, not a compilation result", async () => {
    await expect(compile(sandboxResult({ exitCode: 127 }))).rejects.toThrow("/usr/bin/gcc is not available");
  });
});
