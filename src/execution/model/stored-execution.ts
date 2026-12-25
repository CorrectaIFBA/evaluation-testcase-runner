export type ExecutionStatus =
  | "ACCEPTED"
  | "COMPILING"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLING"
  | "CANCELLED"
  | "UNKNOWN";

export type TestCaseTerminationReason =
  | "UNSPECIFIED"
  | "NORMAL"
  | "TIME_LIMIT_EXCEEDED"
  | "MEMORY_LIMIT_EXCEEDED"
  | "OUTPUT_LIMIT_EXCEEDED"
  | "SIGNAL_TERMINATED"
  | "INTERNAL_ERROR";

export type TestCaseStatusType =
  | "UNSPECIFIED"
  | "PENDING"
  | "RUNNING"
  | "COMPLETED"
  | "CANCELLED"
  | "SKIPPED";

export interface TestCaseExecutionResult {
  exit_code?: number;
  stdout: Uint8Array;
  stderr: Uint8Array;
  execution_time_ms: number;
  memory_usage_bytes: number;
  termination_reason?: TestCaseTerminationReason;
  signal_number?: number;
}

export interface ExecutionTestCase {
  testcase_id: string;
  status: TestCaseStatusType;
  result?: TestCaseExecutionResult;
}

export interface StoredExecution {
  execution_id: string;

  status: ExecutionStatus;
  sequence_number: number;

  error_message?: string;

  test_cases: ExecutionTestCase[];

  created_at: Date;
  updated_at: Date;
}
