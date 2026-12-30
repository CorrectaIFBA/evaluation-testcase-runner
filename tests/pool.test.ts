import { describe, expect, test } from "bun:test";
import { Pool } from "../src/sandbox/pool";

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

  test("a failed task returns its item to the pool", async () => {
    const pool = new Pool(["item"]);
    const signal = new AbortController().signal;

    await expect(pool.use(signal, () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await pool.use(signal, async (item) => item)).toBe("item");
  });

  test("an aborted signal rejects with its reason, without running the task or losing the item", async () => {
    const pool = new Pool([1]);
    let ran = false;

    await expect(pool.use(AbortSignal.abort(new Error("cancelled")), async () => void (ran = true))).rejects.toThrow("cancelled");
    expect(ran).toBe(false);
    expect(await pool.use(new AbortController().signal, async (item) => item)).toBe(1);
  });
});
