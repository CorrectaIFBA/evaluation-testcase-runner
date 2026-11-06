cmake_minimum_required(VERSION 3.24)

project(correcta_runner
  VERSION 0.1.0
  DESCRIPTION "Correcta Evaluation Testcase Runner"
  LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

option(RUNNER_BUILD_TESTS "Build unit and integration tests" ON)
option(RUNNER_WARNINGS_AS_ERRORS "Treat compiler warnings as errors" OFF)

list(APPEND CMAKE_MODULE_PATH "${CMAKE_CURRENT_SOURCE_DIR}/cmake")
include(RunnerWarnings)
include(RunnerDependencies)
include(RunnerProto)

# Generated gRPC/protobuf code (target: runner_proto).
runner_add_proto_library(runner_proto "${CMAKE_CURRENT_SOURCE_DIR}/proto/runner.proto")

# Layered libraries. Dependencies point downward only:
#   server -> services -> execution -> proto
#                  \-> common
add_library(runner_common STATIC
  src/common/config.cpp
  src/common/logging.cpp)
target_include_directories(runner_common PUBLIC include)
target_link_libraries(runner_common PUBLIC spdlog::spdlog)
runner_enable_warnings(runner_common)

add_library(runner_execution STATIC
  src/execution/unimplemented_execution_engine.cpp)
target_include_directories(runner_execution PUBLIC include)
target_link_libraries(runner_execution PUBLIC runner_proto)
runner_enable_warnings(runner_execution)

add_library(runner_services STATIC
  src/services/request_validation.cpp
  src/services/testcase_runner_service.cpp)
target_include_directories(runner_services PUBLIC include)
target_link_libraries(runner_services PUBLIC runner_execution runner_common)
runner_enable_warnings(runner_services)

add_library(runner_server STATIC
  src/server/grpc_server.cpp)
target_include_directories(runner_server PUBLIC include)
target_link_libraries(runner_server PUBLIC runner_services)
runner_enable_warnings(runner_server)

add_executable(runner src/main.cpp)
target_link_libraries(runner PRIVATE runner_server runner_common)
runner_enable_warnings(runner)

install(TARGETS runner RUNTIME DESTINATION bin)

if(RUNNER_BUILD_TESTS)
  enable_testing()
  add_subdirectory(tests)
endif()
