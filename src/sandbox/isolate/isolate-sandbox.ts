import { Pool } from "../pool";
import type { Sandbox, SandboxResult, SandboxRun } from "../sandbox";
import { IsolateBox } from "./isolate-box";

/** Sandbox que distribui as execuções entre um conjunto fixo de caixas do isolate. */
export class IsolateSandbox implements Sandbox {
  private readonly boxes: Pool<IsolateBox>;

  /** Cria uma caixa para cada id; `boxBytes` é o tamanho do tmpfs de cada uma. */
  constructor(binary: string, auditBinary: string, boxIds: number[], boxBytes: number) {
    this.boxes = new Pool(boxIds.map((id) => new IsolateBox(binary, auditBinary, id, boxBytes)));
  }

  /** Executa o comando na primeira caixa livre, aguardando se todas estiverem ocupadas. */
  run(run: SandboxRun): Promise<SandboxResult> {
    return this.boxes.use(run.signal, (box) => box.run(run));
  }
}
