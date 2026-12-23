export class Pool<T> {
  private readonly free: T[];
  private readonly waiters: Array<(item: T) => void> = [];

  constructor(items: Iterable<T>) {
    this.free = [...items];
  }

  async use<R>(signal: AbortSignal, task: (item: T) => Promise<R>): Promise<R> {
    const item = await this.acquire(signal);

    try {
      return await task(item);
    } finally {
      this.release(item);
    }
  }

  private acquire(signal: AbortSignal): Promise<T> {
    signal.throwIfAborted();

    if (this.free.length > 0) return Promise.resolve(this.free.pop()!);

    return new Promise((resolve, reject) => {
      const waiter = (item: T) => {
        signal.removeEventListener("abort", onAbort);

        resolve(item);
      };

      const onAbort = () => {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);

        reject(signal.reason);
      };

      this.waiters.push(waiter);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private release(item: T): void {
    const waiter = this.waiters.shift();

    if (waiter) waiter(item);
    else this.free.push(item);
  }
}
