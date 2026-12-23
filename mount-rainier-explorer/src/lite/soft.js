import * as THREE from 'three';
import { mosaicTexture } from '../world/mosaic.js';
import { SUN_E } from '../world/physatmo.js';
import { lite, sprite, names, size, plain } from './stand.js';

/*
 * Stands where the WebGL renderer stands when there is no GPU to speak of. The game runs as it always
 * does; each frame this reads the same scene and hands it to the software renderer in its worker
 * (render-worker.js, engine/): pools of plants as lists of places, everything else as triangles, and
 * the light of the hour as a page of numbers. Only what has changed is sent.
 */
const STEPS = [[480, 270], [560, 315], [640, 360], [768, 432], [896, 504], [1024, 576], [1152, 648], [1280, 720]];
const NP = 256, OBJ = 17, MAXO = 6000;
const _m = new THREE.Matrix4(), _c = new THREE.Color(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const NONE = {}, BLACK = { r: 0, g: 0, b: 0 }, SPAN = { r0: 0, r1: 0, span: null };
const forest = (o) => { const T = o.userData.trees; return { data: T.data.slice(0, T.n * 10), n: T.n, x: 0, y: 0, z: 0, rad: 1e9 }; };
const lin2root = Uint8Array.from({ length: 256 }, (_, i) => { const c = i / 255; return Math.round(Math.sqrt(c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 255); });

/** The hiker's garments from tools/lite/hiker.mjs, one per call in the order the character asks for them. */
export function hikerShapes() {
  const b = lite.hiker; let o = 4;
  return () => {
    const [n, ni] = new Uint32Array(b, o, 2), g = new THREE.BufferGeometry(), q = new Int16Array(b, (o += 8), n * 3), P = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) P[i] = q[i] / 10000;
    o += (n * 6 + 3) & ~3; const m = new Int8Array(b, o, n * 3), N = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) N[i] = m[i] / 127;
    o += (n * 3 + 3) & ~3; g.setIndex(new THREE.BufferAttribute(new Uint16Array(b, o, ni), 1)); o += (ni * 2 + 3) & ~3;
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); return g;
  };
}

/** Rock stand-ins under the names the gorges ask for. */
export function rockProps() {
  const fam = (f) => names(`rock${f}_`).map((n) => ({ asset: n, part: n, size: size(n), lods: [0, 1, 2].map(() => sprite(n)) }));
  const a = fam(2), b = fam(3);
  const slab = lite.slab.lods.map((q) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(q.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(q.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(q.u, 2)); g.setIndex(q.i); g.userData.trimmed = g;
    const m = [0, 1, 2].map((k) => q.n.reduce((s, v, i) => s + (i % 3 === k ? v : 0), 0)), l = Math.hypot(...m), n = q.p.length / 3, up = Float32Array.from({ length: n }, (_, i) => (q.p[i * 3] * m[0] + q.p[i * 3 + 1] * m[1] + q.p[i * 3 + 2] * m[2]) / l), s = Float32Array.from(up).sort(), a = s[n * 0.04 | 0], b = s[n * 0.62 | 0], C = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const t = Math.max(0, Math.min(1, (up[i] - a) / (b - a))); C.fill(0.25 + 0.75 * t * t * (3 - 2 * t), i * 3, i * 3 + 3); } g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); return g; });   // dark where one tucks in behind the next
  const slabMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, vertexColors: true }); slabMat.userData.lite = { map: 'slab', still: true, tint: [1.55, 1.55, 1.55] };
  return { lite: true, byAsset: { namaqualand_cliff_02: [{ asset: 'slab', part: 'slab', size: lite.slab.size, lods: slab }], rock_moss_set_02: fam(0), rock_moss_set_01: fam(1), boulder_01: a.slice(0, 1), namaqualand_boulder_03: a.slice(1), rock_face_01: b.slice(0, 2), rock_face_02: b.slice(2) }, material: (a) => (a === 'slab' ? slabMat : plain) };
}

