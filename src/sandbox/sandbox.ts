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
  /** Registra em `blocked` as tentativas recusadas pelo sandbox. Só para programas, não para o compilador. */
  audit?: boolean;
  signal: AbortSignal;
}

export type Termination = "normal" | "time_limit" | "memory_limit" | "output_limit" | "signaled";

/** Uma ação que o programa tentou e o sandbox recusou, com o número de repetições. */
export interface BlockedAttempt {
  kind: "process" | "network" | "file" | "privilege" | "other";
  syscall: string;
  /** Endereço ou caminho; vazio quando a chamada não tem alvo. Texto escolhido pelo programa. */
  target: string;
  reason: string;
  count: number;
}

export interface SandboxResult {
  termination: Termination;
  exitCode?: number;
  signal?: number;
  stdout: Uint8Array;
  stderr: Uint8Array;
  timeMs: number;
  memoryBytes: number;
  /** Ausente quando a execução não foi auditada. */
  blocked?: BlockedAttempt[];
}

/** Executa comandos sob limites de recursos. */
export interface Sandbox {
  /**
   * Executa um comando e descreve como terminou.
   * Exceder um limite é um resultado; só lança erro se o sandbox falhar ou `signal` for abortado.
   */
  run(run: SandboxRun): Promise<SandboxResult>;
}
