// The no-GPU renderer's own thread: owns the canvas and the WebAssembly module, shares the work of a
// frame with helper threads when the page may use shared memory, and uses idle time for the slow parts.
let X, mem, ctx, canvas, threads = 1, W = 0, H = 0, img, id = 0, lost = false;
const free = new Map(), size = new Map();
/** Memory in power-of-two pieces, handed out again once given back. */
function take(bytes) {
  let c = 64; while (c < bytes) c *= 2;
  const p = free.get(c)?.pop() ?? X.take(c);
  size.set(p, c); return p;
}
function give(p) { if (!p) return; const c = size.get(p); size.delete(p); if (!free.has(c)) free.set(c, []); free.get(c).push(p); }
const put = (a, p = take(a.byteLength)) => { new Uint8Array(mem.buffer, p, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); return p; };
const own = (a) => { const p = X.take(a.byteLength + 64); return put(a, p); };

const texs = new Map(), sets = new Map(), sizes = new Map(), geos = new Map(), patchMem = [];
let queue = [], frames = [], started = false, bgMs = 6;

const root = Uint8Array.from({ length: 256 }, (_, i) => { const c = i / 255; return Math.round(Math.sqrt(c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 255); });
async function pixels(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const b = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(b, 0, 0); b.close(); return g.getImageData(0, 0, c.width, c.height);
}
const GAIN = { near_grass: 1.13, mid_grass: 1.13, tuft: 1.13, near_heath: 1.06, mid_heath: 1.06 };
/** Cut every plant's views from the sheets: colour times coverage, as the engine wants it. */
async function kinds(K, A) {
  const names = Object.keys(K), sheets = [...new Set(names.map((n) => K[n].sheet))];
  for (const s of sheets) {
    const [C, N] = await Promise.all([pixels(`${A}/${s}_c.webp`), pixels(`${A}/${s}_n.webp`)]), c = C.data, n = N.data;
    for (const k of names) {
      const q = K[k]; if (q.sheet !== s) continue; const w = q.cw * q.az, h = q.ch * 3, a = new Uint8Array(w * h * 4), b = new Uint8Array(w * h * 4), soft = /grass|heath|shrub|fern|bush|tuft|flower|herb|sorrel|sprig|leafy/.test(k), gain = GAIN[k] || 1;
      for (let y = 0; y < h; y++) { let i = ((q.y + y) * C.width + q.x) * 4, o = y * w * 4; for (let x = 0; x < w; x++, i += 4, o += 4) { let t = c[i + 3]; if (soft && t) { // no plant ends in a straight line: its foot thins out into the ground
        const up = (q.ch - 1 - y % q.ch) / q.ch, f = (up + 0.02 - 0.1 * Math.abs(Math.sin(x * 0.71 + Math.sin(x * 0.23) * 3))) / (y < q.ch ? 0.16 : 0.2); if (f < 1) t = f <= 0 ? 0 : t * f; } const G = t * gain; a[o] = Math.min(t, c[i] * G / 255 + 0.5); a[o + 1] = Math.min(t, c[i + 1] * G / 255 + 0.5); a[o + 2] = Math.min(t, c[i + 2] * G / 255 + 0.5); a[o + 3] = t; b[o] = n[i]; b[o + 1] = n[i + 1]; b[o + 2] = n[i + 2]; b[o + 3] = 255; } }
      const w2 = w >> 1, h2 = h >> 1, d = new Uint8Array(w2 * h2 * 4);   // which way things face is kept at half the size: nobody can tell
      for (let y = 0, o = 0; y < h2; y++) for (let x = 0; x < w2; x++) for (let i = (y * w + x) * 8, r = w * 4, e = i + 4; i < e; i++) d[o++] = (b[i] + b[i + 4] + b[i + r] + b[i + r + 4] + 2) >> 2;
      X.addKind(names.indexOf(k), q.R, q.H, q.cw, q.ch, q.az, 3, own(a), own(d));
    }
  }
}

const DO = {
  async init(m) {
    const shared = m.threads > 1;
    let mod;
    if (shared) {
      mem = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      mod = await WebAssembly.compileStreaming(fetch(m.url + 'rainier-threads.wasm'));
      X = (await WebAssembly.instantiate(mod, { env: { memory: mem } })).exports;
    } else {
      X = (await WebAssembly.instantiateStreaming(fetch(m.url + 'rainier.wasm'), {})).instance.exports;
      mem = X.memory;
    }
    threads = m.threads; canvas = m.canvas; ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    const w = m.world, seg = own(w.segs), at = {};
    for (const k of ['heights', 'relief', 'cover', 'flags']) at[k] = own(w[k]);
    const A = m.assets, lat = new Float32Array(65536); { let q = 12345; for (let i = 0; i < 65536; i++) { q = (Math.imul(q, 1664525) + 1013904223) >>> 0; let x = q; x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b) >>> 0; x ^= x >>> 13; lat[i] = (x >>> 8) / 16777216; } }
    const [sat, shape, detail, weather, gc, gn] = await Promise.all(['satellite', 'shape', 'detail', 'weather', 'ground_c', 'ground_n'].map((n) => pixels(`${A}/${n}.webp`)));
    const S = sat.data, sat5 = new Uint16Array(S.length / 4); for (let i = 0, j = 0; i < S.length; i += 4, j++) sat5[j] = (root[S[i]] * 31 + 127) / 255 << 11 | (root[S[i + 1]] * 63 + 127) / 255 << 5 | (root[S[i + 2]] * 31 + 127) / 255;
    const one = (p, k) => { const d = p.data, o = new Uint8Array(d.length / 4 * k); for (let i = 0, j = 0; i < d.length; i += 4) for (let c = 0; c < k; c++) o[j++] = d[i + c]; return o; };
    X.init(threads, m.maxPix, m.pano, own(lat), at.heights, at.relief, at.cover, at.flags, own(sat5), own(w.mosaic), seg, w.segs.length / 6, own(one(shape, 1)), own(one(detail, 1)), own(one(weather, 2)));
    { const G = gn.data, N = new Uint8Array(G.length); for (let i = 0; i < G.length; i += 4) { N[i] = G[i]; N[i + 1] = G[i + 1]; N[i + 2] = 255; N[i + 3] = G[i + 2]; } const a = put(one(gc, 3)), b = put(N); X.layers(a, b); give(a); give(b); }
    await kinds(m.kinds, A);
    if (shared) for (let i = 1; i < threads; i++) {
      const h = new Worker(new URL('./helper-worker.js', import.meta.url), { type: 'module' });
      h.postMessage({ mod, mem, id: i, stack: X.take(1 << 18) + (1 << 18) });
    }
    started = true; postMessage({ ready: true, memory: shared ? mem : null, at });
  },
  set(m) {
    const o = sets.get(m.id); if (o) give(o);
    const p = m.n ? put(m.data) : 0; sets.set(m.id, p);
    X.setSet(m.id, p, m.n, m.kind, m.r0, m.r1, m.soft, m.shadow, m.x, m.y, m.z, m.rad, m.on ? 1 : 0);
    if (m.shadow) X.shadows();
  },
  on(m) { X.setOn(m.id, m.on ? 1 : 0); if (m.shadow) X.shadows(); },
  tex(m) { const k = `${m.w}x${m.h}`, o = texs.get(m.id); const p = o && o.k === k ? put(m.px, o.p) : own(m.px); texs.set(m.id, { k, p }); X.addTex(m.id, m.w, m.h, p, 1); },
  mat(m) { X.setMat(m.id, ...m.color, m.tex, m.flags, m.alpha, m.cut, ...m.emis, ...m.scroll); },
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

const T = {};
function draw(m) {
  const t0 = performance.now();
  X.pause();
  for (const q of m.queue) DO[q.do](q);
  const w = m.w, h = m.h;
  if (w !== W || h !== H) { W = canvas.width = w; H = canvas.height = h; img = ctx.createImageData(w, h); }
  new Float32Array(mem.buffer, X.param(), 256).set(m.params);
  new Uint32Array(mem.buffer, X.objects(), m.objs.byteLength / 4).set(new Uint32Array(m.objs.buffer, m.objs.byteOffset, m.objs.byteLength / 4));
  { const n = m.puffs ? m.puffs.length / 8 : 0, p = X.puffs(n); if (n) new Float32Array(mem.buffer, p, n * 8).set(m.puffs); }
  const ok = X.frame(m.no);
  X.resume();
  const t1 = performance.now();
  if (ok) { img.data.set(new Uint8Array(mem.buffer, X.pixels(), w * h * 4)); ctx.putImageData(img, 0, 0); }
  const t2 = performance.now();
  // the ground, shadows and far view still to do get their share even when frames follow one another
  const need = ok ? Math.max(3, (t1 - t0) * 0.25) : 40; let left = X.pending();
  while (left && performance.now() - t1 < need) { const a = performance.now(), k = X.background(0, 0); if (!k) break; const q = (T[k - 1] ||= [0, 0]); q[0]++; q[1] += performance.now() - a; }
  if (left) left = X.pending();
  postMessage({ done: true, drawn: !!ok, ms: t1 - t0, blit: t2 - t1, pending: left, tt: Object.entries(T).map(([k, q]) => `${k}:${q[0]}x${(q[1] / q[0]).toFixed(1)}`).join(' '), stats: [0, 1, 2, 3, 4, 5, 10, 11, 17, 18, 19, 20, 21, 22, 23, 24, 25].map((i) => X.stats(i)), objs: m.objs, params: m.params }, [m.objs.buffer, m.params.buffer]);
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
  if (m.do === 'frame') { m.queue = queue; queue = []; frames.push(m); idle(); return; }
  if (m.do === 'photo') { DO.photo(); return; }
  if (m.do === 'pace') { bgMs = m.ms; return; }
  queue.push(m);
};
