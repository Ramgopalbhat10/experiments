/*
 * The page's side of park.wasm, which is written in Blood (the .blood files here). Arrays go in and come out as they
 * are: `call` copies them into the module's memory, runs one of its functions, and copies back what it was to fill in.
 */
let up;
/** The module, fetched once for each thread that uses it. */
export const blood = () => (up ||= (async () => {
  const x = (await WebAssembly.instantiate(await (await fetch(new URL('./park.wasm', import.meta.url))).arrayBuffer())).instance.exports; x.__wasm_call_ctors?.();
  return {
    x,
    /** An array to be filled in; one to be read and changed. */
    out: (a) => ({ a, back: true }), both: (a) => ({ a, back: true, go: true }),
    call(name, arrays, ...numbers) {
      const held = arrays.map((q) => { const { a, back, go } = q.a ? q : { a: q, go: true }, p = x.blood_alloc(a.byteLength, 16) >>> 0; if (!p) throw new Error(`${name}: out of memory`); return { a, back, go, p }; });
      try {
        for (const { a, go, p } of held) { const m = new a.constructor(x.memory.buffer, p, a.length); if (go) m.set(a); else m.fill(0); }
        const r = x[name](...held.flatMap(({ a, p }) => [p, a.length]), ...numbers);
        for (const { a, back, p } of held) if (back) a.set(new a.constructor(x.memory.buffer, p, a.length));
        return r;
      } finally { for (const { a, p } of held) x.blood_free(p, a.byteLength); }
    },
  };
})());
