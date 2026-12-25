import { EngineError } from "./engine";

/** Execuções em andamento neste processo, cada uma com o controlador que a cancela. */
export class ActiveExecutions {
  private readonly controllers = new Map<string, AbortController>();

  /**
   * Define quantas execuções podem ocorrer ao mesmo tempo. A excedente é recusada com
   * RESOURCE_EXHAUSTED antes de qualquer registro, para que o cliente (evaluation-worker) possa
   * enviá-la logo a outro runner em vez de esperar aqui por uma vaga de sandbox.
   */
  constructor(private readonly maxExecutions: number) { }

  /**
   * Admite a execução, roda `task` com o sinal de cancelamento dela e libera a vaga ao final.
   * Lança `EngineError` se o id já estiver ativo ou se o runner estiver no limite.
   */
  async run(id: string, task: (cancelSignal: AbortSignal) => Promise<void>): Promise<void> {
    if (this.controllers.has(id)) throw new EngineError("ALREADY_EXISTS", "execution already exists");
    if (this.controllers.size >= this.maxExecutions) throw new EngineError("RESOURCE_EXHAUSTED", "runner at capacity");

    const controller = new AbortController();

    this.controllers.set(id, controller);

    try {
      await task(controller.signal);
    } finally {
      this.controllers.delete(id);
    }
  }

  /** Retorna o controlador de cancelamento da execução, ou `undefined` se ela não estiver ativa. */
  get(id: string): AbortController | undefined {
    return this.controllers.get(id);
  }
}
