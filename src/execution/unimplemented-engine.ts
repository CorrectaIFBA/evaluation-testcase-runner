import { EngineError, type ExecutionEngine } from "./engine";

const unsupported = (operation: string) =>
  new EngineError("UNIMPLEMENTED", `${operation} is not supported: no execution engine configured`);

/** Placeholder engine. Never pretends to run code: every operation fails with UNIMPLEMENTED. */
export class UnimplementedExecutionEngine implements ExecutionEngine {
  async execute(): Promise<void> {
    throw unsupported("Execute");
  }

  async cancel(): Promise<never> {
    throw unsupported("Cancel");
  }

  async getStatus(): Promise<never> {
    throw unsupported("GetExecutionStatus");
  }
}
