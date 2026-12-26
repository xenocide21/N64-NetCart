#!/usr/bin/env bash
# Builds the native N64 engine (ares' core as a Node addon) into
# desktop/native/dist. Windows: Git Bash with Visual Studio and ClangCL.
# Linux: clang, cmake 3.28 or newer and ninja; nothing else.
#   bash desktop/native/build.sh [work folder]
set -euo pipefail
ARES=99a40a4                      # the ares commit this was made and tested with
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${1:-$HERE/build}"
mkdir -p "$WORK" "$HERE/dist"
cd "$WORK"
if [ ! -d ares ]; then git clone --filter=blob:none https://github.com/ares-emulator/ares.git ares; fi
if [ ! -d headers/node_modules/node-api-headers ]; then npm install --prefix headers --no-audit --no-fund node-api-headers@1.9.0; fi
cd ares
git checkout -q -f "$ARES"
# the addon starts Vulkan itself, so it can report that there is none
sed -i 's/^  atomic<bool> _vulkanNeedsLoad/public:\n&/' ares/n64/system/system.hpp
# a Vulkan driver that draws on the CPU (Linux often has Mesa's) is slower than
# the WebAssembly cores: count it as none, except in tests
sed -i 's/^  if(!context.init_instance_and_device(.*/&\n  if(context.get_gpu_props().deviceType == VK_PHYSICAL_DEVICE_TYPE_CPU \&\& !getenv("NETCART_SOFTWARE_VULKAN")) return;/' ares/n64/vulkan/vulkan.cpp
grep -q NETCART_SOFTWARE_VULKAN ares/n64/vulkan/vulkan.cpp
rm -rf netcart; mkdir netcart; cp "$HERE"/CMakeLists.txt "$HERE"/*.cpp "$HERE"/*.hpp "$HERE"/*.h "$HERE"/*.c netcart/
grep -q "add_subdirectory(netcart)" CMakeLists.txt || sed -i 's/^add_subdirectory(desktop-ui)/&\nadd_subdirectory(netcart)/' CMakeLists.txt
HEADERS="$WORK/headers/node_modules/node-api-headers/include"
if [ "${OS:-}" = Windows_NT ]; then
  cmake --preset windows-ci-cl-native -B build-nc -DARES_CORES=n64 -DENABLE_CCACHE=OFF -DARES_BUILD_OPTIONAL_TARGETS=OFF -DNODE_API_HEADERS="$(cygpath -m "$HEADERS")"
else
  # without ares' own window, sound and menus: they need GTK, SDL and more just to configure
  sed -i -E 's/^add_subdirectory\((ruby|hiro|desktop-ui)\)/#&/' CMakeLists.txt
  cmake -S . -B build-nc -G Ninja -DARES_CORES=n64 -DARES_SKIP_DEPS=ON -DCMAKE_BUILD_TYPE=RelWithDebInfo -DENABLE_IPO=ON -DARES_BUILD_LOCAL=OFF \
    -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ -DCMAKE_POSITION_INDEPENDENT_CODE=ON -DNODE_API_HEADERS="$HEADERS" ${NETCART_CMAKE:-}
fi
cmake --build build-nc --config RelWithDebInfo --target netcart-ares --parallel
cp "$(find build-nc/netcart -name netcart-ares.node | head -1)" LICENSE "$HERE/dist/"
ls -la "$HERE/dist"
