const MAX_ID_LENGTH = 128;

/** Valida o id da execução; retorna a mensagem de erro, ou `null` se for válido. */
export function validateExecutionId(id: string): string | null {
  if (id.length === 0) return "execution_id must not be empty";
  if (id.length > MAX_ID_LENGTH) return "execution_id is too long";

  return null;
}

/** Valida o id de um caso de teste; retorna a mensagem de erro, ou `null` se for válido. */
export function validateTestCaseId(field: string, id: string): string | null {
  if (!id) return `${field}.testcase_id must not be empty`;
  if (id.length > MAX_ID_LENGTH) return `${field}.testcase_id is too long`;

  return null;
}
