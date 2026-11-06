#pragma once

#include <memory>
#include <stdexcept>

#include "runner.grpc.pb.h"
#include "runner/execution/execution_engine.h"

namespace correcta::runner::services {

// gRPC adapter: validates requests and delegates to an ExecutionEngine.
class TestcaseRunnerService final : public ::correcta::runner::v1::Runner::Service {
 public:
  explicit TestcaseRunnerService(std::shared_ptr<execution::ExecutionEngine> engine);

  grpc::Status Execute(grpc::ServerContext* context, const v1::ExecuteRequest* request,
                       grpc::ServerWriter<v1::ExecutionEvent>* writer) override;
  grpc::Status Cancel(grpc::ServerContext* context, const v1::CancelExecutionRequest* request,
                      v1::CancelExecutionResponse* response) override;
  grpc::Status GetExecutionStatus(grpc::ServerContext* context,
                                  const v1::GetExecutionRequest* request,
                                  v1::ExecutionStatusResponse* response) override;

 private:
  std::shared_ptr<execution::ExecutionEngine> engine_;
};

}  // namespace correcta::runner::services
