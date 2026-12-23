#!/bin/sh
# Builds the two WebAssembly renderers (with and without threads). Needs clang 16+ with wasm-ld; nothing else.
cd "$(dirname "$0")" || exit 1
C="clang++ --target=wasm32 -O3 -ffast-math -std=c++17 -nostdlib -fno-exceptions -fno-rtti -fno-builtin-memset -fvisibility=hidden -msimd128 -mbulk-memory -mnontrapping-fptoint -Wno-psabi"
L="-Wl,-s -Wl,--no-entry -Wl,--export-dynamic -Wl,-z,stack-size=1048576 -Wl,--export=__stack_pointer -Wl,--export=__heap_base"
$C $L -Wl,--initial-memory=67108864 api.cpp -o ../rainier.wasm &
$C -DLITE_THREADS -matomics $L -Wl,--import-memory -Wl,--shared-memory -Wl,--initial-memory=67108864 -Wl,--max-memory=1073741824 api.cpp -o ../rainier-threads.wasm &
wait
ls -l ../*.wasm
