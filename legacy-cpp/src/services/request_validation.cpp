#include "runner/services/request_validation.h"

#include <cstddef>
#include <unordered_set>

namespace correcta::runner::services {

namespace {
constexpr std::size_t kMaxIdLength = 128;
}  // namespace

std::optional<std::string> ValidateExecutionId(const std::string& execution_id) {
  if (execution_id.empty()) {
    return "execution_id must not be empty";
  }
  if (execution_id.size() > kMaxIdLength) {
    return "execution_id is too long";
  }
  return std::nullopt;
}

std::optional<std::string> ValidateExecuteRequest(const ::correcta::runner::v1::ExecuteRequest& r) {
  if (auto error = ValidateExecutionId(r.execution_id())) {
    return error;
  }
  if (r.language().empty()) {
    return "language must not be empty";
  }
  if (r.source_code().empty()) {
    return "source_code must not be empty";
  }
  if (r.test_cases_size() == 0) {
    return "at least one test case is required";
  }
  std::unordered_set<std::string> seen;
  for (const auto& test_case : r.test_cases()) {
    if (test_case.testcase_id().empty()) {
      return "testcase_id must not be empty";
    }
    if (test_case.testcase_id().size() > kMaxIdLength) {
      return "testcase_id is too long";
    }
    if (!seen.insert(test_case.testcase_id()).second) {
      return "duplicate testcase_id: " + test_case.testcase_id();
    }
  }
  return std::nullopt;
}

}  // namespace correcta::runner::services
