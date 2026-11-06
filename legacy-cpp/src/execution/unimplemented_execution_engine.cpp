#include "runner/execution/unimplemented_execution_engine.h"

namespace correcta::runner::execution {

namespace {

EngineStatus Unsupported(const char* operation) {
  return EngineStatus::Error(EngineErrorCode::kUnimplemented,
                             std::string(operation) + " is not supported: no execution engine configured");
}

}  // namespace

EngineStatus UnimplementedExecutionEngine::Execute(const v1::ExecuteRequest& /*request*/,
                                                   const EventSink& /*sink*/) {
  return Unsupported("Execute");
}

EngineStatus UnimplementedExecutionEngine::Cancel(const std::string& /*id*/,
                                                  v1::CancelExecutionResponse& response) {
  response.set_status(v1::CANCELLATION_STATUS_INTERNAL_ERROR);
  response.set_error_message("cancellation is not supported");
  return Unsupported("Cancel");
}

EngineStatus UnimplementedExecutionEngine::GetStatus(const std::string& id,
                                                     v1::ExecutionStatusResponse& response) {
  response.set_execution_id(id);
  response.set_status(v1::EXECUTION_STATUS_UNKNOWN);
  return Unsupported("GetExecutionStatus");
}

}  // namespace correcta::runner::execution
