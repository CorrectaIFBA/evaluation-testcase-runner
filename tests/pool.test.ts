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
});
