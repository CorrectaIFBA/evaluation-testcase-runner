#include "runner/common/config.h"

#include <array>
#include <charconv>
#include <cstdlib>
#include <stdexcept>
#include <string_view>

namespace correcta::runner::common {

namespace {

constexpr std::array<std::string_view, 7> kLogLevels = {
    "trace", "debug", "info", "warning", "error", "critical", "off"};

std::uint16_t ParsePort(const std::string& text) {
  unsigned value = 0;
  const char* begin = text.data();
  const char* end = begin + text.size();
  const auto [ptr, ec] = std::from_chars(begin, end, value);
  if (ec != std::errc{} || ptr != end || value == 0 || value > 65535) {
    throw std::invalid_argument("RUNNER_PORT must be an integer in 1..65535, got \"" + text + "\"");
  }
  return static_cast<std::uint16_t>(value);
}

}  // namespace

std::string Config::ListenAddress() const {
  return host + ":" + std::to_string(port);
}

EnvironmentLookup ProcessEnvironment() {
  return [](const std::string& name) -> std::optional<std::string> {
    const char* value = std::getenv(name.c_str());  // NOLINT(concurrency-mt-unsafe)
    if (value == nullptr) {
      return std::nullopt;
    }
    return std::string(value);
  };
}

Config LoadConfig(const EnvironmentLookup& lookup) {
  Config config;
  if (auto host = lookup("RUNNER_HOST"); host && !host->empty()) {
    config.host = *host;
  }
  if (auto port = lookup("RUNNER_PORT"); port && !port->empty()) {
    config.port = ParsePort(*port);
  }
  if (auto level = lookup("RUNNER_LOG_LEVEL"); level && !level->empty()) {
    bool known = false;
    for (const auto candidate : kLogLevels) {
      known = known || candidate == *level;
    }
    if (!known) {
      throw std::invalid_argument("RUNNER_LOG_LEVEL is not a valid level: \"" + *level + "\"");
    }
    config.log_level = *level;
  }
  return config;
}

}  // namespace correcta::runner::common
