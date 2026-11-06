#include <gtest/gtest.h>

#include <map>
#include <stdexcept>

#include "runner/common/config.h"

namespace {

using correcta::runner::common::EnvironmentLookup;
using correcta::runner::common::LoadConfig;

EnvironmentLookup FakeEnv(std::map<std::string, std::string> values) {
  return [values = std::move(values)](const std::string& name) -> std::optional<std::string> {
    const auto it = values.find(name);
    if (it == values.end()) {
      return std::nullopt;
    }
    return it->second;
  };
}

TEST(ConfigTest, DefaultsWhenEnvironmentEmpty) {
  const auto config = LoadConfig(FakeEnv({}));
  EXPECT_EQ(config.ListenAddress(), "0.0.0.0:50051");
  EXPECT_EQ(config.log_level, "info");
}

TEST(ConfigTest, ReadsOverrides) {
  const auto config = LoadConfig(FakeEnv(
      {{"RUNNER_HOST", "127.0.0.1"}, {"RUNNER_PORT", "6000"}, {"RUNNER_LOG_LEVEL", "debug"}}));
  EXPECT_EQ(config.ListenAddress(), "127.0.0.1:6000");
  EXPECT_EQ(config.log_level, "debug");
}

TEST(ConfigTest, RejectsBadPort) {
  EXPECT_THROW(LoadConfig(FakeEnv({{"RUNNER_PORT", "abc"}})), std::invalid_argument);
  EXPECT_THROW(LoadConfig(FakeEnv({{"RUNNER_PORT", "70000"}})), std::invalid_argument);
  EXPECT_THROW(LoadConfig(FakeEnv({{"RUNNER_PORT", "0"}})), std::invalid_argument);
}

TEST(ConfigTest, RejectsBadLogLevel) {
  EXPECT_THROW(LoadConfig(FakeEnv({{"RUNNER_LOG_LEVEL", "loud"}})), std::invalid_argument);
}

}  // namespace
