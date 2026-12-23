#!/bin/sh
# Checks, tests and builds what is written in Blood. Needs Blood 0.0.19 (https://github.com/anomalyco/blood/releases) on
# the PATH and Clang 19 or newer with wasm-ld: its docs say 16, but what it writes for WebAssembly wants 19. The game
# itself needs neither: park.wasm is kept here, and a later Blood may not read these files (it promises no
# compatibility before 1.0).
set -e
here=$(cd "$(dirname "$0")" && pwd); tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT   # (Blood leaves a store beside what it builds)
cp "$here"/*.blood "$tmp"; cd "$tmp"; blood check; blood test
blood build park.gorge_make -o park.wasm --emit cdylib --target wasm32-unknown-unknown --opt 3
cp park.wasm "$here/park.wasm"; ls -l "$here/park.wasm"
