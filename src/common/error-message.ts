/** Extrai a mensagem de qualquer valor lançado, seja ou não um `Error`. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
