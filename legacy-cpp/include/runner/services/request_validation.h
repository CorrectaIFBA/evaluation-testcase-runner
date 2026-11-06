#pragma once

#include <optional>
#include <string>

#include "runner.pb.h"

namespace correcta::runner::services {

// Each function returns an error message, or nullopt when the request is valid.
std::optional<std::string> ValidateExecuteRequest(const ::correcta::runner::v1::ExecuteRequest& r);
std::optional<std::string> ValidateExecutionId(const std::string& execution_id);

}  // namespace correcta::runner::services
