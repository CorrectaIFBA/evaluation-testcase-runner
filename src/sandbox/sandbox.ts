export interface SandboxLimits {
  timeLimitMs: number;
  memoryLimitBytes: number;
  maxOutputBytes: number;
  maxFileBytes: number;
  maxProcesses: number;
}

export interface SandboxRun {
  command: string[];
  workDir: string;
  inputs: string[];
  outputs: string[];
  stdin: string;
  limits: SandboxLimits;
  signal: AbortSignal;
}

export type Termination = "normal" | "time_limit" | "memory_limit" | "output_limit" | "signaled";

export interface SandboxResult {
  termination: Termination;
  exitCode?: number;
  signal?: number;
  stdout: Uint8Array;
  stderr: Uint8Array;
  timeMs: number;
  memoryBytes: number;
}

export interface Sandbox {
  run(run: SandboxRun): Promise<SandboxResult>;
}
