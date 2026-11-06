#pragma once

#include <google/protobuf/util/time_util.h>

#include <stdexcept>

#include "runner/execution/execution_engine.h"

namespace correcta::runner::testing {

namespace v1 = ::correcta::runner::v1;
using execution::EngineErrorCode;
using execution::EngineStatus;

// Test double. Execution id "known" exists; "boom" throws; anything else is not found.
class FakeExecutionEngine final : public execution::ExecutionEngine {
 public:
  EngineStatus Execute(const v1::ExecuteRequest& request,
                       const execution::EventSink& sink) override {
    if (request.execution_id() == "boom") {
      throw std::runtime_error("secret /internal/path detail");
    }
    for (std::uint64_t seq = 1; seq <= 2; ++seq) {
      v1::ExecutionEvent event;
      event.set_execution_id(request.execution_id());
      event.set_sequence_number(seq);
      *event.mutable_occurred_at() = google::protobuf::util::TimeUtil::GetCurrentTime();
      if (seq == 1) {
        event.mutable_execution_started();
      } else {
        event.mutable_execution_completed();
      }
      if (!sink(event)) {
        return EngineStatus::Error(EngineErrorCode::kCancelled, "consumer gone");
      }
    }
    return EngineStatus::Ok();
  }

  EngineStatus Cancel(const std::string& id, v1::CancelExecutionResponse& response) override {
    if (id != "known") {
      response.set_status(v1::CANCELLATION_STATUS_NOT_FOUND);
      return EngineStatus::Error(EngineErrorCode::kNotFound, "execution not found");
    }
    response.set_status(v1::CANCELLATION_STATUS_CANCEL_REQUESTED);
    return EngineStatus::Ok();
  }

  EngineStatus GetStatus(const std::string& id, v1::ExecutionStatusResponse& response) override {
    if (id != "known") {
      return EngineStatus::Error(EngineErrorCode::kNotFound, "execution not found");
    }
    response.set_execution_id(id);
    response.set_status(v1::EXECUTION_STATUS_RUNNING);
    return EngineStatus::Ok();
  }
};

}  // namespace correcta::runner::testing
