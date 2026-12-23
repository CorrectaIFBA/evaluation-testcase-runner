import Signale from "signale";
import type { LogLevel } from "./config";

type Fields = Record<string, unknown>;

function stringify(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value !== "object" || value === null) return String(value);

  try {
    return JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  } catch {
    return String(value);
  }
}

function quote(value: unknown): string {
  const text = stringify(value);

  return /[\s"=]/.test(text) ? JSON.stringify(text) : text;
}

function toFields(details: unknown): Fields {
  if (details === undefined) return {};
  if (details instanceof Error) return { error: details };
  if (typeof details === "object" && details !== null && !Array.isArray(details)) return details as Fields;

  return { details };
}

function format(event: string, details?: unknown): string {
  const parts = [`event=${quote(event)}`];

  for (const [key, value] of Object.entries(toFields(details))) {
    parts.push(`${key}=${quote(value)}`);
  }

  return parts.join(" ");
}

const RANK: Record<LogLevel, number> = {
  trace: 0, debug: 1, info: 2, warning: 3, error: 4, critical: 5, off: 6,
};

let threshold = RANK.info;
let logger = new Signale.Signale({ scope: "runner", logLevel: "info" }); // signale: show all

export function initLogging(level: LogLevel): void {
  threshold = RANK[level];
}

const emit = (level: LogLevel, write: (msg: string) => void) =>
  (event: string, details?: Fields | unknown) => {
    if (RANK[level] >= threshold) write(format(event, details));
  };

export const log = {
  debug: emit("debug", (m) => logger.debug(m)),
  info: emit("info", (m) => logger.info(m)),
  warn: emit("warning", (m) => logger.warn(m)),
  error: emit("error", (m) => logger.error(m)),
  fatal: emit("critical", (m) => logger.fatal(m)),
};