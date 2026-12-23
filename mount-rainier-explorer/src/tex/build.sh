#!/bin/sh
# Builds the texture packer. Needs clang 16+ with wasm-ld; the kept file is from clang 20, whose BC7 runs about 30% faster.
cd "$(dirname "$0")" || exit 1
clang++ --target=wasm32 -O3 -ffast-math -msimd128 -mbulk-memory -std=c++17 -nostdlib -fno-exceptions -fno-rtti -fno-builtin -fvisibility=hidden -Wno-parentheses -Wl,--no-entry -Wl,--export-dynamic -Wl,-s -Wl,-z,stack-size=65536 squeeze.cpp -o squeeze.wasm && ls -l squeeze.wasm
