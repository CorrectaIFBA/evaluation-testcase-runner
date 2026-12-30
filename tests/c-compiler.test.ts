import { describe, expect, mock, test } from "bun:test";
import { join } from "node:path";
import { compileC, type CompilationSources } from "../src/execution/compilation/c-compiler";
import type { SandboxResult, SandboxRun } from "../src/sandbox";
import { neverAborted, RecordingSandbox, sandboxResult, spyLog, withTempDir } from "./support";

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

  test("compiles the source and the harness in separate boxes and links the objects", async () => {
    await withTempDir(async (dir) => {
      const harnessOnDisk: boolean[] = [];
      const sandbox = new RecordingSandbox(async () => {
        harnessOnDisk.push(await Bun.file(join(dir, "harness.c")).exists());

        return sandboxResult({ timeMs: 300 });
      });

      await compileC(sandbox, { sourceCode: "source", harness: "harness" }, dir, LIMITS, neverAborted());

      expect(sandbox.runs.map((run) => run.inputs)).toEqual([["source.c"], ["harness.c"], ["source.o", "harness.o"]]);
      expect(sandbox.runs.map((run) => run.outputs)).toEqual([["source.o"], ["harness.o"], ["program"]]);
      expect(sandbox.runs.map((run) => run.limits.timeLimitMs)).toEqual([1000, 700, 400]);
      expect(harnessOnDisk).toEqual([false, true, true]);
    });
  });

  test("harness diagnostics are logged, never returned", async () => {
    const warn = spyLog("warn");
    const respond = (exitCode: number) => (run: SandboxRun) =>
      run.inputs[0] === "harness.c" ? sandboxResult({ exitCode, stderr: "SECRET" }) : sandboxResult({ stderr: "note" });
    const outcome = (exitCode: number) =>
      withTempDir((dir) =>
        compileC(new RecordingSandbox(respond(exitCode)), { sourceCode: "s", harness: "h" }, dir, LIMITS, neverAborted()),
      );

    expect(await outcome(0)).toEqual({ success: true, output: "note\nnote" });
    expect(await outcome(1)).toEqual({ success: false, output: "the question harness could not be compiled" });
    expect(warn).toHaveBeenCalledTimes(1);
    mock.restore();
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
