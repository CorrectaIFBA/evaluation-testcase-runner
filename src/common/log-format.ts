export type Fields = Record<string, unknown>;

/** Converte qualquer valor em texto; objetos viram JSON quando possível. */
function stringify(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value !== "object" || value === null) return String(value);

  try {
    return JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  } catch {
    return String(value);
  }
}

/** Converte o valor em texto e o coloca entre aspas se tiver espaços, aspas ou `=`. */
function quote(value: unknown): string {
  const text = stringify(value);

  return /[\s"=]/.test(text) ? JSON.stringify(text) : text;
}

/** Normaliza os detalhes do log em campos nomeados. */
function toFields(details: unknown): Fields {
  if (details === undefined) return {};
  if (details instanceof Error) return { error: details };
  if (typeof details === "object" && details !== null && !Array.isArray(details)) return details as Fields;

  return { details };
}

/** Monta a linha de log no formato `event=... chave=valor`. */
export function formatLogLine(event: string, details?: unknown): string {
  const parts = [`event=${quote(event)}`];

  for (const [key, value] of Object.entries(toFields(details))) {
    parts.push(`${key}=${quote(value)}`);
  }

  return parts.join(" ");
}