export class SoftRenderer {
  constructor(canvas, { url, assets, memory = navigator.deviceMemory || 4 }) {
    this.domElement = canvas;
    this.soft = true; globalThis.__soft = this;
    this.isWebGLRenderer = false;
    this.shadowMap = {};
    this.info = { reset() {}, render: { calls: 0, triangles: 0 } };
    this.capabilities = { getMaxAnisotropy: () => 1 };
    this.step = 2;                       // of STEPS: the governor's
    this.no = 0; this.flying = 0; this.ready = false; this.size = [0, 0];
    this.sets = new Map(); this.freeSets = []; this.nset = 0;
    this.geos = new Map(); this.freeGeos = []; this.ngeo = 0;
    this.mats = new Map(); this.texs = new Map();
    this.buf = []; this.ms = 0; this.drawn = 0;
    this.url = url; this.assets = assets;
    const cores = navigator.hardwareConcurrency || 2;
    this.threads = globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined' ? Math.max(1, Math.min(8, cores >= 4 ? cores - 1 : cores)) : 1;
    this.worker = new Worker(new URL('./render-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this._reply(e.data);
    this.worker.onerror = (e) => { console.error('renderer', e.message); this._fail?.(new Error(e.message || 'renderer')); };
    this.up = new Promise((r, j) => { this._ready = r; this._fail = j; }); this.up.catch(() => {});
    const off = canvas.transferControlToOffscreen(), res = 2048, small = this.small = memory <= 2 || new URLSearchParams(location.search).get('lite') === 'small', low = small || this.threads < 3;
    // it unpacks its pictures and gets its helpers going while the page reads the map
    this.room = new Promise((r) => { this._room = r; });
    this.kindId = new Map(Object.keys(lite.kinds).map((k, i) => [k, i]));
    this.worker.postMessage({ do: 'init', canvas: off, url, assets, threads: this.threads, small, maxPix: small ? 960 * 540 : 1280 * 720, pano: low ? 2048 : 4096, kinds: lite.kinds, cores, sizes: { heights: res * res * 2, detail: 4096 * 4096, cover: res * res * 4, flags: res * res, mosaic: 512 * 512 * 4 } }, [off]);
  }
  /** Give the renderer the shape of the land; resolves when it can draw. */
  async init(hf, paths) {
    const segs = [], T = { trail: 0, road: 2, stream: 3 };
    const put = (ax, az, bx, bz, l) => segs.push(ax, az, bx, bz, l.w, l.paved ? 1 : l.type === 'stream' && l.kind ? 4 : l.type === 'road' && !(l.kind > 1.5) ? 5 : T[l.type]);
    for (const l of paths.lines) for (let i = 0; i + 3 < l.pts.length; i += 2) {
      const [ax, az, bx, bz] = l.pts.subarray(i, i + 4), n = Math.ceil(Math.hypot(bx - ax, bz - az) / 1.5), on = l.type === 'trail' && hf.bridges ? Array.from({ length: n }, (_, k) => hf.bridges.deckAt(ax + (bx - ax) * (k + 0.5) / n, az + (bz - az) * (k + 0.5) / n, 1) != null) : [];
      if (!on.includes(true)) { put(ax, az, bx, bz, l); continue; }
      for (let k = 0, a = 0; k <= n; k++) if (k === n || on[k]) { if (k > a) put(ax + (bx - ax) * a / n, az + (bz - az) * a / n, ax + (bx - ax) * k / n, az + (bz - az) * k / n, l); a = k + 1; }   // no path on the river bed under its bridge
    }
    const W = { heights: hf.heights, detail: hf.detail, cover: hf.cover, flags: hf.flags, mosaic: new Uint8Array(mosaicTexture().image.data), segs: new Float32Array(segs) }, m = await this.room;
    const at = m.at, B = m.memory?.buffer;
    if (B) {   // one copy of the park between us
      for (const k in at) { if (W[k].byteLength > m.sizes[k]) throw new Error(`${k}: ${W[k].byteLength}`); new Uint8Array(B, at[k], W[k].byteLength).set(new Uint8Array(W[k].buffer, W[k].byteOffset, W[k].byteLength)); }
      const { heights, detail, cover, flags } = at; hf.share(B, { heights, detail, cover, flags });
    }
    this.post({ do: 'land', world: B ? { segs: W.segs } : W });
  }
  post(m, t) { this.worker.postMessage(m, t || []); }
  _reply(m) {
    if (m.room) { this._room(m); return; }
    if (m.ready) { this.ready = true; this._ready(m); return; }
    if (m.error) { console.error('renderer:', m.error); this._fail?.(new Error(m.error)); return; }
    if (m.photo) { this.photo?.(m.photo); return; }
    if (m.done) {
      this.flying--; this.got = (this.got || 0) + 1; this.buf.push([m.objs, m.params]); this.ms = m.ms; this.blit = m.blit; this.pending = m.pending; this.used = m.used;
      if (m.drawn) { this.drawn++; if (this.away && this.got > this.away.from) { this.away.done(); this.away = null; } this.last = performance.now(); this._pace(m.ms + m.blit); this.first?.(); }
    }
  }
  /** Keep the picture as large as the machine can keep up with. */
  _pace(ms) {
    if (this.fixed) return;
    this.avg = this.avg === undefined ? ms : this.avg + (ms - this.avg) * 0.08;
    if (++this.since < 40) return;
    const goal = this.goal || 24;
    if (this.avg > goal * 1.25 && this.step > (this.floor || 0)) { this.step--; this.since = 0; this.avg = undefined; }
    else if (this.step < STEPS.length - 1 && this.avg * (STEPS[this.step + 1][0] / STEPS[this.step][0]) ** 1.5 < goal * 0.8) { this.step++; this.since = 0; this.avg = undefined; }
  }
  since = 0;
  setPixelRatio() {}
  setSize(w, h) { this.view = [w, h]; Object.assign(this.domElement.style, { width: '100%', height: '100%' }); }
  getDrawingBufferSize(v) { return v.set(this.view[0], this.view[1]); }
  getSize(v) { return v.set(this.view[0], this.view[1]); }
  getRenderTarget() { return null; } setRenderTarget() {} clear() {} render() {}
  getContext() { return null; }
  /** How many pixels to draw: the step's area in the window's shape. */
  _dims() {
    const [w, h] = this.view, s = this.fixed || STEPS[this.step], a = Math.min(s[0] * s[1], w * h), W = Math.max(64, Math.round(Math.sqrt(a * w / h) / 8) * 8), H = Math.max(36, Math.round(W * h / w / 2) * 2);
    const most = this.small ? 960 * 540 : 1280 * 720; if (W * H > most) { const k = Math.sqrt(most / (W * H)); return [Math.floor(W * k / 8) * 8, Math.floor(H * k / 2) * 2]; }
    return [W, H];
  }

  // ---- what the scene holds
  _tex(t) {
    let e = this.texs.get(t); const img = t.image;
    if (!img || (img.complete === false) || !(img.width || img.naturalWidth)) return -1;
    if (e && e.v === t.version) return e.id;
    let w = img.width, h = img.height; const k = Math.min(1, (t.userData.max || 512) / Math.max(w, h)); w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true });
    if (img.data) { const s = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height); g.putImageData(s, 0, 0); } else g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, px = new Uint8Array(d.buffer), srgb = t.colorSpace === THREE.SRGBColorSpace, flip = t.flipY && !img.data;
    if (srgb) for (let i = 0; i < px.length; i++) if ((i & 3) !== 3) px[i] = lin2root[px[i]];
    let out = px; if (flip) { out = new Uint8Array(px.length); for (let y = 0; y < h; y++) out.set(px.subarray(y * w * 4, (y + 1) * w * 4), (h - 1 - y) * w * 4); }
    if (!e) { e = { id: this.texs.size }; this.texs.set(t, e); }
    e.v = t.version; this.post({ do: 'tex', id: e.id, w, h, px: out }, [out.buffer]);
    return e.id;
  }
  _mat(m, held) {
    let e = this.mats.get(m); const L = m.userData.lite || NONE, map = L.map ? this.maps?.[L.map] : m.map, tex = map ? this._tex(map) : -1;
    if (m.blending === THREE.AdditiveBlending || (m.isShaderMaterial && !m.userData.lite) || L.skip) return -1;
    if (map && tex < 0) return -1;
    const c = L.tint ? _c.setRGB(L.tint[0], L.tint[1], L.tint[2]) : m.color || _c.set(1, 1, 1), k = m.metalness > 0.5 ? 0.5 : 1, E = m.emissive ? m.emissiveIntensity : 0, op = m.transparent ? m.opacity : 1;
    const M = m.emissive || BLACK;   // (asked for every mesh in every frame: nothing here may leave anything behind)
    if (e && e.r === c.r && e.g === c.g && e.b === c.b && e.tex === tex && e.op === op && e.E === E && e.er === M.r && e.eg === M.g && e.eb === M.b) return e.id;
    if (!e) { e = { id: this.mats.size, r: 0.5, g: 0.5, b: 0.5, tex: 0, op: 0.5, E: 0.5, er: 0.5, eg: 0.5, eb: 0.5, flags: 0 }; this.mats.set(m, e); }
    e.r = c.r; e.g = c.g; e.b = c.b; e.tex = tex; e.op = op; e.E = E; e.er = M.r; e.eg = M.g; e.eb = M.b;
    const flags = (m.side === THREE.DoubleSide ? 1 : 0) | (m.isMeshBasicMaterial ? 2 : 0) | (m.alphaTest > 0 ? 4 : 0) | (m.transparent || L.blend ? 8 : 0) | (L.water ? 16 | 1 : 0) | (L.foam ? 64 : 0) | (held ? 32 : 0) | (L.still ? 128 : 0);
    e.flags = L.water ? flags & ~8 : flags;
    this.post({ do: 'mat', id: e.id, color: [c.r * k, c.g * k, c.b * k], tex, flags: e.flags, alpha: op, cut: L.cut || m.alphaTest || 0, emis: E ? [m.emissive.r * E, m.emissive.g * E, m.emissive.b * E] : [0, 0, 0], scroll: L.scroll || [0, 0], far: L.far || 0 });
    return e.id;
  }
  /** A geometry as pieces small enough to cull, per material group. */
  _geo(g, mats) {
    const T = g.attributes, vp = T.position ? T.position.version | 0 : -1, vi_ = g.index ? g.index.version : -1, vc = T.color ? T.color.version | 0 : -1; let e = this.geos.get(g);
    if (e && e.vp === vp && e.vi === vi_ && e.vc === vc) return e.parts;
    if (e && g.userData.pose) { e.vp = vp; e.vi = vi_; e.vc = vc; for (const p of e.parts) this._pose(p, g.attributes.position.array, g.attributes.normal.array); return e.parts; }
    if (e) this._freeGeo(e); else { g.addEventListener('dispose', () => { const q = this.geos.get(g); if (q) { this._freeGeo(q); this.geos.delete(g); } }); }
    e = { vp, vi: vi_, vc, parts: [] }; this.geos.set(g, e);
    const P = g.attributes.position; if (!P || !P.count) return e.parts;
    if (!(P.isInterleavedBufferAttribute ? P.data : P).array.length) { console.error('a shape is wanted again after the page let go of it', g.name, g.type, P.count); return e.parts; }
    if (!g.attributes.normal) g.computeVertexNormals();
    const N = g.attributes.normal, ix = g.index ? g.index.array : null, all = ix ? ix.length : P.count;
    const groups = Array.isArray(mats) ? g.groups.filter((q) => q.count) : [{ start: 0, count: Math.min(all, g.drawRange.count === Infinity ? all : g.drawRange.count), materialIndex: 0 }];
    for (const q of groups) {
      const mat = Array.isArray(mats) ? mats[q.materialIndex] : mats, L = mat?.userData?.lite || {}, n = Math.min(q.count, all - q.start) / 3 | 0;
      const tri = new Uint32Array(n); for (let i = 0; i < n; i++) tri[i] = i;
      const vi = (t, k) => (ix ? ix[q.start + t * 3 + k] : q.start + t * 3 + k), X = P.array, st = P.isInterleavedBufferAttribute ? P.data.stride : 3, of = P.isInterleavedBufferAttribute ? P.offset : 0, XA = P.isInterleavedBufferAttribute ? P.data.array : X;
      const pick = L.split ? L.mats.map((_, s) => tri.filter((t) => L.split(g, vi(t, 0)) === s)) : [tri];
      pick.forEach((list, s) => this._pieces(list, vi, XA, st, of, (l) => this._piece(g, l, vi, P, N, mat, L, q.materialIndex, e.parts, s)));
    }
    if (!g.userData.pose && !g.userData.keep) if (vp <= 0 && vi_ <= 0 && vc <= 0) this.spare.push([g, e, this.no]);
    return e.parts;
  }
  /** The renderer has its own copy of a shape: the page's goes, once it has stood unchanged for a while. */
  spare = [];
  _drop() {
    const l = this.spare; let n = 0; while (n < l.length && this.no - l[n][2] > 240) n++;
    if (n) for (const [g, e] of l.splice(0, n)) {
      if (this.geos.get(g) !== e || e.vp > 0 || e.vi > 0 || e.vc > 0) continue;
      const L = [...Object.values(g.attributes), g.index].filter(Boolean); let size = 0; for (const a of L) size += (a.isInterleavedBufferAttribute ? a.data : a).array.byteLength;
      if (size < 4e4) continue;   // the small ones are what many things are made of, here and later
      if (!g.boundingSphere) g.computeBoundingSphere(); if (!g.boundingBox) g.computeBoundingBox();
      for (const a of L) { const o = a.isInterleavedBufferAttribute ? a.data : a, T = o.array; if (T?.length) this.gone(o); }
    }
  }
  gone(o) { const T = o.array.constructor; o.array = new T(0); }
  _pieces(list, vi, X, st, of, put) {
    if (!list.length) return; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const t of list) { const v = vi(t, 0) * st + of; for (let k = 0; k < 3; k++) { const x = X[v + k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; } }
    const ext = hi.map((h, k) => h - lo[k]), a = ext.indexOf(Math.max(...ext));
    if (list.length < 900 && (ext[a] < 80 || list.length < 60) || list.length < 8 || ext[a] === 0) { put(list); return; }
    const mid = (lo[a] + hi[a]) / 2, A = list.filter((t) => X[vi(t, 0) * st + of + a] < mid), B = list.filter((t) => X[vi(t, 0) * st + of + a] >= mid);
    if (!A.length || !B.length) { if (list.length < 9000) put(list); else for (let i = 0; i < list.length; i += 9000) put(list.slice(i, i + 9000)); return; }
    this._pieces(A, vi, X, st, of, put); this._pieces(B, vi, X, st, of, put);
  }
  _piece(g, list, vi, P, N, mat, L, mi, parts, split) {
    const map = new Map(), idx = new Uint32Array(list.length * 3); let o = 0;
    for (const t of list) for (let k = 0; k < 3; k++) { const v = vi(t, k); let j = map.get(v); if (j === undefined) map.set(v, (j = map.size)); idx[o++] = j; }
    const n = map.size, pos = new Float32Array(n * 3), nrm = new Int8Array(n * 4), U = L.uv ? null : g.attributes.uv, C = mat?.vertexColors || L.color ? g.attributes.color : null, uv = U || L.uv ? new Float32Array(n * 2) : null, col = C || L.color ? new Uint8Array(n * 4) : null;
    let i = 0, x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9; const tmp = [0, 0, 0];
    const tf = mat?.map && !L.map ? mat.map : null; if (tf) tf.updateMatrix(); const E = tf?.matrix.elements;
    for (const v of map.keys()) {
      const x = P.getX(v), y = P.getY(v), z = P.getZ(v); pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      if (col) col[i * 4 + 3] = 255; nrm[i * 4] = N.getX(v) * 127; nrm[i * 4 + 1] = N.getY(v) * 127; nrm[i * 4 + 2] = N.getZ(v) * 127;
      if (L.uv) { L.uv(g, v, tmp); uv[i * 2] = tmp[0]; uv[i * 2 + 1] = tmp[1]; } else if (U) { const a = U.getX(v), b = U.getY(v); if (E) { uv[i * 2] = E[0] * a + E[3] * b + E[6]; uv[i * 2 + 1] = E[1] * a + E[4] * b + E[7]; } else { uv[i * 2] = a; uv[i * 2 + 1] = b; } }
      if (L.color) { L.color(g, v, tmp); for (let k = 0; k < 3; k++) col[i * 4 + k] = Math.max(0, Math.min(255, tmp[k] * 255)); } else if (C) { col[i * 4] = Math.min(1, Math.sqrt(C.getX(v))) * 255; col[i * 4 + 1] = Math.min(1, Math.sqrt(C.getY(v))) * 255; col[i * 4 + 2] = Math.min(1, Math.sqrt(C.getZ(v))) * 255; }
      i++;
    }
    const s = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + 1e-3], id = this.freeGeos.pop() ?? this.ngeo++;
    if (id >= 4096) { this.ngeo--; return; }
    this.post({ do: 'geo', id, pos, nrm, uv, col, idx, sphere: s }, [pos.buffer, nrm.buffer, idx.buffer, ...(uv ? [uv.buffer] : []), ...(col ? [col.buffer] : [])]);
    parts.push({ id, mi, split, water: !!L.water, s, verts: g.userData.pose ? [...map.keys()] : null });
  }
  /** The same piece with its points elsewhere. */
  _pose(p, X, Y) {
    const V = p.verts, n = V.length, pos = new Float32Array(n * 3), nrm = new Int8Array(n * 4); let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) { const v = V[i] * 3, x = X[v], y = X[v + 1], z = X[v + 2]; pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; nrm[i * 4] = Y[v] * 127; nrm[i * 4 + 1] = Y[v + 1] * 127; nrm[i * 4 + 2] = Y[v + 2] * 127; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    this.post({ do: 'pose', id: p.id, pos, nrm, sphere: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + 1e-3] }, [pos.buffer, nrm.buffer]);
  }
  _freeGeo(e) { for (const p of e.parts) this.freeGeos.push(p.id); e.parts = []; }

  /** A pool of plants: sent when its places change, switched on and off as the game shows and hides it. */
  _set(o, kind, v0, v1, U, shadow, fill, K, tint) {
    let e = this.sets.get(o);
    if (!e) { e = { id: this.freeSets.pop() ?? this.nset++, v0: -1, v1: -1, r0: 0.5, r1: 0.5, on: false }; if (e.id >= 4096) return; this.sets.set(o, e); }
    e.seen = this.no;
    const S = U && U.span ? U.span.value : null, R0 = U ? U.r0 || 0 : 0, R1 = U ? U.r1 || 1e6 : 1e6; const r0 = Math.max(R0, S ? S.x : 0), r1 = S ? S.y : R1, soft = S ? S.z : 0.85;
    if (e.v0 !== v0 || e.v1 !== v1 || e.r0 !== r0 || e.r1 !== r1) {
      const f = fill.call(this, o, K, tint), b = new Uint32Array(f.data.buffer, f.data.byteOffset, f.data.length); e.v0 = v0; e.v1 = v1; e.r0 = r0; e.r1 = r1;
      let h = f.n; for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193);   // often written again just as it was
      const w = `${h},${f.n},${r0},${r1}`; if (e.was === w) { if (!e.on) { e.on = true; this.post({ do: 'on', id: e.id, on: true, shadow }); } return; }
      e.was = w; e.on = true;
      this.post({ do: 'set', id: e.id, kind: this.kindId.get(kind), data: f.data, n: f.n, r0, r1, soft, shadow: shadow || 0, x: f.x, y: f.y, z: f.z, rad: f.rad, on: true }, [f.data.buffer]);
    } else if (!e.on) { e.on = true; this.post({ do: 'on', id: e.id, on: true, shadow }); }
  }
  _instances(m, K, tint) {
    const n = m.count, a = m.instanceMatrix.array, c = m.instanceColor?.array, D = new Float32Array(n * 10), y0 = K.y0 || 0; let x0 = 1e9, y_ = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) {
      const o = i * 16, d = i * 10, w = Math.hypot(a[o], a[o + 2]) || 1e-6, h = Math.hypot(a[o + 4], a[o + 5], a[o + 6]), x = a[o + 12], y = a[o + 13] + y0 * h, z = a[o + 14], wz = Math.hypot(a[o + 8], a[o + 10]);
      D[d] = x; D[d + 1] = y; D[d + 2] = z; D[d + 3] = a[o] / w; D[d + 4] = -a[o + 2] / w; D[d + 5] = (w + wz) / 2; D[d + 6] = h;
      let r = 1, g = 1, b = 1; if (c) { r = c[i * 3]; g = c[i * 3 + 1]; b = c[i * 3 + 2]; if (tint === 'stone') { const q = r * (1 - 0.45 * b), mo = Math.min(1, g) * 0.45; r = q * (1 - 0.35 * mo); b = q * (1 - 0.75 * mo); g = q; } }
      D[d + 7] = r; D[d + 8] = g; D[d + 9] = b; const R = Math.max(D[d + 5] * K.R, h * K.H);
      if (x - R < x0) x0 = x - R; if (x + R > x1) x1 = x + R; if (y - R < y_) y_ = y - R; if (y + R > y1) y1 = y + R; if (z - R < z0) z0 = z - R; if (z + R > z1) z1 = z + R;
    }
    return { data: D, n, x: (x0 + x1) / 2, y: (y_ + y1) / 2, z: (z0 + z1) / 2, rad: n ? Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 : 0 };
  }
  _matOf(m, p) { return m.userData.lite?.mats ? m.userData.lite.mats[p.split] : m; }
  _emit(part, mat, E, r, g, b) {
    if (this.nobj >= MAXO) return; const o = this.nobj++ * OBJ, F = this.F, I = this.I; I[o] = part.id; I[o + 1] = mat;
    F[o + 2] = E[0]; F[o + 3] = E[1]; F[o + 4] = E[2]; F[o + 5] = E[4]; F[o + 6] = E[5]; F[o + 7] = E[6]; F[o + 8] = E[8]; F[o + 9] = E[9]; F[o + 10] = E[10]; F[o + 11] = E[12]; F[o + 12] = E[13]; F[o + 13] = E[14]; F[o + 14] = r; F[o + 15] = g; F[o + 16] = b;
    if (part.water) this.wet = true;
  }
  _walk(o, held) {
    if (!o.visible) return; const U = o.userData;
    if (U.puffs) U.puffs(this.puff);
    if (U.trees) { const T = U.trees; if (T.n) this._set(o, T.name, T.version, -2, null, 2, forest); }
    else if (o.isMesh && !U.skipLite) {
      const g = o.geometry, G = g.userData;
      if (G.sprite) { if (o.isInstancedMesh && o.count) { if (G.near) this._near(o, G.near); const K = lite.kinds[G.sprite]; SPAN.r0 = G.r0; SPAN.r1 = G.r1; SPAN.span = U.span; this._set(o, G.sprite, o.instanceMatrix.version, o.count, SPAN, G.shadow, this._instances, K, G.tint); } }
      else {
        const M = o.material, one = !Array.isArray(M);
        if (!(one && (M.isShaderMaterial && !M.userData.lite || M.userData.lite?.skip || M.isMeshDepthMaterial || M.colorWrite === false))) {
          if (o.isSkinnedMesh) this._skin(o);
          const parts = this._geo(o.isSkinnedMesh ? o.userData.posed : g, M);
          for (let a = 0; a < parts.length; a++) {
            const p = parts[a], mt = this._mat(this._matOf(one ? M : M[p.mi], p), held); if (mt < 0) continue;
            if (o.isInstancedMesh) { const c = o.instanceColor?.array; for (let i = 0; i < o.count; i++) { _m.fromArray(o.instanceMatrix.array, i * 16).premultiply(o.matrixWorld); this._emit(p, mt, _m.elements, c ? c[i * 3] : 1, c ? c[i * 3 + 1] : 1, c ? c[i * 3 + 2] : 1); } }
            else this._emit(p, mt, held ? held(o.matrixWorld) : o.matrixWorld.elements, 1, 1, 1);
          }
        }
      }
    }
    const l = o.children; for (let i = 0; i < l.length; i++) this._walk(l[i], held);
  }
  /** Plants within arm's reach, leaf by leaf. */
  _near(o, N) {
    const a = o.instanceMatrix.array, c = o.instanceColor?.array, e = this.eye, R = N.r * N.r; let parts = null;
    for (let i = 0; i < o.count; i++) { const k = i * 16, dx = a[k + 12] - e.x, dz = a[k + 14] - e.z; if (dx * dx + dz * dz > R) continue;
      if (!parts) parts = this._geo(N.geo, N.mat).map((p) => { const m = Array.isArray(N.mat) ? N.mat[p.mi] : N.mat; return [p, this._mat(m, null), !m.userData.lite.own]; }); _m.fromArray(a, k); for (const [p, mt, t] of parts) if (mt >= 0) this._emit(p, mt, _m.elements, c && t ? c[i * 3] : 1, c && t ? c[i * 3 + 1] : 1, c && t ? c[i * 3 + 2] : 1); }
  }
  /** The hiker's body, posed here: a few thousand points a frame, and only when seen. */
  _skin(o) {
    const g = o.geometry, P = g.attributes.position, N = g.attributes.normal, B = o.skeleton.bones, W = g.attributes.skinWeight.array, J = g.attributes.skinIndex.array; let q = o.userData.posed;
    if (!q) { q = o.userData.posed = new THREE.BufferGeometry(); q.userData.pose = true; q.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P.count * 3), 3)); q.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(P.count * 3), 3)); if (g.index) q.setIndex(g.index); if (g.attributes.color) q.setAttribute('color', g.attributes.color); }
    const inv = o.matrixWorld.clone().invert(), M = B.map((b, i) => inv.clone().multiply(b.matrixWorld).multiply(o.skeleton.boneInverses[i]).multiply(o.bindMatrix).elements), p = q.attributes.position.array, n = q.attributes.normal.array, X = P.array, Y = N.array;
    for (let i = 0; i < P.count; i++) {
      const x = X[i * 3], y = X[i * 3 + 1], z = X[i * 3 + 2], u = Y[i * 3], v = Y[i * 3 + 1], w = Y[i * 3 + 2]; let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0;
      for (let k = 0; k < 4; k++) { const s = W[i * 4 + k]; if (!s) continue; const m = M[J[i * 4 + k]]; a += s * (m[0] * x + m[4] * y + m[8] * z + m[12]); b += s * (m[1] * x + m[5] * y + m[9] * z + m[13]); c += s * (m[2] * x + m[6] * y + m[10] * z + m[14]); d += s * (m[0] * u + m[4] * v + m[8] * w); e += s * (m[1] * u + m[5] * v + m[9] * w); f += s * (m[2] * u + m[6] * v + m[10] * w); }
      p[i * 3] = a; p[i * 3 + 1] = b; p[i * 3 + 2] = c; n[i * 3] = d; n[i * 3 + 1] = e; n[i * 3 + 2] = f;
    }
    q.attributes.position.version++;
  }

  /** Draw the scene as it stands, unless the last pictures are still being worked on. */
  frame(scene, camera, R, early = false) {
    const { atmo, light, sun, hemi, time, overlay, jump, clouds, fire, torch } = R;
    if (early ? this.flying : this.behind()) return false;
    this.no++; this.nobj = 0; this.wet = false;
    const [objs, params] = this.buf.pop() || [new Uint8Array(MAXO * OBJ * 4), new Float32Array(NP)];
    this.F = new Float32Array(objs.buffer, 0, MAXO * OBJ); this.I = new Int32Array(objs.buffer, 0, MAXO * OBJ);
    this.pf ||= new Float32Array(4096 * 8); this.np = 0;
    this.puff ||= (x, y, z, rad, r, g, b, a) => { if (this.np >= 4096) return; this.pf.set([x, y, z, rad, r, g, b, a], this.np++ * 8); };
    if (!early) scene.updateMatrixWorld();
    const ss = atmo.uniforms.uSeason.value, sl = atmo.uniforms.uSnowline.value; if (ss !== this.season || sl !== this.snow) { this.season = ss; this.snow = sl; this.post({ do: 'season', s: ss, snow: sl }); }
    if (!!R.scope !== !!this.scoped) {   // the binoculars' two round edges lie over the picture
      this.scoped = R.scope;
      if (!this.mask) {
        const c = (x) => `M${x - 41.5} 0a41.5 41.5 0 1 0 83 0a41.5 41.5 0 1 0 -83 0z`;
        this.mask = document.createElement('div');
        this.mask.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden';
        this.mask.innerHTML = `<svg viewBox="-50 -50 100 100" style="width:100%;height:100%;overflow:visible;filter:blur(5px)"><defs><mask id="two-eyes"><rect x="-400" y="-60" width="800" height="120" fill="#fff"/><path d="${c(-20)}${c(20)}" fill="#000"/></mask></defs><rect x="-400" y="-60" width="800" height="120" mask="url(#two-eyes)"/></svg>`;
        this.domElement.after(this.mask);
      }
      this.mask.hidden = !R.scope;
    }
    const u = atmo.uniforms, ex = light.exposure; this.expo = ex; this.eye = camera.position; this.size = this._dims(); this.pxPerRad = this.size[1] / 2 / Math.tan(camera.fov * Math.PI / 360);
    for (const c of scene.children) this._walk(c, null);
    if (!(this.no & 63)) this._drop();
    if (overlay) { // what the hiker holds is seen through a lens of its own
      overlay.scene.updateMatrixWorld(); const k = Math.tan(camera.fov * Math.PI / 360) / Math.tan(overlay.camera.fov * Math.PI / 360);
      const held = (m) => { const e = _m.copy(m).elements; for (const i of [0, 1, 4, 5, 8, 9, 12, 13]) e[i] *= k; return e; };
      this._walk(overlay.scene, held);
    }
    for (const [o, e] of this.sets) if (e.seen !== this.no) {
      if (e.on) { e.on = false; this.post({ do: 'on', id: e.id, on: false }); }
      let p = o; while (p.parent) p = p.parent;
      if (p !== scene) { this.post({ do: 'set', id: e.id, kind: 0, data: new Float32Array(0), n: 0, r0: 0, r1: 0, soft: 1, shadow: 0, x: 0, y: 0, z: 0, rad: 0, on: false }); this.freeSets.push(e.id); this.sets.delete(o); }
    }
    // the hour
    const q = params, s = this.size, E = camera.matrixWorld.elements, put = (i, v, k = 1) => { q[i] = v.x * k; q[i + 1] = v.y * k; q[i + 2] = v.z * k; }, rgb = (i, c, k = 1) => { q[i] = c.r * k; q[i + 1] = c.g * k; q[i + 2] = c.b * k; };
    put(0, camera.position); for (let i = 0; i < 3; i++) { q[3 + i] = E[i]; q[6 + i] = E[4 + i]; q[9 + i] = -E[8 + i]; }
    q[12] = s[1] / 2 / Math.tan(camera.fov * Math.PI / 360); q[13] = s[0]; q[14] = s[1]; q[15] = time; const n = u.uNight.value;
    put(16, atmo.lightDir); rgb(19, sun.color, sun.intensity); rgb(22, hemi.color); rgb(25, hemi.groundColor); q[28] = ex; put(29, atmo.sunDir); q[32] = n; if (R.stars) { put(160, R.stars.galPole); put(163, R.stars.galCenter); q[166] = u.uStars.value; }
    rgb(33, u.uNightZenith.value); rgb(36, u.uNightHorizon.value); rgb(39, u.uSunDisk.value); q[42] = SUN_E;
    q[43] = 0.05 * n; rgb(44, u.uNightHorizon.value, 0.8);
    if (clouds) { put(47, clouds.radiance); put(50, clouds.ambTop); put(53, clouds.ambBottom); }
    { const g = R.grade, l = this.graded; if (g && (!l || Math.abs(l[0] - g.warm) > 0.04 || Math.abs(l[1] - g.night) > 0.03 || (l[1] !== g.night && (g.night === 0 || g.night === 1)))) { this.graded = [g.warm, g.night]; this.post({ do: 'grade', wb: g.wb.toArray(), warm: g.warm, night: g.night }); } }
    for (let i = 0; i < 10; i++) { const l = u.uLamp.value[i]; q[120 + i * 4] = l.x; q[121 + i * 4] = l.y; q[122 + i * 4] = l.z; q[123 + i * 4] = l.w; }
    q[115] = 0; q[116] = u.uMist.value; if (R.cirrus) put(117, R.cirrus); if (R.rays > 0.01) { rgb(112, sun.color, R.rays); q[115] = 140; } q[57] = jump ? 1 : 0; q[58] = this.wet ? 1 : 0;
    for (let i = 0; i < 8; i++) { const r = u.uRip.value[i]; q[60 + i * 4] = r.x; q[61 + i * 4] = r.y; q[62 + i * 4] = r.z; q[63 + i * 4] = r.w; }
    const A = u.uWoodAir.value; q[92] = A.x; q[93] = A.y; q[94] = A.z; q[95] = A.w;
    q.fill(0, 96, 112); if (fire?.intensity > 0) { rgb(96, fire.color, fire.intensity); fire.getWorldPosition(_v); put(99, _v); } if (torch?.intensity > 0) { rgb(102, torch.color, torch.intensity); torch.getWorldPosition(_v); put(105, _v); torch.target.getWorldPosition(_w).sub(_v).normalize(); put(108, _w); }
    { // the lens (see post.js for the sums): in the camera, and for the eye when the hiker stands still to look at something
      const e = this.eye, was = this.stood ||= { x: 0, y: 0, z: 0, t: time }, dt = Math.min(0.2, Math.max(0.001, time - was.t)), going = Math.hypot(e.x - was.x, e.y - was.y, e.z - was.z) / dt; Object.assign(was, { x: e.x, y: e.y, z: e.z, t: time });
      const N = R.lens >= 4 && going > 0.25 ? 0 : R.lens, f = 0.012 / Math.tan(camera.fov * Math.PI / 360); if (N) this.lensN = N;
      this.lensed = jump ? (N ? 1 : 0) : Math.max(0, Math.min(1, (this.lensed || 0) + (N ? dt : -dt) * 5));
      q[170] = this.lensed ? f * f / this.lensN / 0.024 * s[1] / 4 * this.lensed : 0; q[171] = jump ? 0 : Math.exp(-dt * 7);
    }
    this.info.render.calls = this.nobj; this.posted = (this.posted || 0) + 1; this.flying++;
    const pf = this.np ? this.pf.slice(0, this.np * 8) : null;
    this.post({ do: 'frame', no: this.nobj, objs, params, w: s[0], h: s[1], puffs: pf }, [objs.buffer, params.buffer, ...(pf ? [pf.buffer] : [])]);
    return true;
  }
  /** Call step until the first picture is on the screen. */
  /** Settles once there is a picture of wherever the next frame looks from. */
  arrived() { return new Promise((done) => { this.away?.done(); this.away = { from: this.posted || 0, done }; }); }

  async shown(step) { while (!this.drawn) { if (!this.behind()) step(); await new Promise((r) => setTimeout(r, 15)); } }
  behind() { return this.flying >= 2 || !this.ready; }
  /** The menu's choice: how large a picture to try for, and how smooth it has to be. */
  setQuality(q) { [this.goal, this.floor] = { low: [15, 0], medium: [24, 1], high: [40, 3] }[q] || [24, 1]; this.step = Math.max(this.step, this.floor); this.since = 0; this.avg = undefined; }
  takePhoto(cb) { this.photo = cb; this.post({ do: 'photo' }); }
}

