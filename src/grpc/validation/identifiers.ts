const MAX_ID_LENGTH = 128;

export function validateExecutionId(id: string): string | null {
  if (id.length === 0) return "execution_id must not be empty";
  if (id.length > MAX_ID_LENGTH) return "execution_id is too long";

  return null;
}

export function validateTestCaseId(field: string, id: string): string | null {
  if (!id) return `${field}.testcase_id must not be empty`;
  if (id.length > MAX_ID_LENGTH) return `${field}.testcase_id is too long`;

  return null;
}
