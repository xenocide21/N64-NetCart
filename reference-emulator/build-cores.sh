#!/bin/sh
# Builds both of NetCart's Mupen64Plus cores from Orion's published sources:
# dist/ (one thread) and dist-mt/ (the RDP draws on threads of its own).
#
#   build-cores.sh <Orion's mupen64plus-libretro-nx tree, unpacked> <Orion's retro-src folder> <work folder>
#
# Needs Emscripten 3.1.52 in PATH. The work folder gets a patched copy of the
# tree for each core. This follows "Nintendo 64" in Orion's BUILD-NOTES.md.
set -e
HERE=$(cd "$(dirname "$0")" && pwd); TREE=$(cd "$1" && pwd); RETRO=$(cd "$2" && pwd)
mkdir -p "$3"; WORK=$(cd "$3" && pwd)
MAKE_ARGS="platform=emscripten GLES3=1 LLE=1 HAVE_THR_AL=1 HAVE_OPX=1"

core() {        # <folder in here> <extra compiler flags> <extra link flags>
  SRC=$WORK/$1; OUT=$HERE/$1; mkdir -p "$OUT"
  if [ ! -d "$SRC" ]; then
    cp -a "$TREE" "$SRC.new"; cd "$SRC.new"
    patch -p1 < "$HERE/netcart-reference-core.patch"
    patch -p1 < "$HERE/opx-core.patch"
    cp "$HERE"/src/opx_m64p.[ch] "$HERE"/../desktop/native/opx_dev.[ch] "$HERE"/../desktop/native/opx_protocol.h mupen64plus-core/src/device/cart/
    mv "$SRC.new" "$SRC"
  fi
  cd "$SRC"
  # The makefile ends by linking a program of its own, which we don't want and
  # which fails with -pthread. All objects are there by then; if not, emar says so.
  emmake make $MAKE_ARGS CC="emcc $2" CXX="em++ $2" -j"$(nproc)" > build.log 2>&1 || true
  # The RSP and Angrylion again, with WebAssembly SIMD
  emmake make $MAKE_ARGS CC="emcc $2" CXX="em++ $2" -n -B > commands.txt 2>/dev/null || true
  grep -E "rsp-cxd4/rsp.c|angrylion/(n64video|interface).c|parallel_al.cpp" commands.txt > simd-cmds.txt
  sh "$RETRO/build-n64-simd.sh" simd-cmds.txt
  rm -f n64-core.a
  emar rcs n64-core.a $(grep -- "-o mupen64plus_next_libretro_emscripten.bc" commands.txt | tr ' ' '\n' | grep '\.o$')
  cd "$RETRO"
  emcc -O3 $2 frontend.c shims/n64-shim.c -Wl,--whole-archive "$SRC/n64-core.a" -Wl,--no-whole-archive -o "$OUT/n64.js" \
    -sMODULARIZE=1 -sEXPORT_NAME=OrionCore -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=2147483648 -sFORCE_FILESYSTEM=1 \
    -sENVIRONMENT=web,worker,node -sEXPORTED_FUNCTIONS=_malloc,_free \
    -sEXPORTED_RUNTIME_METHODS=FS,HEAPU8,UTF8ToString,stringToNewUTF8,specialHTMLTargets \
    $(cat n64.flags) -msimd128 -sASYNCIFY=1 "-sASYNCIFY_ONLY=$(cat n64.asyncify)" -sASYNCIFY_STACK_SIZE=65536 $3
  ls -la "$OUT"
}

core dist "" ""
# Its threads are Web Workers also in NetCart Desktop, so it is built without
# Node support. The app says how many threads to make (Module.orionPool).
core dist-mt "-pthread" "-pthread -sENVIRONMENT=web,worker -sPTHREAD_POOL_SIZE=Module.orionPool||2"
