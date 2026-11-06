#pragma once

#include "runner/execution/execution_engine.h"

namespace correcta::runner::execution {

// Placeholder engine. Never pretends to run code: every operation reports kUnimplemented.
class UnimplementedExecutionEngine final : public ExecutionEngine {
 public:
  EngineStatus Execute(const v1::ExecuteRequest& request, const EventSink& sink) override;
  EngineStatus Cancel(const std::string& execution_id,
                      v1::CancelExecutionResponse& response) override;
  EngineStatus GetStatus(const std::string& execution_id,
                         v1::ExecutionStatusResponse& response) override;
};

}  // namespace correcta::runner::execution
