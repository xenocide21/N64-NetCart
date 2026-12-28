#!/bin/sh
# The complete source code of the two emulator cores in reference-emulator/,
# as the GNU GPL asks for, in one file: web/source.sh <new .tar.gz>
# Orion's two archives are the ones the cores were built from (2026-12-26).
set -eu
OUT="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
here="$(cd "$(dirname "$0")" && pwd)"; root="$(dirname "$here")"; tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/emulator-source/orion" "$tmp/emulator-source/desktop/native"
cd "$tmp/emulator-source"
for f in mupen64plus-libretro-nx-8623e490a8-orion orion-emulator-frontend; do
  curl -fsS -o "$f.tar" "https://orion.frjoga.com/static/source/$f.tar.gz"
  tar -xf "$f.tar" -C orion; rm "$f.tar"
done
[ "$(find orion/mupen64plus-libretro-nx -type f | wc -l)" -gt 1000 ]
mkdir reference-emulator
cp -r "$root/reference-emulator/build-cores.sh" "$root"/reference-emulator/*.patch "$root/reference-emulator/src" reference-emulator/
cp "$root"/desktop/native/opx_dev.[ch] "$root/desktop/native/opx_protocol.h" desktop/native/
cat > README.txt <<'T'
The source code of the N64 emulator in this browser version: Mupen64Plus-Next
with Orion's changes (orion/mupen64plus-libretro-nx), Orion's frontend
(orion/retro-src), and NetCart's changes (reference-emulator, desktop/native).

To build it, with Emscripten 3.1.52 in PATH:
  sh reference-emulator/build-cores.sh orion/mupen64plus-libretro-nx orion/retro-src work
The page around it is in https://github.com/xenocide21/N64-NetCart, folder web.
T
cd ..; tar -czf "$OUT" emulator-source; ls -la "$OUT"
