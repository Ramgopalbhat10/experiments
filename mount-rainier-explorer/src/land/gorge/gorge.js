/*
 * The page's side of gorge.blood: lays out what a gorge is made from as plain numbers, and reads back its mesh.
 * The same few lines run on the page (arriving somewhere: it has to be there now) and in a worker (while walking).
 */
export const load = async () => { const x = (await WebAssembly.instantiate(await (await fetch(new URL('./gorge.wasm', import.meta.url))).arrayBuffer())).instance.exports; x.__wasm_call_ctors?.(); return x; };

/** One gorge as the record `Cut` in gorge.blood. */
export function record({ x0, z0, x1, z1, sLip, exit, W, run0, batter, nLedge, ox, oz, poolS, poolR, tx0, tz0, tc, C, S, floor, trail }) {
  return Float64Array.from([x0, z0, x1, z1, sLip, exit, W, run0, batter, nLedge, ox, oz, poolS, poolR, tx0, tz0, tc, 0, C.length, 0, ...C.flat(), ...S, ...floor, ...trail]);
}
/** cuts: records, the gorge itself first; early: which of them come before it. fine: heights to a cell of the mesh. bare: heights only. */
export function plan(hf, cuts, early, { nx, nz, fine, bare }) {
  const [x0, z0, x1, z1] = cuts[0], H = 16, at = new Float64Array(cuts.reduce((n, c) => n + c.length, H)), R = hf.res, D = hf.detail ? hf.dRes : 0;
  const lo = (v) => Math.floor((v + hf.half) / hf.cell - 0.5) - 1, i0 = lo(x0), j0 = lo(z0), w = lo(x1) + 5 - i0, h = lo(z1) + 5 - j0, on = (v) => Math.max(0, Math.min(R - 1, v));
  const heights = new Float32Array(w * h); for (let j = 0, o = 0; j < h; j++) for (let i = 0; i < w; i++) heights[o++] = hf.heights[on(j0 + j) * R + on(i0 + i)];
  let relief = new Uint8Array(1), a = 0, b = 0, dw = 0;
  if (D) {
    const dl = (v) => Math.floor(Math.max(0, Math.min(D - 1.001, (v + hf.half) / hf.dCell - 0.5))); a = dl(x0); b = dl(z0); dw = dl(x1) + 2 - a; const dh = dl(z1) + 2 - b;
    relief = new Uint8Array(dw * dh); for (let j = 0; j < dh; j++) relief.set(hf.detail.subarray((b + j) * D + a, (b + j) * D + a + dw), j * dw);
  }
  at.set([cuts.length, nx, nz, fine, bare ? 1 : 0, hf.half, hf.cell, i0, j0, w, hf.dCell || 1, D, a, b, dw]);
  let o = H; cuts.forEach((c, k) => { at.set(c, o); at[o + 17] = early[k] ? 1 : 0; o += c.length; });
  return { at, heights, relief, nx, nz, fine, bare };
}
/** Heights everywhere (`image`), and unless bare: places, normals, wetness, triangles. */
export function make(x, { at, heights, relief, nx, nz, fine, bare }) {
  const n = bare ? 1 : (nx + 1) * (nz + 1), sizes = { image: [Float32Array, (nx * fine + 1) * (nz * fine + 1)], pos: [Float32Array, n * 3], normal: [Float32Array, n * 3], wet: [Float32Array, n], index: [Uint32Array, bare ? 1 : nx * nz * 6] };
  const held = [], hold = (bytes) => { const p = x.blood_alloc(bytes, 16) >>> 0; if (!p) throw new Error('gorge: out of memory'); held.push([p, bytes]); return p; };
  try {
    const args = []; for (const a of [at, heights, relief]) { const p = hold(a.byteLength); new a.constructor(x.memory.buffer, p, a.length).set(a); args.push(p, a.length); }
    const out = Object.entries(sizes).map(([k, [T, l]]) => { const p = hold(l * 4); args.push(p, l); return [k, T, p, l]; });
    const used = x.gorge_make(...args) >>> 0, r = {};
    for (const [k, T, p, l] of out) if (!bare || k === 'image') r[k] = new T(x.memory.buffer, p, k === 'index' ? used : l).slice();
    return r;
  } finally { for (const [p, b] of held) x.blood_free(p, b); }
}
