# runner_add_proto_library(<target> <proto-file>)
#
# Runs protoc + grpc_cpp_plugin at build time. Output goes to the build tree
# (${CMAKE_BINARY_DIR}/generated); nothing generated is ever committed.
# The custom command depends on the .proto file, so edits regenerate code.
function(runner_add_proto_library target proto_file)
  get_filename_component(proto_dir "${proto_file}" DIRECTORY)
  get_filename_component(proto_name "${proto_file}" NAME_WE)
  set(out_dir "${CMAKE_BINARY_DIR}/generated")
  file(MAKE_DIRECTORY "${out_dir}")

  set(generated
    "${out_dir}/${proto_name}.pb.cc" "${out_dir}/${proto_name}.pb.h"
    "${out_dir}/${proto_name}.grpc.pb.cc" "${out_dir}/${proto_name}.grpc.pb.h")

  add_custom_command(
    OUTPUT ${generated}
    COMMAND $<TARGET_FILE:protobuf::protoc>
            --proto_path=${proto_dir}
            --cpp_out=${out_dir}
            --grpc_out=${out_dir}
            --plugin=protoc-gen-grpc=$<TARGET_FILE:gRPC::grpc_cpp_plugin>
            ${proto_file}
    DEPENDS ${proto_file} protobuf::protoc gRPC::grpc_cpp_plugin
    COMMENT "Generating protobuf/gRPC C++ from ${proto_name}.proto"
    VERBATIM)

  add_library(${target} STATIC ${generated})
  # SYSTEM: generated code is not ours to warn about.
  target_include_directories(${target} SYSTEM PUBLIC "${out_dir}")
  target_link_libraries(${target} PUBLIC gRPC::grpc++ protobuf::libprotobuf)
endfunction()
