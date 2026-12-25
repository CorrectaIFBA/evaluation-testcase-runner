import { describe, expect, test } from "bun:test";
import { DEFAULT_LIMITS } from "../src/common/limits";
import { maxReceiveMessageBytes } from "../src/grpc/server/message-size";

describe("maxReceiveMessageBytes", () => {
  test("message cap covers the largest valid request", () => {
    const largest = 2 * DEFAULT_LIMITS.maxSourceBytes + DEFAULT_LIMITS.maxTestCases * DEFAULT_LIMITS.maxInputBytes;

    expect(maxReceiveMessageBytes(DEFAULT_LIMITS)).toBeGreaterThan(largest);
  });
});
