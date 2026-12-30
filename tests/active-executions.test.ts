import { describe, expect, test } from "bun:test";
import { ActiveExecutions } from "../src/execution/engine/active-executions";

describe("ActiveExecutions", () => {
  test("the controller is reachable only while the task runs, and aborts its signal", async () => {
    const active = new ActiveExecutions(1);

    await active.run("e1", async (signal) => {
      expect(signal.aborted).toBe(false);

      active.get("e1")!.abort();

      expect(signal.aborted).toBe(true);
    });

    expect(active.get("e1")).toBeUndefined();
  });

  test("a failed task propagates its error and frees the slot", async () => {
    const active = new ActiveExecutions(1);

    await expect(active.run("e1", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");

    let ran = false;

    await active.run("e1", async () => void (ran = true));

    expect(ran).toBe(true);
  });

  test("at capacity, an active id is ALREADY_EXISTS and a new one is RESOURCE_EXHAUSTED", async () => {
    const active = new ActiveExecutions(1);
    const gate = Promise.withResolvers<void>();
    const running = active.run("e1", () => gate.promise);
    const unexpected = async () => {
      throw new Error("must not run");
    };

    await expect(active.run("e1", unexpected)).rejects.toMatchObject({ code: "ALREADY_EXISTS" });
    await expect(active.run("e2", unexpected)).rejects.toMatchObject({ code: "RESOURCE_EXHAUSTED" });

    // A refused duplicate must not release the slot of the running execution.
    expect(active.get("e1")).toBeDefined();

    gate.resolve();
    await running;
  });
});
