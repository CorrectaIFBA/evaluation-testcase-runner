import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { IsolateAudit } from "../src/sandbox/isolate/isolate-audit";
import { withTempDir, writeScript } from "./support";

const DIR = "/run/runner-audit/3";
const REPORT = '{"attached":true,"exec_error":0,"unlisted":0,"attempts":[]}';

/** Script that reports ready and then waits for SIGTERM to run `onStop`. */
const watcher = (onStop: string) => `trap '${onStop}' TERM\necho READY\nwhile :; do sleep 0.01; done`;

const withAudit = (script: string, task: (audit: IsolateAudit, binary: string) => Promise<void>) =>
  withTempDir(async (dir) => {
    const binary = await writeScript(join(dir, "runner-audit"), script);

    await task(await IsolateAudit.start(binary, 3), binary);
  });

describe("IsolateAudit", () => {
  let mkdir: ReturnType<typeof spyOn>;
  let rm: ReturnType<typeof spyOn>;

  // The socket directory is under /run, which needs root.
  beforeEach(() => {
    const realRm = fs.rm;

    mkdir = spyOn(fs, "mkdir").mockResolvedValue(undefined);
    rm = spyOn(fs, "rm").mockImplementation(async (path, options) => {
      if (path !== DIR) await realRm(path, options);
    });
  });
  afterEach(() => mock.restore());

  test("exposes the socket directory to the box and wraps the command", () =>
    withAudit(watcher("exit 0"), async (audit, binary) => {
      expect(mkdir).toHaveBeenCalledWith(DIR, expect.anything());
      expect(audit.isolateOptions).toEqual([`--dir=audit=${DIR}`]);
      expect(audit.wrap(["./program", "x"])).toEqual([binary, "exec", "/audit/socket", "./program", "x"]);

      await audit.stop();

      expect(rm).toHaveBeenCalledWith(DIR, { recursive: true, force: true });
    }));

  test("finish stops the watcher and returns its report", () =>
    withAudit(watcher(`echo "${REPORT.replaceAll('"', '\\"')}"; exit 0`), async (audit) => {
      expect(await audit.finish()).toEqual({ started: true, execError: 0, blocked: [] });
    }));

  test("finish rejects with stderr when the watcher fails", () =>
    withAudit(watcher("echo lost >&2; exit 1"), async (audit) => {
      await expect(audit.finish()).rejects.toThrow("runner-audit failed: lost");
    }));

  test("start rejects with stderr when the watcher dies before it is ready, and removes the socket directory", async () => {
    await expect(withAudit("echo nope >&2; exit 1", async () => {})).rejects.toThrow("runner-audit did not start: nope");
    expect(rm).toHaveBeenCalledWith(DIR, { recursive: true, force: true });
  });

  test("stop kills a watcher that ignores SIGTERM", () =>
    withAudit(watcher(""), async (audit) => {
      await audit.stop();

      expect(rm).toHaveBeenCalledWith(DIR, { recursive: true, force: true });
    }));
});
