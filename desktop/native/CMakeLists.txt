# Built inside an ares source tree by build.sh.
add_library(netcart-ares MODULE addon.cpp)
target_include_directories(netcart-ares PRIVATE ${CMAKE_SOURCE_DIR} ${CMAKE_SOURCE_DIR}/ares ${NODE_API_HEADERS})
target_compile_definitions(netcart-ares PRIVATE MIA_LIBRARY)  # no windows and menus (hiro)
target_link_libraries(netcart-ares PRIVATE ares::ares ares::mia ares::nall)
set_target_properties(netcart-ares PROPERTIES PREFIX "" SUFFIX ".node" OUTPUT_NAME netcart-ares POSITION_INDEPENDENT_CODE ON)
