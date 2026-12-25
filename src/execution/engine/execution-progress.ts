import { log } from "../../common";
import type { CompilationResult } from "../compilation/c-compiler";
import type { TestCaseExecutionResult } from "../model/stored-execution";
import type { EventSender } from "./event-sender";
import type { ExecutionRecord } from "./execution-record";
import { toProtoResult } from "./to-proto";

/**
 * Relata cada etapa de uma execução. O registro é sempre atualizado antes do envio do evento, para
 * que um cliente que reage ao evento nunca leia um status anterior.
 */
export class ExecutionProgress {
  /** Recebe o registro, o envio de eventos e o sinal que interrompe os avanços de status. */
  constructor(
    private readonly record: ExecutionRecord,
    private readonly events: EventSender,
    private readonly signal: AbortSignal,
  ) { }

  /** Avisa que a execução começou. */
  async started(): Promise<void> {
    await this.events.send({ execution_started: {} });
  }

  /** Registra e avisa o início da compilação. */
  async compiling(): Promise<void> {
    await this.record.advance("COMPILING", this.signal);
    await this.events.send({ compilation_started: {} });
  }

  /** Avisa o resultado da compilação. */
  async compiled({ success, output }: CompilationResult): Promise<void> {
    log.info("compilation_completed", { execution_id: this.record.id, success });

    await this.events.send({ compilation_completed: { success, compiler_output: output } });
  }

  /** Marca como SKIPPED os casos de teste que não serão executados. */
  async testCasesSkipped(): Promise<void> {
    await this.record.markUnfinished("SKIPPED");
  }

  /** Registra o início da fase de testes; não envia evento. */
  async runningTestCases(): Promise<void> {
    await this.record.advance("RUNNING", this.signal);
  }

  /** Registra e avisa o início de um caso de teste. */
  async testCaseStarted(testCaseId: string): Promise<void> {
    await this.record.updateTestCase(testCaseId, { status: "RUNNING" });
    await this.events.send({ test_case_started: { testcase_id: testCaseId } });
  }

  /** Registra e avisa o resultado de um caso de teste. */
  async testCaseCompleted(testCaseId: string, result: TestCaseExecutionResult): Promise<void> {
    await this.record.updateTestCase(testCaseId, { status: "COMPLETED", result });
    await this.events.send({ test_case_completed: { testcase_id: testCaseId, result: toProtoResult(result) } });
  }

  /** Registra e avisa a conclusão da execução. */
  async completed(): Promise<void> {
    await this.record.advance("COMPLETED", this.signal);
    await this.events.send({ execution_completed: {} });
  }

  /** Registra a falha sem enviar evento: quem chama relança o erro, e o cliente a recebe como status da RPC. */
  async failed(): Promise<void> {
    await this.record.setStatus("FAILED", "internal error");
  }

  /** Registra o cancelamento e avisa o cliente, exceto se foi ele que o causou ao se desconectar. */
  async cancelled(byClient: boolean): Promise<void> {
    await this.record.markUnfinished("CANCELLED");
    await this.record.setStatus("CANCELLED");

    log.info("execution_cancelled", { execution_id: this.record.id, by_client: byClient });

    if (!byClient) await this.events.sendIgnoringStop({ execution_cancelled: {} });
  }
}
