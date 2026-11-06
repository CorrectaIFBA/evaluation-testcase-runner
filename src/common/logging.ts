import Signale from "signale";
import type { LogLevel } from "./config";

type Fields = Record<string, unknown>;

function format(event: string, fields?: Fields): string {
  const parts = [`event=${event}`];

  for (const [key, value] of Object.entries(fields ?? {})) {
    const text = String(value);

    parts.push(/[\s"]/.test(text) ? `${key}=${JSON.stringify(text)}` : `${key}=${text}`);
  }

  return parts.join(" ");
}

// signale's own levels are info < warn < error, with debug below info.
const SIGNALE_LEVEL = {
  trace: "debug",
  debug: "debug",
  info: "info",
  warning: "warn",
  error: "error",
  critical: "error",
  off: "error",
} as const;

const RANK: Record<LogLevel, number> = {
  trace: 0, debug: 1, info: 2, warning: 3, error: 4, critical: 5, off: 6,
};

let threshold = RANK.info;
let logger = new Signale.Signale({ scope: "runner", logLevel: "info" }); // signale: show all

export function initLogging(level: LogLevel): void {
  threshold = RANK[level];
}

const emit = (level: LogLevel, write: (msg: string) => void) =>
  (event: string, fields?: Fields) => {
    if (RANK[level] >= threshold) write(format(event, fields));
  };

export const log = {
  debug: emit("debug", (m) => logger.debug(m)),
  info: emit("info", (m) => logger.info(m)),
  warn: emit("warning", (m) => logger.warn(m)),
  error: emit("error", (m) => logger.error(m)),
  fatal: emit("critical", (m) => logger.fatal(m)),
};