# Built inside an ares source tree by build.sh.
add_library(netcart-ares MODULE addon.cpp opx_dev.c)
target_include_directories(netcart-ares PRIVATE ${CMAKE_SOURCE_DIR} ${CMAKE_SOURCE_DIR}/ares ${NODE_API_HEADERS})
target_compile_definitions(netcart-ares PRIVATE MIA_LIBRARY)  # no windows and menus (hiro)
target_link_libraries(netcart-ares PRIVATE ares::ares ares::mia ares::nall)
set_target_properties(netcart-ares PROPERTIES PREFIX "" SUFFIX ".node" OUTPUT_NAME netcart-ares POSITION_INDEPENDENT_CODE ON)
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
  # one file that loads on any distribution from the last few years
  target_sources(netcart-ares PRIVATE glibc.c)
  set_source_files_properties(glibc.c PROPERTIES COMPILE_OPTIONS "-fno-lto")
  target_link_options(netcart-ares PRIVATE -static-libstdc++ -static-libgcc -Wl,--exclude-libs,ALL -Wl,--gc-sections -s)
endif()
if(APPLE)
  # Node's own functions are in the program that loads this
  target_link_options(netcart-ares PRIVATE -undefined dynamic_lookup -Wl,-dead_strip -Wl,-x)
endif()
