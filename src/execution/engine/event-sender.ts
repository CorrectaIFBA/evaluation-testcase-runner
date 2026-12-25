import type { ExecutionEvent } from "../../proto";
import type { ExecutionRepository } from "../repository/execution-repository";
import type { EventSink } from "./engine";

export type Payload = Omit<ExecutionEvent, "execution_id" | "sequence_number" | "occurred_at">;

/** Indica que o cliente deixou de receber eventos. */
export class Stopped extends Error { }

/** Retorna o instante atual no formato `google.protobuf.Timestamp`. */
function timestamp(): ExecutionEvent["occurred_at"] {
  const ms = Date.now();

  return { seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 };
}

/** Envia os eventos de uma execução, um por vez e com números de sequência crescentes. */
export class EventSender {
  private chain = Promise.resolve();

  /** Associa o envio a uma execução; o repositório fornece os números de sequência. */
  constructor(
    private readonly repository: ExecutionRepository,
    private readonly executionId: string,
    private readonly sink: EventSink,
  ) { }

  /**
   * Enfileira o evento e aguarda sua entrega. Lança `Stopped` se o cliente parou de receber.
   * Depois da primeira falha, todo envio seguinte falha com o mesmo erro.
   */
  send(payload: Payload): Promise<void> {
    this.chain = this.chain.then(() => this.deliver(payload));

    return this.chain;
  }

  /** Envia o evento como `send`, mas ignora a falha `Stopped`. */
  async sendIgnoringStop(payload: Payload): Promise<void> {
    try {
      await this.send(payload);
    } catch (error) {
      if (!(error instanceof Stopped)) throw error;
    }
  }

  /** Numera o evento, registra o horário e o entrega ao destino. */
  private async deliver(payload: Payload): Promise<void> {
    const sequence_number = await this.repository.bumpExecutionSequence(this.executionId);
    const event = { execution_id: this.executionId, sequence_number, occurred_at: timestamp(), ...payload };

    if (!(await this.sink(event))) throw new Stopped();
  }
}
