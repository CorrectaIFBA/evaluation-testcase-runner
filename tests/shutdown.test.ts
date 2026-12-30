import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { GrpcServer } from "../src/grpc";
import { shutdownOnSignal } from "../src/shutdown";
import { spyLog } from "./support";

describe("shutdownOnSignal", () => {
  const handlers = new Map<string | symbol, () => void>();
  const shutdown = mock(async () => {});
  let exit: ReturnType<typeof spyOn>;

  // Handlers are captured, not installed: no real signal is sent to the test process.
  beforeEach(() => {
    handlers.clear();
    shutdown.mockClear();
    spyLog("info");
    spyLog("warn");
    exit = spyOn(process, "exit").mockImplementation((() => undefined) as unknown as typeof process.exit);

    const on = spyOn(process, "on").mockImplementation(((name: string, handler: () => void) => {
      handlers.set(name, handler);

      return process;
    }) as unknown as typeof process.on);

    shutdownOnSignal({ shutdown } as unknown as GrpcServer);
    on.mockRestore();
  });
  afterEach(() => mock.restore());

  test.each(["SIGINT", "SIGTERM"])("first %s shuts down gracefully", (signal) => {
    handlers.get(signal)!();

    expect(shutdown.mock.calls as unknown[][]).toEqual([[10_000]]);
    expect(exit).not.toHaveBeenCalled();
  });

  test("a second signal, even a different one, exits at once", () => {
    handlers.get("SIGTERM")!();
    handlers.get("SIGINT")!();

    expect(exit).toHaveBeenCalledWith(130);
  });
});
