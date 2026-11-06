#include "runner/server/grpc_server.h"

#include <spdlog/spdlog.h>

#include <stdexcept>

namespace correcta::runner::server {

GrpcServer::GrpcServer(const std::string& address, grpc::Service& service) {
  grpc::ServerBuilder builder;
  builder.AddListeningPort(address, grpc::InsecureServerCredentials(), &port_);
  builder.RegisterService(&service);
  server_ = builder.BuildAndStart();
  if (!server_ || port_ == 0) {
    throw std::runtime_error("failed to start gRPC server on " + address);
  }
  spdlog::info("event=server_started address={} port={}", address, port_);
}

void GrpcServer::Wait() {
  server_->Wait();
}

void GrpcServer::Shutdown(std::chrono::milliseconds grace) {
  server_->Shutdown(std::chrono::system_clock::now() + grace);
}

}  // namespace correcta::runner::server
