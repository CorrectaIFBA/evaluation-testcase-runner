#include <gtest/gtest.h>

#include "fake_execution_engine.h"
#include "runner/execution/unimplemented_execution_engine.h"
#include "runner/services/testcase_runner_service.h"

namespace {

namespace v1 = correcta::runner::v1;
using correcta::runner::execution::UnimplementedExecutionEngine;
using correcta::runner::services::TestcaseRunnerService;
using correcta::runner::testing::FakeExecutionEngine;

v1::CancelExecutionRequest CancelRequest(const std::string& id) {
  v1::CancelExecutionRequest request;
  request.set_execution_id(id);
  return request;
}

v1::GetExecutionRequest StatusRequest(const std::string& id) {
  v1::GetExecutionRequest request;
  request.set_execution_id(id);
  return request;
}

TEST(ServiceTest, RejectsNullEngine) {
  EXPECT_THROW(TestcaseRunnerService(nullptr), std::invalid_argument);
}

TEST(ServiceTest, CancelRejectsEmptyId) {
  TestcaseRunnerService service(std::make_shared<FakeExecutionEngine>());
  grpc::ServerContext context;
  v1::CancelExecutionResponse response;
  const auto request = CancelRequest("");
  EXPECT_EQ(service.Cancel(&context, &request, &response).error_code(),
            grpc::StatusCode::INVALID_ARGUMENT);
}

TEST(ServiceTest, CancelDelegatesToEngine) {
  TestcaseRunnerService service(std::make_shared<FakeExecutionEngine>());
  grpc::ServerContext context;
  v1::CancelExecutionResponse response;
  const auto request = CancelRequest("known");
  EXPECT_TRUE(service.Cancel(&context, &request, &response).ok());
  EXPECT_EQ(response.status(), v1::CANCELLATION_STATUS_CANCEL_REQUESTED);
}

TEST(ServiceTest, CancelUnknownIdIsNotFound) {
  TestcaseRunnerService service(std::make_shared<FakeExecutionEngine>());
  grpc::ServerContext context;
  v1::CancelExecutionResponse response;
  const auto request = CancelRequest("nope");
  EXPECT_EQ(service.Cancel(&context, &request, &response).error_code(),
            grpc::StatusCode::NOT_FOUND);
}

TEST(ServiceTest, GetStatusDelegatesAndMapsNotFound) {
  TestcaseRunnerService service(std::make_shared<FakeExecutionEngine>());
  grpc::ServerContext context;
  v1::ExecutionStatusResponse response;
  auto request = StatusRequest("known");
  EXPECT_TRUE(service.GetExecutionStatus(&context, &request, &response).ok());
  EXPECT_EQ(response.status(), v1::EXECUTION_STATUS_RUNNING);

  request = StatusRequest("nope");
  EXPECT_EQ(service.GetExecutionStatus(&context, &request, &response).error_code(),
            grpc::StatusCode::NOT_FOUND);
}

TEST(ServiceTest, UnimplementedEngineNeverReportsSuccess) {
  TestcaseRunnerService service(std::make_shared<UnimplementedExecutionEngine>());
  grpc::ServerContext context;

  v1::CancelExecutionResponse cancel_response;
  const auto cancel_request = CancelRequest("e1");
  EXPECT_EQ(service.Cancel(&context, &cancel_request, &cancel_response).error_code(),
            grpc::StatusCode::UNIMPLEMENTED);

  v1::ExecutionStatusResponse status_response;
  const auto status_request = StatusRequest("e1");
  EXPECT_EQ(service.GetExecutionStatus(&context, &status_request, &status_response).error_code(),
            grpc::StatusCode::UNIMPLEMENTED);
}

}  // namespace
