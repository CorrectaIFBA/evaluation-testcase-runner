import type { Limits, SupportedLanguage } from "../../common";
import { fail } from "./failure";

export function parseLimit(field: string, raw: string | number, max: number): number {
  const text = String(raw);

  if (!/^\d+$/.test(text)) fail(`${field} must be an unsigned integer`);

  const value = BigInt(text);

  if (value === 0n) fail(`${field} must be greater than 0`);
  if (value > BigInt(max)) fail(`${field} must be at most ${max}`);

  return Number(value);
}

export function checkMaxBytes(field: string, text: string, max: number): void {
  if (Buffer.byteLength(text, "utf8") > max) fail(`${field} must be at most ${max} bytes`);
}

export function parseLanguage(language: string, limits: Limits): SupportedLanguage {
  if (!language) fail("language must not be empty");

  const allowed = limits.languages.find((candidate) => candidate === language);

  if (!allowed) fail(`unsupported language: ${language}`);

  return allowed;
}

export function clampParallelism(requested: number, limits: Limits): number {
  return Math.min(Math.max(requested, 1), limits.maxParallelTestCases);
}
