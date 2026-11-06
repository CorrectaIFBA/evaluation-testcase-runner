#include "runner/common/logging.h"

#include <spdlog/spdlog.h>

namespace correcta::runner::common {

void InitLogging(const std::string& level) {
  spdlog::set_pattern("ts=%Y-%m-%dT%H:%M:%S.%eZ level=%l %v");
  spdlog::set_level(spdlog::level::from_str(level));
}

}  // namespace correcta::runner::common
