#!/bin/sh
# Builds the decoder of the park's heights. Needs clang 16+ with wasm-ld.
cd "$(dirname "$0")" || exit 1
clang++ --target=wasm32 -O3 -ffp-contract=off -std=c++17 -nostdlib -fno-exceptions -fno-rtti -fno-builtin -fvisibility=hidden -mbulk-memory -Wno-parentheses -Wl,--no-entry -Wl,--export-dynamic -Wl,-s -Wl,-z,stack-size=65536 heights.cpp -o heights.wasm && ls -l heights.wasm
