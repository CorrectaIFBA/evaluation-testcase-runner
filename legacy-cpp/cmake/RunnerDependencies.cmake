# Dependency strategy
#   gRPC + Protobuf : system packages, found via find_package.
#                     The Docker image pins them through the base image
#                     (Ubuntu 24.04: gRPC 1.51, protobuf 3.21). Building gRPC
#                     from source adds ~30 min to every clean build.
#   spdlog, GTest   : find_package first; if missing, FetchContent downloads a
#                     pinned release tarball verified by SHA-256.
include(FetchContent)

find_package(Protobuf REQUIRED)
find_package(gRPC CONFIG REQUIRED)

FetchContent_Declare(spdlog
  URL https://github.com/gabime/spdlog/archive/refs/tags/v1.14.1.tar.gz
  URL_HASH SHA256=1586508029a7d0670dfcb2d97575dcdc242d3868a259742b69f100801ab4e16b
  FIND_PACKAGE_ARGS CONFIG)

if(RUNNER_BUILD_TESTS)
  set(INSTALL_GTEST OFF CACHE BOOL "" FORCE)
  FetchContent_Declare(googletest
    URL https://github.com/google/googletest/archive/refs/tags/v1.14.0.tar.gz
    URL_HASH SHA256=8ad598c73ad796e0d8280b082cebd82a630d73e73cd3c70057938a6501bba5d7
    FIND_PACKAGE_ARGS NAMES GTest CONFIG)
  FetchContent_MakeAvailable(googletest)
endif()

FetchContent_MakeAvailable(spdlog)
