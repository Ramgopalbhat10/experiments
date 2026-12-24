// Loads the compiled Blood module and wraps its exports: typed-array views in, plain values out.
export async function load(bytes) {
  let mod;
  const trap = () => {};
  const imports = { env: new Proxy({}, { get: (_, k) => (k === 'memory' ? undefined : trap) }) };
  const r = await WebAssembly.instantiate(bytes, imports);
  mod = r.instance.exports;
  const mem = () => mod.memory.buffer;
  const api = {
    x: mod, mem,
    alloc: (n) => Number(mod.blood_alloc(n, 16)) >>> 0,
    f32: (p, n) => new Float32Array(mem(), p, n),
    u32: (p, n) => new Uint32Array(mem(), p, n),
    u8: (p, n) => new Uint8Array(mem(), p, n),
    /** Run f, turning a wasm trap into file:line of the Blood source. */
    guard(f) {
      try { return f(); } catch (e) {
        const c = mod.blood_last_trap_code ? mod.blood_last_trap_code() : 0;
        throw new Error(`${e.message} at blood file ${Math.floor(c / 100000)} line ${c % 100000}`);
      }
    },
  };
  return api;
}

/** Builds the city in Blood and copies the finished buffers out. */
export function buildCity(b, propsJson, propsBin) {
  const x = b.x;
  return b.guard(() => {
    const h = x.manja_new();
    for (const p of propsJson) {
      const v = b.alloc(p.nv * 32), i = b.alloc(p.ni * 4);
      b.u8(v, p.nv * 32).set(new Uint8Array(propsBin, p.v, p.nv * 32));
      b.u8(i, p.ni * 4).set(new Uint8Array(propsBin, p.i, p.ni * 4));
      x.manja_prop(h, v, p.nv * 8, i, p.ni);
    }
    x.manja_build(h);
    const n = (k) => x.manja_count(h, k);
    const nv = n(0), out = { h, nv, lw: n(5), lh: n(6), charts: n(7), cols: n(8), index: [] };
    const vp = b.alloc(nv * 36);
    x.manja_read_verts(h, vp, nv);
    out.verts = b.u8(vp, nv * 36);
    for (let l = 0; l < 3; l++) {
      const c = n(1 + l), p = b.alloc(c * 4);
      x.manja_read_index(h, l, p, c);
      out.index.push([p, c]);
    }
    const nc = n(4), cp = b.alloc(nc * 36);
    x.manja_read_chunks(h, cp, nc);
    out.chunks = [];
    const cu = b.u32(cp, nc * 9), cf = b.f32(cp, nc * 9);
    for (let i = 0; i < nc; i++) out.chunks.push({ list: cu[i * 9], first: cu[i * 9 + 1], count: cu[i * 9 + 2], lo: [...cf.subarray(i * 9 + 3, i * 9 + 6)], hi: [...cf.subarray(i * 9 + 6, i * 9 + 9)] });
    out.verts = b.u8(vp, nv * 36);
    out.index = out.index.map(([p, c]) => b.u32(p, c));
    return out;
  });
}
