import { describe, expect, test } from "bun:test";
import { isolateRunArgs } from "../src/sandbox/isolate/isolate-args";
import { tmpfsOptions } from "../src/sandbox/isolate/box-tmpfs";
import { parseMeta, resultFromMeta } from "../src/sandbox/isolate/isolate-meta";
import { Pool } from "../src/sandbox/pool";
import { runQueue } from "../src/execution/testing/test-case-queue";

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
    expect(args.slice(-3)).toEqual(["--run", "--", "./program"]);
  });
});

describe("isolate box tmpfs", () => {
  test("options set the size and keep the box owner and mode", () => {
    expect(tmpfsOptions(256 * 1024 * 1024, { uid: 60007, gid: 60007, mode: 0o755 })).toBe(
      "size=268435456,mode=755,uid=60007,gid=60007,nosuid,nodev",
    );
  });
});

describe("Pool", () => {
  test("waiters get released items in order and abort leaves the queue", async () => {
    const pool = new Pool([1]);
    const order: string[] = [];
    const aborted = new AbortController();

    const first = pool.use(new AbortController().signal, async () => {
      await Bun.sleep(20);
      order.push("first");
    });
    const cancelled = pool.use(aborted.signal, async () => order.push("cancelled"));
    const second = pool.use(new AbortController().signal, async () => order.push("second"));

    aborted.abort();

    await Promise.allSettled([first, cancelled, second]);

    expect(order).toEqual(["first", "second"]);
  });
});

describe("runQueue", () => {
  test("never exceeds parallelism and processes every item once", async () => {
    let active = 0;
    let peak = 0;
    const seen: number[] = [];

    await runQueue([1, 2, 3, 4, 5], 2, new AbortController().signal, async (item) => {
      active++;
      peak = Math.max(peak, active);
      await Bun.sleep(5);
      seen.push(item);
      active--;
    });

    expect(peak).toBe(2);
    expect(seen.sort()).toEqual([1, 2, 3, 4, 5]);
  });

  test("first failure stops remaining items and rejects after in-flight work", async () => {
    const seen: number[] = [];

    const promise = runQueue([1, 2, 3, 4], 1, new AbortController().signal, async (item) => {
      seen.push(item);

      if (item === 2) throw new Error("boom");
    });

    await expect(promise).rejects.toThrow("boom");
    expect(seen).toEqual([1, 2]);
  });
});
