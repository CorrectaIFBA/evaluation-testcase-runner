import type { Limits } from "../../common";

const KIB = 1024;
const TEST_CASE_OVERHEAD_BYTES = 512;
const MESSAGE_HEADROOM_BYTES = 64 * KIB;

export function maxReceiveMessageBytes(limits: Limits): number {
  const testCases = limits.maxTestCases * (limits.maxInputBytes + TEST_CASE_OVERHEAD_BYTES);

  // source_code and harness share the same cap.
  return 2 * limits.maxSourceBytes + testCases + MESSAGE_HEADROOM_BYTES;
}
