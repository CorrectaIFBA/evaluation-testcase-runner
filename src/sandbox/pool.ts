/** Conjunto fixo de recursos, cada um usado por uma tarefa de cada vez. */
export class Pool<T> {
  private readonly free: T[];
  private readonly waiters: Array<(item: T) => void> = [];

  /** Cria o conjunto com todos os itens livres. */
  constructor(items: Iterable<T>) {
    this.free = [...items];
  }

  /** Executa `task` com um item livre e o devolve ao final. Espera na fila se todos estiverem em uso. */
  async use<R>(signal: AbortSignal, task: (item: T) => Promise<R>): Promise<R> {
    const item = await this.acquire(signal);

    try {
      return await task(item);
    } finally {
      this.release(item);
    }
  }

  /** Obtém um item livre ou entra na fila; sai dela, com erro, se `signal` for abortado. */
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

  /** Entrega o item ao primeiro da fila ou, se ela estiver vazia, o marca como livre. */
  private release(item: T): void {
    const waiter = this.waiters.shift();

    if (waiter) waiter(item);
    else this.free.push(item);
  }
}
