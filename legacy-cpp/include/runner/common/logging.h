#pragma once

#include <string>

namespace correcta::runner::common {

// Sets the default spdlog logger to one-line key=value output at the given level.
void InitLogging(const std::string& level);

}  // namespace correcta::runner::common
