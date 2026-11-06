#include <grpcpp/grpcpp.h>
#include <gtest/gtest.h>

#include <memory>
#include <thread>
#include <vector>

#include "fake_execution_engine.h"
#include "runner.grpc.pb.h"
#include "runner/execution/unimplemented_execution_engine.h"
#include "runner/server/grpc_server.h"
#include "runner/services/testcase_runner_service.h"

namespace {

namespace v1 = correcta::runner::v1;
using correcta::runner::execution::ExecutionEngine;
using correcta::runner::execution::UnimplementedExecutionEngine;
using correcta::runner::server::GrpcServer;
using correcta::runner::services::TestcaseRunnerService;
using correcta::runner::testing::FakeExecutionEngine;

// Starts a real server on an ephemeral port. Members are ordered so the service outlives the server.
class RunningServer {
 public:
  explicit RunningServer(std::shared_ptr<ExecutionEngine> engine)
      : service_(std::move(engine)),
        server_("127.0.0.1:0", service_),
        stub_(v1::Runner::NewStub(grpc::CreateChannel("127.0.0.1:" + std::to_string(server_.Port()),
                                                      grpc::InsecureChannelCredentials()))) {}

  ~RunningServer() {
    server_.Shutdown(std::chrono::milliseconds(100));
    server_.Wait();
  }

  v1::Runner::Stub& stub() { return *stub_; }
  GrpcServer& server() { return server_; }

 private:
  TestcaseRunnerService service_;
  GrpcServer server_;
  std::unique_ptr<v1::Runner::Stub> stub_;
};

v1::ExecuteRequest ValidRequest(const std::string& id) {
  v1::ExecuteRequest request;
  request.set_execution_id(id);
  request.set_language("cpp");
  request.set_source_code("int main() {}");
  request.add_test_cases()->set_testcase_id("t1");
  return request;
}

TEST(ServerLifecycleTest, StartsOnEphemeralPortAndShutsDown) {
  RunningServer running(std::make_shared<UnimplementedExecutionEngine>());
  EXPECT_GT(running.server().Port(), 0);
}

TEST(ServerLifecycleTest, ThrowsWhenAddressCannotBeBound) {
  TestcaseRunnerService service(std::make_shared<UnimplementedExecutionEngine>());
  EXPECT_THROW(GrpcServer("not an address:::", service), std::runtime_error);
}

TEST(ServerLifecycleTest, WaitReturnsAfterShutdown) {
  RunningServer running(std::make_shared<UnimplementedExecutionEngine>());
  std::thread waiter([&] { running.server().Wait(); });
  running.server().Shutdown(std::chrono::milliseconds(100));
  waiter.join();
}

TEST(ServerRpcTest, ExecuteRejectsInvalidRequest) {
  RunningServer running(std::make_shared<FakeExecutionEngine>());
  grpc::ClientContext context;
  auto reader = running.stub().Execute(&context, v1::ExecuteRequest{});
  v1::ExecutionEvent event;
  EXPECT_FALSE(reader->Read(&event));
  EXPECT_EQ(reader->Finish().error_code(), grpc::StatusCode::INVALID_ARGUMENT);
}

TEST(ServerRpcTest, UnimplementedEngineReturnsUnimplementedAndNoEvents) {
  RunningServer running(std::make_shared<UnimplementedExecutionEngine>());
  grpc::ClientContext context;
  auto reader = running.stub().Execute(&context, ValidRequest("e1"));
  v1::ExecutionEvent event;
  EXPECT_FALSE(reader->Read(&event));
  EXPECT_EQ(reader->Finish().error_code(), grpc::StatusCode::UNIMPLEMENTED);
}

TEST(ServerRpcTest, ExecuteStreamsEventsInOrder) {
  RunningServer running(std::make_shared<FakeExecutionEngine>());
  grpc::ClientContext context;
  auto reader = running.stub().Execute(&context, ValidRequest("e1"));
  v1::ExecutionEvent event;
  ASSERT_TRUE(reader->Read(&event));
  EXPECT_EQ(event.sequence_number(), 1U);
  EXPECT_TRUE(event.has_execution_started());
  ASSERT_TRUE(reader->Read(&event));
  EXPECT_EQ(event.sequence_number(), 2U);
  EXPECT_TRUE(event.has_execution_completed());
  EXPECT_FALSE(reader->Read(&event));
  EXPECT_TRUE(reader->Finish().ok());
}

TEST(ServerRpcTest, EngineExceptionBecomesGenericInternal) {
  RunningServer running(std::make_shared<FakeExecutionEngine>());
  grpc::ClientContext context;
  auto reader = running.stub().Execute(&context, ValidRequest("boom"));
  v1::ExecutionEvent event;
  EXPECT_FALSE(reader->Read(&event));
  const auto status = reader->Finish();
  EXPECT_EQ(status.error_code(), grpc::StatusCode::INTERNAL);
  EXPECT_EQ(status.error_message().find("secret"), std::string::npos);
}

TEST(ServerRpcTest, CancelAndStatusUnimplementedOverTheWire) {
  RunningServer running(std::make_shared<UnimplementedExecutionEngine>());
  {
    grpc::ClientContext context;
    v1::CancelExecutionRequest request;
    request.set_execution_id("e1");
    v1::CancelExecutionResponse response;
    EXPECT_EQ(running.stub().Cancel(&context, request, &response).error_code(),
              grpc::StatusCode::UNIMPLEMENTED);
  }
  {
    grpc::ClientContext context;
    v1::GetExecutionRequest request;
    request.set_execution_id("e1");
    v1::ExecutionStatusResponse response;
    EXPECT_EQ(running.stub().GetExecutionStatus(&context, request, &response).error_code(),
              grpc::StatusCode::UNIMPLEMENTED);
  }
}

TEST(ServerRpcTest, UnknownExecutionIdIsNotFound) {
  RunningServer running(std::make_shared<FakeExecutionEngine>());
  grpc::ClientContext context;
  v1::GetExecutionRequest request;
  request.set_execution_id("nope");
  v1::ExecutionStatusResponse response;
  EXPECT_EQ(running.stub().GetExecutionStatus(&context, request, &response).error_code(),
            grpc::StatusCode::NOT_FOUND);
}

TEST(ServerRpcTest, ConcurrentExecuteCallsAllComplete) {
  RunningServer running(std::make_shared<FakeExecutionEngine>());
  constexpr int kClients = 16;
  std::vector<int> events(kClients, 0);
  std::vector<bool> ok(kClients, false);
  {
    std::vector<std::jthread> threads;
    for (int i = 0; i < kClients; ++i) {
      threads.emplace_back([&, i] {
        grpc::ClientContext context;
        auto reader = running.stub().Execute(&context, ValidRequest("e" + std::to_string(i)));
        v1::ExecutionEvent event;
        while (reader->Read(&event)) {
          ++events[static_cast<std::size_t>(i)];
        }
        ok[static_cast<std::size_t>(i)] = reader->Finish().ok();
      });
    }
  }
  for (int i = 0; i < kClients; ++i) {
    EXPECT_TRUE(ok[static_cast<std::size_t>(i)]);
    EXPECT_EQ(events[static_cast<std::size_t>(i)], 2);
  }
}

}  // namespace
