import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { copyIntoBox, copyOutOfBox, readBoxOutput } from "../src/sandbox/isolate/box-files";
import * as boxTmpfs from "../src/sandbox/isolate/box-tmpfs";
import { IsolateAudit, type AuditReport } from "../src/sandbox/isolate/isolate-audit";
import { IsolateBox } from "../src/sandbox/isolate/isolate-box";
import * as isolateProcess from "../src/sandbox/isolate/isolate-process";
import { IsolateSandbox } from "../src/sandbox/isolate/isolate-sandbox";
import * as commands from "../src/sandbox/run-command";
import { sandboxResult, sandboxRun, withTempDir, writeScript } from "./support";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// Neither isolate nor root is needed: scripts and spies stand in for the external binaries.
afterEach(() => mock.restore());

describe("runCommand", () => {
  test("returns stdout", async () => {
    expect(await commands.runCommand("sh", ["-c", "echo out; echo noise >&2"])).toBe("out\n");
  });

  test("a non-zero exit rejects with the command and stderr", async () => {
    await expect(commands.runCommand("sh", ["-c", "echo bad >&2; exit 4"])).rejects.toThrow("sh -c echo bad >&2; exit 4 failed: bad");
  });
});

describe("box files", () => {
  test("copies inputs and stdin into the box", () =>
    withTempDir(async (dir) => {
      await Bun.write(join(dir, "work/program"), "binary");
      await fs.mkdir(join(dir, "box"));
      await copyIntoBox(join(dir, "box"), sandboxRun({ workDir: join(dir, "work"), inputs: ["program"], stdin: "1 2" }));

      expect(await Bun.file(join(dir, "box/program")).text()).toBe("binary");
      expect(await Bun.file(join(dir, "box/.stdin")).text()).toBe("1 2");
    }));

  test("copies outputs back and ignores the ones that were not created", () =>
    withTempDir(async (dir) => {
      await Bun.write(join(dir, "box/program"), "binary");
      await fs.mkdir(join(dir, "work"));
      await copyOutOfBox(join(dir, "box"), sandboxRun({ workDir: join(dir, "work"), outputs: ["missing", "program"] }));

      expect(await fs.readdir(join(dir, "work"))).toEqual(["program"]);
    }));

  test("reads outputs up to the limit; a missing file is empty", () =>
    withTempDir(async (dir) => {
      await Bun.write(join(dir, ".stdout"), "abcdef");

      const capped = await readBoxOutput(dir, 4);
      const exact = await readBoxOutput(dir, 6);

      expect([text(capped.stdout.bytes), capped.stdout.truncated]).toEqual(["abcd", true]);
      expect([text(exact.stdout.bytes), exact.stdout.truncated]).toEqual(["abcdef", false]);
      expect([text(capped.stderr.bytes), capped.stderr.truncated]).toEqual(["", false]);
    }));
});

describe("mountBoxTmpfs", () => {
  // A mounted tmpfs hides the previous content of the box, so the fake mount removes its root.
  const fakeCommands = (hidesRoot: boolean) =>
    spyOn(commands, "runCommand").mockImplementation(async (binary, args) => {
      if (binary === "mount" && hidesRoot) await fs.rmdir(join(args.at(-1)!, "box"));

      return "";
    });

  test("mounts over the box, recreates the root with its mode, and unmounts on request", () =>
    withTempDir(async (boxPath) => {
      const root = join(boxPath, "box");

      await fs.mkdir(root);
      await fs.chmod(root, 0o700);

      const run = fakeCommands(true);
      const unmount = await boxTmpfs.mountBoxTmpfs(boxPath, root, 4096);

      expect((await fs.stat(root)).mode & 0o7777).toBe(0o700);
      expect(run.mock.calls).toEqual([["mount", ["-t", "tmpfs", "-o", expect.stringContaining("size=4096,"), "tmpfs", boxPath]]]);

      await unmount();

      expect(run.mock.calls.at(-1)).toEqual(["umount", ["--lazy", boxPath]]);
    }));

  test("unmounts if the root cannot be recreated", () =>
    withTempDir(async (boxPath) => {
      await fs.mkdir(join(boxPath, "box"));

      const run = fakeCommands(false);

      await expect(boxTmpfs.mountBoxTmpfs(boxPath, join(boxPath, "box"), 4096)).rejects.toThrow("EEXIST");
      expect(run.mock.calls.map(([binary]) => binary)).toEqual(["mount", "umount"]);
    }));
});

