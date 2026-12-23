// One of the renderer's extra threads: the same module on the same memory, with a stack of its own.
onmessage = async ({ data: { mod, mem, id, stack } }) => {
  const x = (await WebAssembly.instantiate(mod, { env: { memory: mem, now: () => 0 } })).exports;
  x.__stack_pointer.value = stack;
  x.helper(id);
};