/** Is there really no GPU? Then the browser's own stand-in for one, where it still has one, is far slower than ours. */
export function needed(params, gl) {
  if (params.has('lite')) return params.get('lite') !== '0';
  if (params.has('cine') || params.has('trailer') || params.has('bench')) return false;
  if (!gl) return !(params.has('webgpu') && navigator.gpu);
  const x = gl.getExtension('WEBGL_debug_renderer_info'), name = String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

/** The parts of the usual pipeline that have nothing to do here, as far as main.js still speaks to them. */
export function stubs(soft) {
  const no = () => {}, idle = { update: no, touch: no, mark: no };
  let sent = [];
  const terrain = {
    N: 8, group: new THREE.Group(), treeFar: { value: 0 }, shared: { uTrail: { value: null } }, update: no, patchMaterial: () => plain,
    setPatches(l) {
      const g = l.map((p) => p.grid).filter(Boolean); if (g.length === sent.length && g.every((p, i) => p === sent[i])) return; sent = g;
      soft.post({ do: 'patches', list: g.map((p) => ({ x0: p.x0, z0: p.z0, x1: p.x1, z1: p.z1, step: p.sx, nx: p.nx, nz: p.nz, h: p.h })) });
    },
  };
  return {
    idle, terrain, timer: { frame: 0, mark: no, poll: no },
    post: { shaftMat: { defines: {} }, rt: { width: 0, height: 0 }, attach: no, addDynamic: no, mark: no, render: no, setSize(w, h) { this.rt = { width: w, height: h }; } },
    clouds: (coverage) => ({
      setSize: no, setEffort: no, update: no,
      setWeather(k) { const h = (n) => { const v = Math.sin(k * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v); }; soft.post({ do: 'clouds', cover: coverage * (0.84 + h(3) * 0.26), oro: 0.08 + h(2) * 0.16, time: 900 + h(1) * 16000, sx: soft.summit?.x || 0, sz: soft.summit?.z || 0, on: true }); },
    }),
  };
}
