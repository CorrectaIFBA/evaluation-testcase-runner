import { describe, expect, test } from "bun:test";
import { errorMessage } from "../src/common";
import { formatLogLine } from "../src/common/log-format";

describe("formatLogLine", () => {
  test("without details, only the event is written", () => {
    expect(formatLogLine("server_stopped")).toBe("event=server_stopped");
  });

  test("quotes values with whitespace, quotes or equals signs, so one event stays on one line", () => {
    expect(formatLogLine("e", { a: "x y", b: 'say "hi"', c: "k=v", d: "line\nforged=1" })).toBe(
      'event=e a="x y" b="say \\"hi\\"" c="k=v" d="line\\nforged=1"',
    );
  });

  test("renders primitives, null and undefined fields", () => {
    expect(formatLogLine("e", { n: 0, b: false, z: null, u: undefined })).toBe("event=e n=0 b=false z=null u=undefined");
  });

  test("details that are not a plain object go under `details`", () => {
    expect(formatLogLine("e", "text")).toBe("event=e details=text");
    expect(formatLogLine("e", [1, 2])).toBe("event=e details=[1,2]");
    expect(formatLogLine("e", null)).toBe("event=e details=null");
  });

  test("a circular object does not throw", () => {
    const circular: Record<string, unknown> = {};

    circular.self = circular;

    expect(formatLogLine("e", { circular })).toBe('event=e circular="[object Object]"');
  });
});

describe("errorMessage", () => {
  test("uses the message of an Error and the text of anything else", () => {
    expect(errorMessage(new TypeError("bad"))).toBe("bad");
    expect(errorMessage("plain")).toBe("plain");
    expect(errorMessage(undefined)).toBe("undefined");
  });
});
