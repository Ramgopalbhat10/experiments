// The no-GPU renderer's own thread: owns the canvas and the WebAssembly module, shares the work of a
// frame with helper threads when the page may use shared memory, and uses idle time for the slow parts.
import { blood } from '../blood/park.js';
let X, mem, ctx, canvas, threads = 1, W = 0, H = 0, img, id = 0, lost = false;
const free = new Map(), size = new Map();
/** Memory in pieces of a few sizes (four to each doubling), handed out again once given back. */
function take(bytes) {
  let c = 64; while (c < bytes) c *= 2; if (c > 256) c = Math.ceil(bytes / (c / 8)) * (c / 8);
  const p = free.get(c)?.pop() ?? X.take(c);
  size.set(p, c); return p;
}
function give(p) { if (!p) return; const c = size.get(p); size.delete(p); if (!free.has(c)) free.set(c, []); free.get(c).push(p); }
/** What came in a message is in the renderer's own memory now: its arrays go at once, not whenever the browser next clears up. */
const spend = (m) => { for (const k in m) { const b = m[k]?.buffer; if (b instanceof ArrayBuffer && b.byteLength > 4096 && b.transfer) b.transfer(0); } };
const put = (a, p = take(a.byteLength)) => { new Uint8Array(mem.buffer, p, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); return p; };
const own = (a) => { const p = X.take(a.byteLength + 64); return put(a, p); };

const throws = new Set(), texs = new Map(), sets = new Map(), sizes = new Map(), geos = new Map(), patchMem = [];
let queue = [], frames = [], started = false, gotLand, bgMs = 6;

/** A few workers that unpack pictures, each told where in memory the answer goes; closed once all is in. */
function unpackers(n, shared) {
  const W = Array.from({ length: n }, () => { const w = new Worker(new URL('./unpack-worker.js', import.meta.url), { type: 'module' }); if (shared) w.postMessage({ memory: mem }); w.jobs = 0; w.onerror = (e) => { for (const q of wait.values()) q[1](new Error(e.message || 'unpack')); }; return w; });
  const wait = new Map(); let id = 0;
  for (const w of W) w.onmessage = ({ data: m }) => { w.jobs--; const [ok, no] = wait.get(m.id); wait.delete(m.id); if (m.error) no(new Error(m.error)); else ok(m.out); };
  const ask = (m, at) => new Promise((ok, no) => {
    const w = W.reduce((a, b) => (b.jobs < a.jobs ? b : a)); w.jobs++; wait.set(++id, [ok, no]); w.postMessage({ ...m, id });
  }).then((o) => { if (o) o.forEach((a, i) => new Uint8Array(mem.buffer, at[i], a.byteLength).set(new Uint8Array(a.buffer))); });
  return { ask, close() { W.forEach((w) => w.terminate()); } };
}

