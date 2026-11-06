#include <gtest/gtest.h>

#include "runner/services/request_validation.h"

namespace {

using correcta::runner::services::ValidateExecuteRequest;
using correcta::runner::v1::ExecuteRequest;

ExecuteRequest ValidRequest() {
  ExecuteRequest request;
  request.set_execution_id("e1");
  request.set_language("cpp");
  request.set_source_code("int main() {}");
  request.add_test_cases()->set_testcase_id("t1");
  return request;
}

TEST(RequestValidationTest, AcceptsValidRequest) {
  EXPECT_FALSE(ValidateExecuteRequest(ValidRequest()).has_value());
}

TEST(RequestValidationTest, RejectsMissingFields) {
  auto request = ValidRequest();
  request.clear_execution_id();
  EXPECT_TRUE(ValidateExecuteRequest(request).has_value());

  request = ValidRequest();
  request.clear_language();
  EXPECT_TRUE(ValidateExecuteRequest(request).has_value());

  request = ValidRequest();
  request.clear_source_code();
  EXPECT_TRUE(ValidateExecuteRequest(request).has_value());

  request = ValidRequest();
  request.clear_test_cases();
  EXPECT_TRUE(ValidateExecuteRequest(request).has_value());
}

TEST(RequestValidationTest, RejectsDuplicateTestcaseIds) {
  auto request = ValidRequest();
  request.add_test_cases()->set_testcase_id("t1");
  EXPECT_TRUE(ValidateExecuteRequest(request).has_value());
}

}  // namespace
