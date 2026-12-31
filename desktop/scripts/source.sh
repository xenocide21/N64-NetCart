#!/bin/sh
# Everything NetCart Desktop is made from, in one file: this repository as it is
# checked out (the last commit), and the complete source of the Mupen64Plus core.
# The licenses of that core ask for it next to every download (LICENSES.txt).
#   sh desktop/scripts/source.sh <new .tar.gz> [commit or tag]
set -eu
OUT="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"; AT="${2:-HEAD}"
root="$(cd "$(dirname "$0")/../.." && pwd)"; tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
dir="$tmp/$(basename "$OUT" .tar.gz)"; mkdir -p "$dir/N64-NetCart"
git -C "$root" archive "$AT" | tar -xf - -C "$dir/N64-NetCart"
sh "$root/web/source.sh" "$tmp/emulator.tar.gz" >&2
tar -xzf "$tmp/emulator.tar.gz" -C "$dir"
cp "$root/desktop/LICENSES.txt" "$dir/"
cat > "$dir/README.txt" <<'T'
N64-NetCart       NetCart Desktop, the network model, and NetCart's changes to both
                  emulator cores. desktop/README.md says how to build it. The build
                  of the ares core (desktop/native/build.sh) fetches ares itself,
                  at a fixed commit, from https://github.com/ares-emulator/ares
emulator-source   the complete source code of the Mupen64Plus core, with the changes
                  by Orion and NetCart; its README.txt says how to build it
LICENSES.txt      whose work it is, and under which licenses
T
tar -czf "$OUT" -C "$tmp" "$(basename "$dir")"; ls -la "$OUT"
