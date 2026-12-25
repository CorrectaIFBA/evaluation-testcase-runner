/** Indica que a requisição é inválida; a mensagem é enviada ao cliente. */
export class ValidationFailure extends Error {}

/** Interrompe a validação com a mensagem informada. */
export function fail(message: string): never {
  throw new ValidationFailure(message);
}