const DO = {
  async init(m) {
    const shared = m.threads > 1;
    let mod;
    if (shared) {
      mem = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      mod = await WebAssembly.compileStreaming(fetch(m.url + 'rainier-threads.wasm'));
      X = (await WebAssembly.instantiate(mod, { env: { memory: mem, now: () => performance.now() } })).exports;
    } else {
      X = (await WebAssembly.instantiateStreaming(fetch(m.url + 'rainier.wasm'), { env: { now: () => performance.now() } })).instance.exports;
      mem = X.memory;
    }
    threads = m.threads; canvas = m.canvas; ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    // where everything goes; the page fills in the land itself while the pictures unpack
    const n = m.sizes, at = {}, A = m.assets, room = (b) => X.take(b + 64);
    for (const k in n) at[k] = room(n[k]);
    const land = new Promise((ok) => { gotLand = ok; }); postMessage({ room: true, memory: shared ? mem : null, at, sizes: n });
    const U = unpackers(Math.max(1, Math.min(3, m.cores - 1)), shared), pic = { sat: room(2048 * 2048 * 2), shape: room(64 ** 3), detail: room(32 ** 3), weather: room(256 * 256 * 2) };
    const layer = 512 * 512 * 8, gc = room(layer * 3), gn = room(layer * 4), names = Object.keys(m.kinds), jobs = [];
    const sheets = [...new Set(names.map((k) => m.kinds[k].sheet))].map((s) => ({ s, list: names.filter((k) => m.kinds[k].sheet === s).map((k) => { const q = m.kinds[k], b = q.cw * q.az * q.ch * 3 >> (m.small ? 2 : 0); return { k, q, at: [room(b * 4), room(b)] }; }) }));
    for (const { s, list } of sheets.sort((a, b) => b.list.length - a.list.length)) jobs.push(U.ask({ do: 'sheet', url: `${A}/${s}`, list, half: m.small }, list.flatMap((l) => l.at)));
    jobs.push(U.ask({ do: 'sat', url: `${A}/satellite.webp`, at: pic.sat }, [pic.sat]), U.ask({ do: 'plain', k: 3, url: `${A}/ground_c.webp`, at: gc }, [gc]), U.ask({ do: 'normals', url: `${A}/ground_n.webp`, at: gn }, [gn]));
    for (const [k, c] of [['shape', 1], ['detail', 1], ['weather', 2]]) jobs.push(U.ask({ do: 'plain', k: c, url: `${A}/${k}.webp`, at: pic[k] }, [pic[k]]));
    const lat = new Float32Array(65536); { let q = 12345; for (let i = 0; i < 65536; i++) { q = (Math.imul(q, 1664525) + 1013904223) >>> 0; let x = q; x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b) >>> 0; x ^= x >>> 13; lat[i] = (x >>> 8) / 16777216; } }
    await Promise.all(jobs); U.close();
    X.layers(gc, gn); X.spare(gc, layer * 3); X.spare(gn, layer * 4);   // (the next to ask for memory get what only the unpacking needed)
    for (const { list } of sheets) for (const { k, q, at: [a, b] } of list) { X.addKind(names.indexOf(k), q.R, q.H, q.cw >> (m.small ? 1 : 0), q.ch >> (m.small ? 1 : 0), q.az, 3, a, b); const n = q.cw * q.az * q.ch * 3 >> (m.small ? 2 : 0); X.spare(a, n * 4); X.spare(b, n); }
    for (const k of names) X.leafy(names.indexOf(k), /grass|tuft/.test(k) ? 2 : /shrub|heath|bush|herb|sprig|sorrel|maple/.test(k) ? 1 : 0);
    const { x: B } = await blood(), gb = 129024, g = B.blood_alloc(gb, 16) >>> 0; B.park_grain(g, gb); X.grain(put(new Uint8Array(B.memory.buffer, g, gb), room(gb))); B.blood_free(g, gb);
    const { world: w, cells: used } = await land, end = used + 63 & ~63;
    const segs = own(w.segs); if (!shared) for (const k in at) new Uint8Array(mem.buffer, at[k], w[k].byteLength).set(new Uint8Array(w[k].buffer, w[k].byteOffset, w[k].byteLength));
    X.spare(at.cells + end, n.cells - end);   // (it was not known how small it would be)
    X.init(threads, m.maxPix, m.pano, own(lat), at.heights, at.detail, at.cells, pic.sat, at.mosaic, segs, w.segs.length / 6, pic.shape, pic.detail, pic.weather);
    if (shared) for (let i = 1; i < threads; i++) {
      const h = new Worker(new URL('./helper-worker.js', import.meta.url), { type: 'module' });
      h.postMessage({ mod, mem, id: i, stack: X.take(1 << 18) + (1 << 18) });
    }
    started = true; postMessage({ ready: true });
  },
  set(m) {
    const o = sets.get(m.id); if (o) give(o);
    const p = m.n ? put(m.data) : 0; sets.set(m.id, p);
    X.setSet(m.id, p, m.n, m.kind, m.r0, m.r1, m.soft, m.shadow, m.x, m.y, m.z, m.rad, m.on ? 1 : 0);
    if (m.shadow || throws.has(m.id)) X.shadows(); if (m.shadow) throws.add(m.id); else throws.delete(m.id);
  },
  on(m) { X.setOn(m.id, m.on ? 1 : 0); if (m.shadow || throws.has(m.id)) X.shadows(); },   // (those that go take their shadows along)
  tex(m) { const k = `${m.w}x${m.h}`, o = texs.get(m.id); const p = o && o.k === k ? put(m.px, o.p) : own(m.px); texs.set(m.id, { k, p }); X.addTex(m.id, m.w, m.h, p, 1); },
  mat(m) { X.setMat(m.id, ...m.color, m.tex, m.flags, m.alpha, m.cut, ...m.emis, ...m.scroll, m.far); },
  geo(m) {
    const o = geos.get(m.id); if (o) o.forEach(give);
    const l = [put(m.pos), put(m.nrm), m.uv ? put(m.uv) : 0, m.col ? put(m.col) : 0, put(m.idx)]; geos.set(m.id, l);
    X.setGeo(m.id, ...l, m.pos.length / 3, m.idx.length, ...m.sphere); sizes.set(m.id, [m.pos.length / 3, m.idx.length]);
  },
  pose(m) { const l = geos.get(m.id), n = sizes.get(m.id); if (!l || n[0] * 3 !== m.pos.length) return; put(m.pos, l[0]); put(m.nrm, l[1]); X.setGeo(m.id, ...l, ...n, ...m.sphere); },
  patches(m) { patchMem.splice(0).forEach(give); m.list.forEach((p, i) => { const h = put(p.h); patchMem.push(h); X.patch(i, p.x0, p.z0, p.x1, p.z1, p.step, p.nx, p.nz, h); }); X.patches(m.list.length); },
  season(m) { X.season(m.s, m.snow); },
  lakes(m) { m.list.forEach((l, i) => X.lake(i, ...l)); },
  clouds(m) { X.clouds(m.cover, m.oro, m.time, m.sx, m.sz, m.on ? 1 : 0); },
  grade(m) { X.grade(...m.wb, m.warm, m.night); },
  async photo() { const b = await canvas.convertToBlob({ type: 'image/png' }); postMessage({ photo: b }); },
};

