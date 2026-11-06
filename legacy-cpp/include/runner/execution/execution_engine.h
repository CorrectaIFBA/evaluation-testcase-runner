#pragma once

#include <functional>
#include <string>

#include "runner.pb.h"

namespace correcta::runner::execution {

namespace v1 = ::correcta::runner::v1;

// Transport-agnostic outcome codes. The service layer maps them to gRPC status codes.
enum class EngineErrorCode {
  kOk,
  kInvalidArgument,
  kNotFound,
  kAlreadyExists,
  kCancelled,
  kUnimplemented,
  kResourceExhausted,
  kUnavailable,
  kInternal,
};

struct EngineStatus {
  EngineErrorCode code = EngineErrorCode::kOk;
  std::string message;

  [[nodiscard]] bool ok() const { return code == EngineErrorCode::kOk; }
  static EngineStatus Ok() { return {}; }
  static EngineStatus Error(EngineErrorCode code, std::string message) {
    return {code, std::move(message)};
  }
};

// Receives one event. Returns false when the consumer is gone and the engine should stop.
// Implementations of ExecutionEngine may call it from any thread, one call at a time per sink.
using EventSink = std::function<bool(const v1::ExecutionEvent&)>;

// All methods may be called concurrently from many gRPC threads.
class ExecutionEngine {
 public:
  virtual ~ExecutionEngine() = default;

  // Runs the request, emitting events in order through `sink`. Returns when execution ends.
  virtual EngineStatus Execute(const v1::ExecuteRequest& request, const EventSink& sink) = 0;

  virtual EngineStatus Cancel(const std::string& execution_id,
                              v1::CancelExecutionResponse& response) = 0;

  virtual EngineStatus GetStatus(const std::string& execution_id,
                                 v1::ExecutionStatusResponse& response) = 0;
};

}  // namespace correcta::runner::execution
