import type { CapturedOutput } from "../captured-output";

/**
 * Lê o stream até o fim, guardando no máximo `maxBytes`.
 * `onOverflow` é chamado uma vez, quando o limite é ultrapassado.
 */
export async function readCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onOverflow?: () => void,
): Promise<CapturedOutput> {
  const chunks: Uint8Array[] = [];
  let total = 0;

  for await (const chunk of stream) {
    const wasFull = total > maxBytes;

    if (total < maxBytes) chunks.push(chunk);

    total += chunk.byteLength;

    if (!wasFull && total > maxBytes) onOverflow?.();
  }

  return { bytes: Buffer.concat(chunks).subarray(0, maxBytes), truncated: total > maxBytes };
}
