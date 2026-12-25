import Signale from "signale";
import type { LogLevel } from "./config";
import { formatLogLine } from "./log-format";

const RANK: Record<LogLevel, number> = {
  trace: 0, debug: 1, info: 2, warning: 3, error: 4, critical: 5, off: 6,
};

let threshold = RANK.info;
const logger = new Signale.Signale({ scope: "runner", logLevel: "info" }); // "info" no signale mostra tudo; quem filtra é `threshold`

/** Define o nível mínimo das mensagens emitidas. */
export function initLogging(level: LogLevel): void {
  threshold = RANK[level];
}

/** Cria a função de log de um nível; ela descarta mensagens abaixo do mínimo. */
const emit = (level: LogLevel, write: (msg: string) => void) =>
  (event: string, details?: unknown) => {
    if (RANK[level] >= threshold) write(formatLogLine(event, details));
  };

export const log = {
  /** Registra um evento de depuração. */
  debug: emit("debug", (m) => logger.debug(m)),
  /** Registra um evento informativo. */
  info: emit("info", (m) => logger.info(m)),
  /** Registra um aviso. */
  warn: emit("warning", (m) => logger.warn(m)),
  /** Registra um erro. */
  error: emit("error", (m) => logger.error(m)),
  /** Registra uma falha que encerra o processo. */
  fatal: emit("critical", (m) => logger.fatal(m)),
};
