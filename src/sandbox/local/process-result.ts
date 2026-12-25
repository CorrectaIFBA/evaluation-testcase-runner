import type { Subprocess } from "bun";
import { constants } from "node:os";
import { KIB } from "../../common";
import type { CapturedOutput } from "../captured-output";
import type { SandboxResult, Termination } from "../sandbox";

/** Classifica o término do processo; o tempo esgotado prevalece sobre os demais motivos. */
function terminationOf(timedOut: boolean, outputTruncated: boolean, signalName: NodeJS.Signals | null): Termination {
  if (timedOut) return "time_limit";
  if (outputTruncated || signalName === "SIGXFSZ") return "output_limit";
  if (signalName) return "signaled";

  return "normal";
}

/** Descreve como um processo já encerrado terminou e quanto consumiu. */
export function resultFromProcess(
  child: Subprocess,
  timedOut: boolean,
  stdout: CapturedOutput,
  stderr: CapturedOutput,
): SandboxResult {
  const usage = child.resourceUsage();
  const signalName = child.signalCode as NodeJS.Signals | null;

  return {
    termination: terminationOf(timedOut, stdout.truncated || stderr.truncated, signalName),
    exitCode: child.exitCode ?? undefined,
    signal: signalName ? constants.signals[signalName] : undefined,
    stdout: stdout.bytes,
    stderr: stderr.bytes,
    timeMs: Math.round(Number(usage?.cpuTime.total ?? 0n) / 1000),
    memoryBytes: (usage?.maxRSS ?? 0) * KIB,
  };
}
