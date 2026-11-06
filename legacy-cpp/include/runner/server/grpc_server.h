#pragma once

#include <grpcpp/grpcpp.h>

#include <chrono>
#include <memory>
#include <string>

namespace correcta::runner::server {

// Builds and starts a plaintext gRPC server. Throws std::runtime_error if it cannot bind.
class GrpcServer {
 public:
  GrpcServer(const std::string& address, grpc::Service& service);

  // Port actually bound (useful when the address asked for port 0).
  [[nodiscard]] int Port() const { return port_; }

  // Blocks until the server stops.
  void Wait();

  // Stops accepting calls; in-flight calls get `grace` before cancellation.
  void Shutdown(std::chrono::milliseconds grace);

 private:
  int port_ = 0;
  std::unique_ptr<grpc::Server> server_;
};

}  // namespace correcta::runner::server
