include(GoogleTest)

add_library(runner_test_support INTERFACE)
target_include_directories(runner_test_support INTERFACE support)
target_link_libraries(runner_test_support INTERFACE runner_execution)

add_executable(runner_unit_tests
  unit/config_test.cpp
  unit/request_validation_test.cpp
  unit/testcase_runner_service_test.cpp)
target_link_libraries(runner_unit_tests PRIVATE
  runner_services runner_common runner_test_support GTest::gtest_main)
runner_enable_warnings(runner_unit_tests)
gtest_discover_tests(runner_unit_tests PROPERTIES LABELS unit)

add_executable(runner_integration_tests
  integration/server_test.cpp)
target_link_libraries(runner_integration_tests PRIVATE
  runner_server runner_test_support GTest::gtest_main)
runner_enable_warnings(runner_integration_tests)
gtest_discover_tests(runner_integration_tests PROPERTIES LABELS integration)
