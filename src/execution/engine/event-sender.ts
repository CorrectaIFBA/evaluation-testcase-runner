import type { ExecutionEvent } from "../../proto";
import type { ExecutionRepository } from "../repository/execution-repository";
import type { EventSink } from "./engine";

export type Payload = Omit<ExecutionEvent, "execution_id" | "sequence_number" | "occurred_at">;
export type Send = (payload: Payload) => Promise<void>;

export class Stopped extends Error { }

function timestamp(): ExecutionEvent["occurred_at"] {
  const ms = Date.now();

  return { seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 };
}

export function createSender(repository: ExecutionRepository, id: string, sink: EventSink): Send {
  let chain = Promise.resolve();

  const send = async (payload: Payload) => {
    const sequence_number = await repository.bumpExecutionSequence(id);

    if (!(await sink({ execution_id: id, sequence_number, occurred_at: timestamp(), ...payload }))) throw new Stopped();
  };

  return (payload) => (chain = chain.then(() => send(payload)));
}

export async function sendIgnoringStop(send: Send, payload: Payload): Promise<void> {
  try {
    await send(payload);
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
  }
}
