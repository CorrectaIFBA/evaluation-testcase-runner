import { describe, expect, test } from "bun:test";
import { isolateRunArgs } from "../src/sandbox/isolate/isolate-args";
import { tmpfsOptions } from "../src/sandbox/isolate/box-tmpfs";
import { parseAuditReport } from "../src/sandbox/isolate/isolate-audit";
import { parseMeta, resultFromMeta } from "../src/sandbox/isolate/isolate-meta";

const output = (text = "", truncated = false) => ({ bytes: Buffer.from(text), truncated });

describe("isolate meta", () => {
  test("parses key:value lines, keeping colons in values", () => {
    expect(parseMeta("time:0.012\nmessage:Caught fatal signal 11: x\n\n")).toEqual({
      time: "0.012",
      message: "Caught fatal signal 11: x",
    });
  });

  test("normal exit with code", () => {
    const result = resultFromMeta(parseMeta("time:0.250\ncg-mem:2048\nexitcode:3\nstatus:RE\n"), output("out"), output());

    expect(result).toMatchObject({ termination: "normal", exitCode: 3, timeMs: 250, memoryBytes: 2048 * 1024 });
  });

  test("classifies time, memory, output and signal terminations", () => {
    const termination = (text: string, truncated = false) => resultFromMeta(parseMeta(text), output("", truncated), output()).termination;

    expect(termination("status:TO\nkilled:1\n")).toBe("time_limit");
    expect(termination("status:SG\nexitsig:9\ncg-oom-killed:1\n")).toBe("memory_limit");
    expect(termination("status:SG\nexitsig:25\n")).toBe("output_limit");
    expect(termination("exitcode:0\n", true)).toBe("output_limit");
    expect(termination("status:SG\nexitsig:11\n")).toBe("signaled");
  });
});

describe("isolate arguments", () => {
  test("map limits to isolate flags", () => {
    const args = isolateRunArgs(7, "/w/meta", {
      command: ["./program"],
      workDir: "/w",
      inputs: [],
      outputs: [],
      stdin: "",
      limits: { timeLimitMs: 1500, memoryLimitBytes: 64 * 1024 * 1024, maxOutputBytes: 2048, maxFileBytes: 1000, maxProcesses: 1 },
      signal: new AbortController().signal,
    });

    expect(args).toContain("--box-id=7");
    expect(args).toContain("--time=1.5");
    expect(args).toContain("--wall-time=4");
    expect(args).toContain("--cg-mem=65536");
    expect(args).toContain("--fsize=2");
    expect(args).toContain("--processes=1");
    expect(args).toContain("--dir=dev/shm:tmp");
    expect(args.slice(-3)).toEqual(["--run", "--", "./program"]);
  });
});

describe("isolate audit report", () => {
  const attempt = { kind: "network", syscall: "connect", target: "203.0.113.10:443", reason: "no network", count: 2 } as const;
  const report = (fields: object) => JSON.stringify({ attached: true, exec_error: 0, unlisted: 0, attempts: [], ...fields });

  test("returns the attempts of a program that started", () => {
    expect(parseAuditReport(report({ attempts: [attempt] }))).toEqual({ started: true, execError: 0, blocked: [attempt] });
  });

  test("tells a program that never started, with the errno of exec", () => {
    expect(parseAuditReport(report({ attached: false, exec_error: 11 }))).toEqual({ started: false, execError: 11, blocked: [] });
  });

  test("keeps the count of attempts that did not fit in the list", () => {
    expect(parseAuditReport(report({ attempts: [attempt], unlisted: 5 })).blocked).toEqual([attempt, { kind: "other", syscall: "", target: "", reason: "too many distinct attempts", count: 5 }]);
  });

  test("rejects a broken report", () => {
    expect(() => parseAuditReport("")).toThrow();
    expect(() => parseAuditReport(report({ attempts: [{ ...attempt, kind: "unknown" }] }))).toThrow();
  });
});

describe("isolate box tmpfs", () => {
  test("options set the size and keep the box owner and mode", () => {
    expect(tmpfsOptions(256 * 1024 * 1024, { uid: 60007, gid: 60007, mode: 0o755 })).toBe(
      "size=268435456,nr_inodes=16384,mode=755,uid=60007,gid=60007,nosuid,nodev",
    );
  });
});
