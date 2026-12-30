import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { loadConfig } from "../src/common";
import { createSandbox } from "../src/sandbox";
import { IsolateSandbox } from "../src/sandbox/isolate/isolate-sandbox";
import { LocalSandbox } from "../src/sandbox/local/local-sandbox";
import { spyLog } from "./support";

const config = (env: Record<string, string>) => loadConfig(env).sandbox;

describe("createSandbox", () => {
  let info: ReturnType<typeof spyLog>;
  let warn: ReturnType<typeof spyLog>;

  beforeEach(() => {
    info = spyLog("info");
    warn = spyLog("warn");
  });
  afterEach(() => mock.restore());

  test("local sandbox is created with a warning that it does not isolate", () => {
    expect(createSandbox(config({ RUNNER_SANDBOX: "local" }))).toBeInstanceOf(LocalSandbox);
    expect(warn).toHaveBeenCalledWith("sandbox_unisolated", { sandbox: "local", slots: 4 });
  });

  test("isolate sandbox is created when both binaries exist", () => {
    expect(createSandbox(config({ RUNNER_ISOLATE_PATH: "sh", RUNNER_AUDIT_PATH: "sh" }))).toBeInstanceOf(IsolateSandbox);
    expect(info.mock.calls[0]?.[0]).toBe("sandbox_ready");
  });

  test("a missing binary fails instead of falling back to the local sandbox", () => {
    expect(() => createSandbox(config({ RUNNER_ISOLATE_PATH: "/missing/isolate" }))).toThrow('isolate not found at "/missing/isolate"');
    expect(() => createSandbox(config({ RUNNER_ISOLATE_PATH: "sh", RUNNER_AUDIT_PATH: "/missing/audit" }))).toThrow(
      'runner-audit not found at "/missing/audit"',
    );
  });
});
