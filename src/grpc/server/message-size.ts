import { KIB, type Limits } from "../../common";

const TEST_CASE_OVERHEAD_BYTES = 512;
const MESSAGE_HEADROOM_BYTES = 64 * KIB;

/** Calcula o tamanho da maior requisição válida, com folga para os demais campos. */
export function maxReceiveMessageBytes(limits: Limits): number {
  const testCases = limits.maxTestCases * (limits.maxInputBytes + TEST_CASE_OVERHEAD_BYTES);

  // source_code e harness têm o mesmo limite.
  return 2 * limits.maxSourceBytes + testCases + MESSAGE_HEADROOM_BYTES;
}
