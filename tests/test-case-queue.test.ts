import { describe, expect, test } from "bun:test";
import { runQueue } from "../src/execution/testing/test-case-queue";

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

  test("a failure aborts the other workers and waits for them to stop", async () => {
    let stopped = false;

    const promise = runQueue(["fails", "waits"], 2, new AbortController().signal, async (item, stop) => {
      if (item === "fails") throw new Error("boom");

      if (!stop.aborted) await new Promise((resolve) => stop.addEventListener("abort", resolve, { once: true }));
      await Bun.sleep(5);
      stopped = true;
    });

    await expect(promise).rejects.toThrow("boom");
    expect(stopped).toBe(true);
  });

  test("an external abort rejects with its reason and starts no further item", async () => {
    const client = new AbortController();
    const seen: number[] = [];

    const promise = runQueue([1, 2, 3], 1, client.signal, async (item) => {
      seen.push(item);
      client.abort(new Error("cancelled"));
    });

    await expect(promise).rejects.toThrow("cancelled");
    expect(seen).toEqual([1]);
  });

  test("an empty list finishes without calling the worker", async () => {
    let calls = 0;

    await runQueue([], 4, new AbortController().signal, async () => void calls++);

    expect(calls).toBe(0);
  });
});
