#include "runner/services/testcase_runner_service.h"

#include <spdlog/spdlog.h>

#include <exception>
#include <mutex>
#include <utility>

#include "runner/services/request_validation.h"

namespace correcta::runner::services {

namespace {

using execution::EngineErrorCode;
using execution::EngineStatus;

grpc::StatusCode ToGrpcCode(EngineErrorCode code) {
  switch (code) {
    case EngineErrorCode::kOk: return grpc::StatusCode::OK;
    case EngineErrorCode::kInvalidArgument: return grpc::StatusCode::INVALID_ARGUMENT;
    case EngineErrorCode::kNotFound: return grpc::StatusCode::NOT_FOUND;
    case EngineErrorCode::kAlreadyExists: return grpc::StatusCode::ALREADY_EXISTS;
    case EngineErrorCode::kCancelled: return grpc::StatusCode::CANCELLED;
    case EngineErrorCode::kUnimplemented: return grpc::StatusCode::UNIMPLEMENTED;
    case EngineErrorCode::kResourceExhausted: return grpc::StatusCode::RESOURCE_EXHAUSTED;
    case EngineErrorCode::kUnavailable: return grpc::StatusCode::UNAVAILABLE;
    case EngineErrorCode::kInternal: return grpc::StatusCode::INTERNAL;
  }
  return grpc::StatusCode::INTERNAL;
}

grpc::Status ToGrpcStatus(const EngineStatus& status) {
  if (status.ok()) {
    return grpc::Status::OK;
  }
  return {ToGrpcCode(status.code), status.message};
}

// Runs an engine call, converting exceptions into a generic INTERNAL status.
// Exception text is logged, never sent to the client.
template <typename Call>
grpc::Status Guarded(const char* rpc, const std::string& execution_id, Call&& call) {
  try {
    return ToGrpcStatus(call());
  } catch (const std::exception& e) {
    spdlog::error("event=engine_exception rpc={} execution_id={} error=\"{}\"", rpc, execution_id,
                  e.what());
  } catch (...) {
    spdlog::error("event=engine_exception rpc={} execution_id={} error=unknown", rpc,
                  execution_id);
  }
  return {grpc::StatusCode::INTERNAL, "internal error"};
}

void LogResult(const char* rpc, const std::string& execution_id, const grpc::Status& status) {
  if (status.ok()) {
    spdlog::info("event=rpc_completed rpc={} execution_id={}", rpc, execution_id);
  } else {
    spdlog::warn("event=rpc_failed rpc={} execution_id={} code={} message=\"{}\"", rpc,
                 execution_id, static_cast<int>(status.error_code()), status.error_message());
  }
}

}  // namespace

TestcaseRunnerService::TestcaseRunnerService(std::shared_ptr<execution::ExecutionEngine> engine)
    : engine_(std::move(engine)) {
  if (!engine_) {
    throw std::invalid_argument("execution engine must not be null");
  }
}

grpc::Status TestcaseRunnerService::Execute(grpc::ServerContext* context,
                                            const v1::ExecuteRequest* request,
                                            grpc::ServerWriter<v1::ExecutionEvent>* writer) {
  const std::string& id = request->execution_id();
  if (auto error = ValidateExecuteRequest(*request)) {
    const grpc::Status status{grpc::StatusCode::INVALID_ARGUMENT, *error};
    LogResult("Execute", id, status);
    return status;
  }
  spdlog::info("event=rpc_started rpc=Execute execution_id={} test_cases={}", id,
               request->test_cases_size());

  // ServerWriter is not thread-safe; the mutex is per call, never global.
  std::mutex write_mutex;
  const execution::EventSink sink = [context, writer, &write_mutex](const v1::ExecutionEvent& e) {
    const std::lock_guard lock(write_mutex);
    return !context->IsCancelled() && writer->Write(e);
  };

  grpc::Status status = Guarded("Execute", id, [&] { return engine_->Execute(*request, sink); });
  if (status.ok() && context->IsCancelled()) {
    status = {grpc::StatusCode::CANCELLED, "client cancelled the call"};
  }
  LogResult("Execute", id, status);
  return status;
}

grpc::Status TestcaseRunnerService::Cancel(grpc::ServerContext* /*context*/,
                                           const v1::CancelExecutionRequest* request,
                                           v1::CancelExecutionResponse* response) {
  const std::string& id = request->execution_id();
  grpc::Status status{grpc::StatusCode::INVALID_ARGUMENT, ""};
  if (auto error = ValidateExecutionId(id)) {
    status = {grpc::StatusCode::INVALID_ARGUMENT, *error};
  } else {
    status = Guarded("Cancel", id, [&] { return engine_->Cancel(id, *response); });
  }
  LogResult("Cancel", id, status);
  return status;
}

grpc::Status TestcaseRunnerService::GetExecutionStatus(grpc::ServerContext* /*context*/,
                                                       const v1::GetExecutionRequest* request,
                                                       v1::ExecutionStatusResponse* response) {
  const std::string& id = request->execution_id();
  grpc::Status status{grpc::StatusCode::INVALID_ARGUMENT, ""};
  if (auto error = ValidateExecutionId(id)) {
    status = {grpc::StatusCode::INVALID_ARGUMENT, *error};
  } else {
    status = Guarded("GetExecutionStatus", id, [&] { return engine_->GetStatus(id, *response); });
  }
  LogResult("GetExecutionStatus", id, status);
  return status;
}

}  // namespace correcta::runner::services