// ---- the lens (src/blood/lens.blood): fetched when something is first looked at through one
const L = { x: null, asked: false, at: null, focus: 0.1 };
function lens(w, h, strength, keep) {
  if (!L.x) { if (!L.asked) { L.asked = true; blood().then((b) => { L.x = b.x; }, () => {}); } return null; }
  const x = L.x, k = `${w}x${h}`, F = w * h * 4;
  if (L.at?.k !== k) {
    if (L.at) for (const [p, n] of L.at.held) x.blood_free(p, n);
    const N = x.park_lens_room(w, h), held = [F, F, N * 4, N * 4].map((n) => [x.blood_alloc(n, 16) >>> 0, n]); L.at = { k, held, N };
  }
  const { held: [[px], [z], [a], [b]], N } = L.at, M = x.memory.buffer;
  new Uint8Array(M, px, F).set(new Uint8Array(mem.buffer, X.pixels(), F)); new Uint8Array(M, z, F).set(new Uint8Array(mem.buffer, X.nearness(), F));
  L.focus = x.park_lens(px, F, z, w * h, a, N, b, N, w, h, L.focus, keep, strength);
  return new Uint8Array(M, px, F);
}

function draw(m) {
  const t0 = performance.now();
  X.pause();
  for (const q of m.queue) { DO[q.do](q); spend(q); }
  const w = m.w, h = m.h;
  new Float32Array(mem.buffer, X.param(), 256).set(m.params);
  new Uint32Array(mem.buffer, X.objects(), m.objs.byteLength / 4).set(new Uint32Array(m.objs.buffer, m.objs.byteOffset, m.objs.byteLength / 4));
  { const n = m.puffs ? m.puffs.length / 8 : 0, p = X.puffs(n); if (n) new Float32Array(mem.buffer, p, n * 8).set(m.puffs); }
  const ok = X.frame(m.no);
  X.resume();
  const seen = ok && m.params[170] > 0 && lens(w, h, m.params[170], m.params[171]);
  const t1 = performance.now();
  if (ok) {
    if (w !== W || h !== H) { W = canvas.width = w; H = canvas.height = h; img = ctx.createImageData(w, h); }   // (touching the canvas waits for the page, which is busy while the game loads)
    img.data.set(seen || new Uint8Array(mem.buffer, X.pixels(), w * h * 4)); ctx.putImageData(img, 0, 0); }
  const t2 = performance.now();
  // the ground, shadows and far view still to do get their share even when frames follow one another
  const need = ok ? Math.max(3, (t1 - t0) * 0.25) : 40; let left = X.pending();
  while (left && performance.now() - t1 < need) if (!X.background(0, 0)) break;
  if (left) left = X.pending();
  postMessage({ done: true, drawn: !!ok, ms: t1 - t0, blit: t2 - t1, pending: left, used: X.used(), objs: m.objs, params: m.params }, [m.objs.buffer, m.params.buffer]);
}
// the slow work goes on between frames, in slices short enough to answer the next one in time
const chan = new MessageChannel(); let ticking = false;
const idle = () => { if (!ticking) { ticking = true; chan.port2.postMessage(0); } };
chan.port1.onmessage = () => {
  ticking = false;
  if (frames.length && started) { draw(frames.shift()); idle(); return; }
  if (!started) return;
  const t = performance.now(); let more = true;
  while (more && performance.now() - t < bgMs) more = X.background(0, 0);
  if (more) idle();
};
onmessage = (e) => {
  const m = e.data;
  if (m.do === 'init') { DO.init(m).catch((err) => postMessage({ error: String(err.stack || err) })); return; }
  if (m.do === 'land') { gotLand(m); return; }
  if (m.do === 'frame') { m.queue = queue; queue = []; frames.push(m); idle(); return; }
  if (m.do === 'photo') { DO.photo(); return; }
  if (m.do === 'pace') { bgMs = m.ms; return; }
  queue.push(m);
};
