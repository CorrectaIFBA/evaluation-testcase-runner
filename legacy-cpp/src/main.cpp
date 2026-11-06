#include <spdlog/spdlog.h>

#include <chrono>
#include <cerrno>
#include <csignal>
#include <cstring>
#include <exception>
#include <memory>
#include <thread>

#include "runner/common/config.h"
#include "runner/common/logging.h"
#include "runner/execution/unimplemented_execution_engine.h"
#include "runner/server/grpc_server.h"
#include "runner/services/testcase_runner_service.h"

namespace {

constexpr std::chrono::seconds kShutdownGrace{10};

}  // namespace

int main() {
  using namespace correcta::runner;  // NOLINT(google-build-using-namespace)

  // Block termination signals before any thread starts so every thread
  // inherits the mask and only the dedicated waiter below receives them.
  sigset_t signals;
  sigemptyset(&signals);
  sigaddset(&signals, SIGINT);
  sigaddset(&signals, SIGTERM);
  if (const int rc = pthread_sigmask(SIG_BLOCK, &signals, nullptr); rc != 0) {
    spdlog::critical("event=fatal error=\"pthread_sigmask failed: {}\"", std::strerror(rc));
    return 1;
  }

  try {
    const auto config = common::LoadConfig(common::ProcessEnvironment());
    common::InitLogging(config.log_level);

    services::TestcaseRunnerService service(
        std::make_shared<execution::UnimplementedExecutionEngine>());
    server::GrpcServer rpc_server(config.ListenAddress(), service);

    // Declared after the server so it is joined first. Its destructor requests stop, so the
    // waiter exits within one poll interval even if the server stops without a signal.
    std::jthread signal_waiter([&rpc_server, &signals](const std::stop_token& stop) {
      const timespec poll_interval{0, 200'000'000};
      while (!stop.stop_requested()) {
        const int received = sigtimedwait(&signals, nullptr, &poll_interval);
        if (received < 0 && (errno == EAGAIN || errno == EINTR)) {
          continue;
        }
        if (received < 0) {
          spdlog::error("event=sigwait_failed error=\"{}\"", std::strerror(errno));
        } else {
          spdlog::info("event=signal_received signal={}", received);
        }
        rpc_server.Shutdown(std::chrono::duration_cast<std::chrono::milliseconds>(kShutdownGrace));
        return;
      }
    });

    rpc_server.Wait();
  } catch (const std::exception& e) {
    spdlog::critical("event=fatal error=\"{}\"", e.what());
    return 1;
  }

  spdlog::info("event=server_stopped");
  return 0;
}
