import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { InMemoryExecutionRepository, type EventSink } from "../src/execution";
import { EventSender, Stopped } from "../src/execution/engine/event-sender";
import type { ExecutionEvent } from "../src/proto";
import { storedExecution } from "./support";

async function senderTo(sink: EventSink) {
  const repository = new InMemoryExecutionRepository();

  await repository.createExecution(storedExecution());

  return new EventSender(repository, "e1", sink);
}

afterEach(() => {
  setSystemTime();
});

describe("EventSender", () => {
  test("adds the execution id, sequence number and timestamp", async () => {
    const events: ExecutionEvent[] = [];
    const sender = await senderTo(async (event) => (events.push(event), true));

    setSystemTime(new Date(1_700_000_000_123));
    await sender.send({ execution_started: {} });

    expect(events).toEqual([
      { execution_id: "e1", sequence_number: 1, occurred_at: { seconds: 1_700_000_000, nanos: 123_000_000 }, execution_started: {} },
    ]);
  });

  test("concurrent sends are delivered one at a time, in order", async () => {
    const delivered: unknown[] = [];
    let active = 0;
    let peak = 0;
    const sender = await senderTo(async (event) => {
      peak = Math.max(peak, ++active);
      await Bun.sleep(1);
      active--;
      delivered.push([event.sequence_number, event.test_case_started?.testcase_id]);

      return true;
    });

    await Promise.all(["a", "b", "c"].map((testcase_id) => sender.send({ test_case_started: { testcase_id } })));

    expect(peak).toBe(1);
    expect(delivered).toEqual([[1, "a"], [2, "b"], [3, "c"]]);
  });

  test("after the client stops, every send rejects with Stopped and reaches no one", async () => {
    let calls = 0;
    const sender = await senderTo(async () => (calls++, false));

    await expect(sender.send({ execution_started: {} })).rejects.toBeInstanceOf(Stopped);
    await expect(sender.send({ execution_completed: {} })).rejects.toBeInstanceOf(Stopped);
    expect(calls).toBe(1);
  });

  test("sendIgnoringStop swallows Stopped but not other errors", async () => {
    const stopped = await senderTo(async () => false);
    const broken = await senderTo(() => Promise.reject(new Error("sink failed")));

    expect(await stopped.sendIgnoringStop({ execution_cancelled: {} })).toBeUndefined();
    await expect(broken.sendIgnoringStop({ execution_cancelled: {} })).rejects.toThrow("sink failed");
  });
});
