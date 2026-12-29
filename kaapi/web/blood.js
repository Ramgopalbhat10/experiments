// Loads the compiled Blood module and wraps its exports: typed-array views in, plain values out.
export async function load(bytes) {
  let mod;
  const trap = () => {};
  const imports = { env: new Proxy({}, { get: (_, k) => (k === 'memory' ? undefined : trap) }) };
  const r = await WebAssembly.instantiate(bytes, imports);
  mod = r.instance.exports;
  mod.__wasm_call_ctors?.();
  const mem = () => mod.memory.buffer;
  const api = {
    x: mod, mem,
    alloc: (n) => Number(mod.blood_alloc(n, 16)) >>> 0,
    f32: (p, n) => new Float32Array(mem(), p, n),
    u32: (p, n) => new Uint32Array(mem(), p, n),
    u8: (p, n) => new Uint8Array(mem(), p, n),
    /** Run f; if it traps, say which Blood function did. The record is { kind u32, expr u32, name ptr u32, name len u32 }. */
    guard(f) {
      try { return f(); } catch (e) {
        const p = mod.__blood_last_trap_ptr ? mod.__blood_last_trap_ptr() >>> 0 : 0; if (!p) throw e;
        const [kind, expr, at, len] = new Uint32Array(mem(), p, 4); throw new Error(`${e.message} in Blood ${new TextDecoder().decode(new Uint8Array(mem(), at, len))} (trap ${kind}, expression ${expr})`);
      }
    },
  };
  return api;
}

/** Hands the rigged figures over: vertices and clips as floats, then indices, then a table saying what is where. */
export function giveFolk(b, h, name, meta, bin) {
  const f = b.alloc(meta.nf * 4), i = b.alloc(meta.ni * 4), F = b.f32(f, meta.nf), I = b.u32(i, meta.ni); let at = 0, o = 0, q = 0;
  const take = (T, n) => { const a = new T(bin, at, n); at += n * T.BYTES_PER_ELEMENT + 3 & ~3; return a; };
  for (const [kind, n] of meta.runs) {
    if (!kind) { F.set(take(Float32Array, n), o); o += n; continue; }
    const uv = take(Float32Array, n * 2), id = take(Uint32Array, n), p = take(Int16Array, n * 3), w = take(Uint16Array, n * 2), nr = take(Int8Array, n * 3); // packed by tools/folk_pack.mjs
    for (let k = 0; k < n; k++, o += 12) { const a = k * 3, c = k * 2; F[o] = p[a] / 2730; F[o + 1] = p[a + 1] / 2730; F[o + 2] = p[a + 2] / 2730; F[o + 3] = nr[a] / 127; F[o + 4] = nr[a + 1] / 127; F[o + 5] = nr[a + 2] / 127; F[o + 6] = uv[c]; F[o + 7] = uv[c + 1]; F[o + 8] = 1; F[o + 9] = id[k]; F[o + 10] = w[c] / 20000; F[o + 11] = w[c + 1] / 20000; }
  }
  for (const [size, n] of meta.iruns) { I.set(take(size === 2 ? Uint16Array : Uint32Array, n), q); q += n; }
  const t = [meta.bones.length, meta.figures.length, meta.clips.length, ...meta.parent.map((p) => p >>> 0)]; for (const g of meta.figures) { for (const l of g.lods) t.push(l.v, l.nv, l.i, l.ni, l.na); t.push(g.joints, 15 + g.layer); } for (const c of meta.clips) t.push(c.f, c.r, c.n, Math.round(c.dur * 1000), c.how, Math.round(c.speed * 1000));
  const p = b.alloc(t.length * 4); b.u32(p, t.length).set(t); b.guard(() => b.x[name](h, f, meta.nf, i, meta.ni, p, t.length)); return [b.f32(f, meta.nf), b.u32(i, meta.ni)];
}
/** Builds the city in Blood and copies the finished buffers out. */
export function buildCity(b, props, propsBin, folk, folkBin) {
  const x = b.x;
  return b.guard(() => {
    const h = x.kaapi_new();
    giveFolk(b, h, 'kaapi_folk', folk, folkBin); for (const p of props) {
      const v = b.alloc(p.nv * 32), i = b.alloc(p.ni * 4);
      b.u8(v, p.nv * 32).set(new Uint8Array(propsBin, p.v, p.nv * 32));
      b.u8(i, p.ni * 4).set(new Uint8Array(propsBin, p.i, p.ni * 4));
      x.kaapi_prop(h, v, p.nv * 8, i, p.ni);
    }
    x.kaapi_build(h);
    const n = (k) => x.kaapi_count(h, k);
    const nv = n(0), out = { h, nv, lw: n(5), lh: n(6), vt0: n(11), charts: n(7), cols: n(8), index: [] };
    const vp = b.alloc(nv * 36);
    x.kaapi_read_verts(h, vp, nv);
    out.verts = b.u8(vp, nv * 36);
    for (let l = 0; l < 3; l++) {
      const c = n(1 + l), p = b.alloc(c * 4);
      x.kaapi_read_index(h, l, p, c);
      out.index.push([p, c]);
    }
    const nc = n(4), cp = b.alloc(nc * 36);
    x.kaapi_read_chunks(h, cp, nc);
    out.chunks = [];
    const cu = b.u32(cp, nc * 9), cf = b.f32(cp, nc * 9);
    for (let i = 0; i < nc; i++) out.chunks.push({ list: cu[i * 9], first: cu[i * 9 + 1], count: cu[i * 9 + 2], lo: [...cf.subarray(i * 9 + 3, i * 9 + 6)], hi: [...cf.subarray(i * 9 + 6, i * 9 + 9)] });
    const nz = n(9), ns = n(10), nl = out.cols * 9 + nz * 7 + ns * 5, lp = b.alloc(nl * 4);
    x.kaapi_read_level(h, lp, nl);
    out.level = { data: b.f32(lp, nl).slice(), nc: out.cols, nz, ns };
    out.verts = b.u8(vp, nv * 36);
    out.index = out.index.map(([p, c]) => b.u32(p, c));
    return out;
  });
}

