#pragma once

#include <cstdint>
#include <functional>
#include <optional>
#include <string>

namespace correcta::runner::common {

// Looks up one environment variable. Returns nullopt when it is unset.
using EnvironmentLookup = std::function<std::optional<std::string>(const std::string&)>;

struct Config {
  std::string host = "0.0.0.0";
  std::uint16_t port = 50051;
  std::string log_level = "info";

  [[nodiscard]] std::string ListenAddress() const;
};

// Lookup backed by the real process environment.
EnvironmentLookup ProcessEnvironment();

// Reads RUNNER_HOST, RUNNER_PORT, RUNNER_LOG_LEVEL. Throws std::invalid_argument on bad values.
Config LoadConfig(const EnvironmentLookup& lookup);

}  // namespace correcta::runner::common
