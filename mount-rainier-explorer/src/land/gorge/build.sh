#!/bin/sh
# Checks, tests and builds gorge.blood. Needs Blood 0.0.19 (https://github.com/anomalyco/blood/releases) on the PATH and
# Clang 19 or newer with wasm-ld: its docs say 16, but what it writes for WebAssembly wants 19. The game itself needs
# neither: gorge.wasm is kept here, and a later Blood may not read this file (it promises no compatibility before 1.0).
set -e
here=$(cd "$(dirname "$0")" && pwd); tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT   # (Blood leaves a store beside what it builds)
cp "$here"/*.blood "$tmp"; cd "$tmp"; blood check; blood test
blood build gorge.gorge_make -o gorge.wasm --emit cdylib --target wasm32-unknown-unknown --opt 3
cp gorge.wasm "$here/gorge.wasm"; ls -l "$here/gorge.wasm"
