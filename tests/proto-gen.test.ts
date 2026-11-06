import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import packageJson from "../package.json";

describe("proto:gen", () => {
  test("generates typed Runner client, handlers and messages from proto/runner.proto", () => {
    const outDir = mkdtempSync(join(tmpdir(), "runner-proto-gen-"));
    const command = packageJson.scripts["proto:gen"]
      .replace(/^rm -rf src\/generated && /, "")
      .replace("--outDir=src/generated", `--outDir=${outDir}`);

    try {
      const root = join(import.meta.dir, "..");
      const env = { ...process.env, PATH: `${join(root, "node_modules", ".bin")}:${process.env.PATH ?? ""}` };
      const result = Bun.spawnSync(["sh", "-c", command], { cwd: root, env });

      expect(result.exitCode).toBe(0);

      const runner = readFileSync(join(outDir, "correcta/runner/v1/Runner.ts"), "utf8");
      const event = readFileSync(join(outDir, "correcta/runner/v1/ExecutionEvent.ts"), "utf8");

      expect(runner).toContain("export interface RunnerHandlers");
      expect(runner).toContain("handleServerStreamingCall");
      expect(event).toContain("'test_case_completed'");
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
