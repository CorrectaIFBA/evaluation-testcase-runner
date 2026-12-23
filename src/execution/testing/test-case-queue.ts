export async function runQueue<T>(
  items: readonly T[],
  parallelism: number,
  signal: AbortSignal,
  worker: (item: T, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const failure = new AbortController();
  const stop = AbortSignal.any([signal, failure.signal]);

  let next = 0;

  const lane = async () => {
    while (next < items.length) {
      stop.throwIfAborted();

      await worker(items[next++]!, stop);
    }
  };

  const lanes = Array.from({ length: Math.min(parallelism, items.length) }, () =>
    lane().catch((error: unknown) => {
      if (!stop.aborted) failure.abort(error);

      throw error;
    }),
  );

  await Promise.allSettled(lanes);

  stop.throwIfAborted();
}