/** The playing half: its own small instance, fed only the colliders, cables and spots. */
export function makeGame(b, lev) {
  const x = b.x, lp = b.alloc(lev.data.length * 4); b.f32(lp, lev.data.length).set(lev.data);
  const h = b.guard(() => x.kaapi_game_new(lp, lev.data.length, lev.nc, lev.nz, lev.ns)), ip = b.alloc(64), op = b.alloc(256), MV = 200000, MI = 900000, MR = 1 << 18, MD = 16384, MS = 18000, vp = b.alloc(MV * 36), xp = b.alloc(MI * 4), rp = b.alloc(MR * 4), dp = b.alloc(MD * 4), sp = b.alloc(MS * 4);
  return {
    b, h,
    tick(i, dt) { b.f32(ip, 9).set([i.mx || 0, i.mz || 0, i.yaw || 0, i.pitch || 0, i.jump ? 1 : 0, i.duck ? 1 : 0, i.auto ? 1 : 0, i.clock ? 1 : 0, i.level ? 1 : 0]); b.guard(() => x.kaapi_game_tick(h, ip, 9, dt)); },
    peek() { b.guard(() => x.kaapi_game_peek(h, op, 42)); return b.f32(op, 42).slice(); },
    /** The rigged figures: to the game, and their skins to the renderer if there is one. */
    setFolk(meta, bin, gfx) { const [f, i] = giveFolk(b, h, 'kaapi_game_folk', meta, bin); gfx?.setCast(f, i, meta); }, reset() { x.kaapi_game_reset(h); }, title(t) { x.kaapi_game_title(h, t); }, respawn() { x.kaapi_game_respawn(h); },
    setHand(ab) { const p = b.alloc(ab.byteLength); b.u8(p, ab.byteLength).set(new Uint8Array(ab)); const n = ab.byteLength >> 2; b.guard(() => x.kaapi_game_hand(h, p, n, p, n)); },
    /** Rebuild the moving geometry, hand it to the renderer and return the camera. */
    draw(gfx, dt) {
      b.guard(() => x.kaapi_game_draw(h, op, 26)); const o = b.f32(op, 26).slice(), nv = o[16], no = o[17], ni = no + o[18]; if (nv > MV || ni > MI || o[23] > MR || o[24] > MD || o[25] > MS) throw new Error('moving geometry overflow ' + [nv, ni, o[23], o[24], o[25]]);
      b.guard(() => x.kaapi_game_mesh(h, vp, nv, xp, ni)); gfx.setDynamic(b.u8(vp, nv * 36), b.u32(xp, ni), no);
      b.guard(() => x.kaapi_game_cast(h, rp, o[23], dp, o[24], sp, o[25])); gfx.pose(b.f32(rp, o[23]), b.u32(dp, o[24]), b.f32(sp, o[25]));
      return { eye: [o[0], o[1], o[2]], x: [o[3], o[4], o[5]], y: [o[6], o[7], o[8]], z: [o[9], o[10], o[11]], fov: o[12], cut: o[13] > .5, fade: 1 - o[14], time: o[15], dt };
    },
  };
}
