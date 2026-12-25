import type { Limits, SupportedLanguage } from "../../common";
import { fail } from "./failure";

/** Converte um limite em número; falha se não for um inteiro entre 1 e `max`. */
export function parseLimit(field: string, raw: string | number, max: number): number {
  const text = String(raw);

  if (!/^\d+$/.test(text)) fail(`${field} must be an unsigned integer`);

  const value = BigInt(text);

  if (value === 0n) fail(`${field} must be greater than 0`);
  if (value > BigInt(max)) fail(`${field} must be at most ${max}`);

  return Number(value);
}

/** Falha se o texto ocupar mais de `max` bytes em UTF-8. */
export function checkMaxBytes(field: string, text: string, max: number): void {
  if (Buffer.byteLength(text, "utf8") > max) fail(`${field} must be at most ${max} bytes`);
}

/** Retorna a linguagem, se for permitida; caso contrário, falha. */
export function parseLanguage(language: string, limits: Limits): SupportedLanguage {
  if (!language) fail("language must not be empty");

  const allowed = limits.languages.find((candidate) => candidate === language);

  if (!allowed) fail(`unsupported language: ${language}`);

  return allowed;
}

/** Ajusta o paralelismo pedido ao intervalo permitido, sem rejeitar a requisição. */
export function clampParallelism(requested: number, limits: Limits): number {
  return Math.min(Math.max(requested, 1), limits.maxParallelTestCases);
}
