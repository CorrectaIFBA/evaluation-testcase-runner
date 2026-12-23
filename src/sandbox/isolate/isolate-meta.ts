import type { SandboxResult, Termination } from "../sandbox";

const SIGXFSZ = 25;

export type IsolateMeta = Record<string, string>;

export function parseMeta(text: string): IsolateMeta {
  const meta: IsolateMeta = {};

  for (const line of text.split("\n")) {
    const separator = line.indexOf(":");

    if (separator > 0) meta[line.slice(0, separator)] = line.slice(separator + 1);
  }

  return meta;
}

function terminationOf(meta: IsolateMeta, outputTruncated: boolean): Termination {
  if (meta["cg-oom-killed"]) return "memory_limit";
  if (meta.status === "TO") return "time_limit";
  if (outputTruncated || (meta.status === "SG" && Number(meta.exitsig) === SIGXFSZ)) return "output_limit";
  if (meta.status === "SG") return "signaled";

  return "normal";
}

export function resultFromMeta(
  meta: IsolateMeta,
  stdout: { bytes: Uint8Array; truncated: boolean },
  stderr: { bytes: Uint8Array; truncated: boolean },
): SandboxResult {
  const memoryKib = Number(meta["cg-mem"] ?? meta["max-rss"] ?? 0);

  return {
    termination: terminationOf(meta, stdout.truncated || stderr.truncated),
    exitCode: meta.status === "SG" || meta.status === "TO" ? undefined : Number(meta.exitcode ?? 0),
    signal: meta.exitsig === undefined ? undefined : Number(meta.exitsig),
    stdout: stdout.bytes,
    stderr: stderr.bytes,
    timeMs: Math.round(Number(meta.time ?? 0) * 1000),
    memoryBytes: memoryKib * 1024,
  };
}
