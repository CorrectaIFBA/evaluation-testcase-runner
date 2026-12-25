/** Saída de um processo, cortada no limite de bytes. */
export interface CapturedOutput {
  bytes: Uint8Array;
  truncated: boolean;
}
