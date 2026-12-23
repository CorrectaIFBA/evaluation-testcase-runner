export class ValidationFailure extends Error {}

export function fail(message: string): never {
  throw new ValidationFailure(message);
}