describe("runIsolate", () => {
  /** Runs a fake isolate whose `$meta` is the path given in --meta. */
  const isolate = (body: string, signal = new AbortController().signal) =>
    withTempDir(async (workDir) => {
      const binary = await writeScript(join(workDir, "isolate"), `for arg; do case $arg in --meta=*) meta=\${arg#--meta=};; esac; done\n${body}`);

      return isolateProcess.runIsolate(binary, 3, sandboxRun({ workDir, signal }));
    });

  test("returns the metadata, even when the command itself failed", async () => {
    expect(await isolate("printf 'status:RE\\nexitcode:1\\n' > $meta; exit 1")).toEqual({ status: "RE", exitcode: "1" });
  });

  test("an internal error of isolate rejects with its message or exit code", async () => {
    await expect(isolate("printf 'status:XX\\nmessage:no cgroup\\n' > $meta; exit 1")).rejects.toThrow("isolate internal error: no cgroup");
    await expect(isolate(": > $meta; exit 2")).rejects.toThrow("isolate internal error: exit code 2");
  });

  test("a signal aborted beforehand rejects without starting isolate", () =>
    withTempDir(async (workDir) => {
      const binary = await writeScript(join(workDir, "isolate"), "exit 0");
      const spawn = spyOn(Bun, "spawn");
      const signal = AbortSignal.abort(new Error("cancelled"));

      await expect(isolateProcess.runIsolate(binary, 3, sandboxRun({ workDir, signal }))).rejects.toThrow("cancelled");
      expect(spawn).not.toHaveBeenCalled();
    }));

  test("an abort stops isolate and rejects with the reason", async () => {
    const client = new AbortController();
    const start = performance.now();

    setTimeout(() => client.abort(new Error("cancelled")), 50);

    await expect(isolate("exec sleep 5", client.signal)).rejects.toThrow("cancelled");
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe("IsolateBox", () => {
  const steps: string[] = [];

  beforeEach(() => {
    steps.length = 0;
  });

  /** Opens a box in a temporary directory, with isolate replaced by `meta`. */
  const withBox = (meta: () => Record<string, string>, task: (box: IsolateBox, dir: string) => Promise<void>) =>
    withTempDir(async (dir) => {
      await fs.mkdir(join(dir, "box"));

      spyOn(commands, "runCommand").mockImplementation(async (_, args) => {
        steps.push(args.at(-1)!);

        return `${dir}\n`;
      });
      spyOn(boxTmpfs, "mountBoxTmpfs").mockImplementation(async () => {
        steps.push("mount");

        return async () => void steps.push("unmount");
      });

      const run = spyOn(isolateProcess, "runIsolate").mockImplementation(async () => {
        steps.push("run");
        await Bun.write(join(dir, "box/.stdout"), "out");

        return meta();
      });

      await task(new IsolateBox("isolate", "runner-audit", 3, 4096), dir);

      return run;
    });

  const fakeAudit = (report: Partial<AuditReport> = {}) => {
    const audit = {
      isolateOptions: ["--dir=audit=/x"],
      wrap: (command: string[]) => ["wrapped", ...command],
      finish: mock(async () => ({ started: true, execError: 0, blocked: [], ...report })),
      stop: mock(async () => {}),
    };

    spyOn(IsolateAudit, "start").mockResolvedValue(audit as unknown as IsolateAudit);

    return audit;
  };

  test("opens, runs, collects the result and cleans up, in order", async () => {
    await withBox(() => ({ exitcode: "0", time: "0.010" }), async (box) => {
      const result = await box.run(sandboxRun());

      expect(result).toMatchObject({ termination: "normal", exitCode: 0, timeMs: 10 });
      expect(result.blocked).toBeUndefined();
      expect(text(result.stdout)).toBe("out");
    });

    expect(steps).toEqual(["--init", "mount", "run", "unmount", "--cleanup"]);
  });

  test("cleans up when the run fails", async () => {
    const fail = () => {
      throw new Error("isolate broke");
    };

    await withBox(fail, async (box) => {
      await expect(box.run(sandboxRun())).rejects.toThrow("isolate broke");
    });

    expect(steps.slice(-2)).toEqual(["unmount", "--cleanup"]);
  });

  test("cleans up without unmounting when the mount fails", async () => {
    await withBox(() => ({}), async (box) => {
      spyOn(boxTmpfs, "mountBoxTmpfs").mockRejectedValue(new Error("no mount"));

      await expect(box.run(sandboxRun())).rejects.toThrow("no mount");
    });

    expect(steps).toEqual(["--init", "--cleanup"]);
  });

  test("an audited run wraps the command and returns the blocked attempts", async () => {
    const attempt = { kind: "file", syscall: "openat", target: "/etc/shadow", reason: "denied", count: 1 } as const;

    fakeAudit({ blocked: [attempt] });

    const run = await withBox(() => ({ exitcode: "0" }), async (box) => {
      expect((await box.run(sandboxRun({ audit: true }))).blocked).toEqual([attempt]);
    });

    expect(run.mock.calls[0]![2].command).toEqual(["wrapped", "./program"]);
    expect(run.mock.calls[0]![3]).toEqual(["--dir=audit=/x"]);
  });

  test("a program that never started is an error, and the audit is stopped", async () => {
    const audit = fakeAudit({ started: false, execError: 8 });

    await withBox(() => ({ exitcode: "126" }), async (box) => {
      await expect(box.run(sandboxRun({ audit: true }))).rejects.toThrow("program did not start in the sandbox: exit code 126, exec errno 8");
    });

    expect(audit.stop).toHaveBeenCalled();
  });

  test("a program killed before it started keeps the termination of isolate", async () => {
    fakeAudit({ started: false });

    await withBox(() => ({ status: "TO" }), async (box) => {
      expect((await box.run(sandboxRun({ audit: true }))).termination).toBe("time_limit");
    });
  });
});

describe("IsolateSandbox", () => {
  test("runs at most one command per box", async () => {
    let active = 0;
    let peak = 0;

    const run = spyOn(IsolateBox.prototype, "run").mockImplementation(async () => {
      peak = Math.max(peak, ++active);
      await Bun.sleep(2);
      active--;

      return sandboxResult();
    });
    const sandbox = new IsolateSandbox("isolate", "runner-audit", [0, 1], 4096);

    await Promise.all(Array.from({ length: 5 }, () => sandbox.run(sandboxRun())));

    expect(run).toHaveBeenCalledTimes(5);
    expect(peak).toBe(2);
  });
});
