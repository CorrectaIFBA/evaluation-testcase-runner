import { afterEach, describe, expect, test } from "bun:test";
import { LOG_LEVELS, type LogLevel } from "../src/common/config";
import { initLogging, log } from "../src/common/logging";

type Method = keyof typeof log;

/** The config level each log method belongs to. */
const METHOD_LEVEL: Record<Method, LogLevel> = {
  debug: "debug",
  info: "info",
  warn: "warning",
  error: "error",
  fatal: "critical",
};

const METHODS = Object.keys(METHOD_LEVEL) as Method[];

/** Calls every log method once and returns the events that reached stdout. */
function emittedAt(level: LogLevel): Method[] {
  const written: string[] = [];
  const original = process.stdout.write;

  initLogging(level);

  process.stdout.write = ((chunk: string | Uint8Array) => {
    written.push(String(chunk));

    return true;
  }) as typeof process.stdout.write;

  try {
    for (const method of METHODS) log[method](`probe_${method}`);
  } finally {
    process.stdout.write = original;
  }

  return METHODS.filter((method) => written.some((line) => line.includes(`event=probe_${method}`)));
}

afterEach(() => initLogging("info"));

describe("logging levels", () => {
  test("each level emits exactly the methods at or above it", () => {
    const rank = (level: LogLevel) => LOG_LEVELS.indexOf(level);

    for (const level of LOG_LEVELS) {
      const expected = METHODS.filter((method) => rank(METHOD_LEVEL[method]) >= rank(level));

      expect({ level, emitted: emittedAt(level) }).toEqual({ level, emitted: expected });
    }
  });

  test("debug and trace levels show debug events", () => {
    expect(emittedAt("debug")).toContain("debug");
    expect(emittedAt("trace")).toContain("debug");
  });

  test("info hides debug; warning hides info; off hides everything", () => {
    expect(emittedAt("info")).not.toContain("debug");
    expect(emittedAt("warning")).toEqual(["warn", "error", "fatal"]);
    expect(emittedAt("off")).toEqual([]);
  });

  test("fields are formatted as key=value, quoting values with spaces", () => {
    const written: string[] = [];
    const original = process.stdout.write;

    initLogging("info");

    process.stdout.write = ((chunk: string | Uint8Array) => {
      written.push(String(chunk));

      return true;
    }) as typeof process.stdout.write;

    try {
      log.info("probe_fields", { execution_id: "e1", message: "two words" });
    } finally {
      process.stdout.write = original;
    }

    expect(written.join("")).toContain('event=probe_fields execution_id=e1 message="two words"');
  });
});
