#!/bin/sh
# Links NetCart Desktop's threaded N64 core: Orion's frontend.c with
# mupen64plus-next (Orion patch + NetCart + threaded patch), threads instead
# of Asyncify. Output: reference-emulator/dist-mt/n64.{js,wasm,worker.js}
#   run from Orion's retro-src folder: ./link-threaded.sh <core archive>
set -e

OUT="$(dirname "$0")"/dist-mt; mkdir -p "$OUT"
emcc -O3 -pthread -msimd128 frontend.c -Wl,--whole-archive "$1" -Wl,--no-whole-archive -o "$OUT/n64.js" \
  -sMODULARIZE=1 -sEXPORT_NAME=OrionCore \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=134217728 -sMAXIMUM_MEMORY=2147483648 -sSTACK_SIZE=8388608 -sFORCE_FILESYSTEM=1 \
  -sPTHREAD_POOL_SIZE=12 -sENVIRONMENT=web,worker \
  -sEXPORTED_FUNCTIONS=_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=FS,HEAPU8,UTF8ToString,stringToNewUTF8 \
  -sUSE_ZLIB=1 -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2 -sFULL_ES3=1 -lGL -lEGL
ls -la "$OUT"
