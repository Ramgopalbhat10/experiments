// Bake the lightmap by running the game's own Blood module in worker threads. usage: node bake.mjs SPP [PY]
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads'; import fs from 'node:fs'; import os from 'node:os'; import { fileURLToPath } from 'node:url'; import { execFileSync } from 'node:child_process';
import { load, buildCity } from '../web/blood.js';
const root = fileURLToPath(new URL('..', import.meta.url)), A = root + 'assets/', TOP = 5, spp = +(process.argv[2] || 64);
if (isMainThread) {
  const n = Math.min(4, os.availableParallelism()); const t = Date.now(); let out = null, meta; const tmp = os.tmpdir() + '/kaapi_lm.raw';
  await Promise.all(Array.from({ length: n }, (_, i) => new Promise((ok, no) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { i, n, spp }, argv: [spp] }); w.on('message', (m) => { if (m.log) return console.log(m.log); meta = m.meta; if (m.sites) fs.writeFileSync(tmp + '.sites', m.sites); if (!out) out = m.px; else for (let k = 0; k < out.length; k++) out[k] += m.px[k]; ok(); }); w.on('error', no); })));
  fs.writeFileSync(tmp, out); out = null; execFileSync('python3', [root + 'tools/denoise.py', tmp, tmp + '.sites', meta.w, meta.h, TOP], { stdio: 'inherit' }); fs.unlinkSync(tmp + '.sites');
  execFileSync('python3', ['-c', `import sys,numpy as np;from PIL import Image
a=np.fromfile(sys.argv[1],np.uint8).reshape(int(sys.argv[3]),int(sys.argv[2]),4)
v=int(sys.argv[5]);o=sys.argv[4]
Image.fromarray(a[:v,:,:3]).save(o+'lm.webp',quality=95,method=4);Image.fromarray(a[:v,:,3]).save(o+'lmv.webp',quality=82,method=4)
# object vertices own one texel each, so a lossy codec would smear neighbours into one another
Image.fromarray(a[v:,:,:3]).save(o+'lmp.webp',lossless=True,method=3);Image.fromarray(a[v:,:,3]).save(o+'lmpv.webp',lossless=True,method=3)`, tmp, meta.w, meta.h, A, meta.vt0]); fs.unlinkSync(tmp);
  fs.writeFileSync(A + 'lm.json', JSON.stringify({ ...meta, max: TOP, spp })); console.log('baked', meta, ((Date.now() - t) / 1000).toFixed(0) + ' s');
} else {
  const { i, n } = workerData; const b = await load(fs.readFileSync(root + 'web/kaapi.wasm')); const ab = (f) => { const x = fs.readFileSync(A + f); return x.buffer.slice(x.byteOffset, x.byteOffset + x.length); };
  const c = buildCity(b, JSON.parse(fs.readFileSync(A + 'props.json')), ab('props.bin'), JSON.parse(fs.readFileSync(A + 'folk.json')), ab('folk.bin')); const sky = JSON.parse(fs.readFileSync(A + 'sky.json')), tex = JSON.parse(fs.readFileSync(A + 'tex/meta.json'));
  const h16 = new Uint16Array(ab('env.bin')), half = (h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; return e ? s * 2 ** (e - 15) * (1 + m / 1024) : s * 2 ** -14 * m / 1024; };
  const W = 256, H = 128, sp = b.alloc(W * H * 12), s = new Float32Array(W * H * 3); for (let k = 0; k < W * H; k++) for (let q = 0; q < 3; q++) s[k * 3 + q] = half(h16[k * 4 + q]); b.f32(sp, s.length).set(s);
  // mean albedo a paint tint is multiplied by: neutral layers are normalised in the shader, scans keep their own colour
  const raw = new Set([3, 4, 9, 11, 17, 18, 19, 34]), ptex = JSON.parse(fs.readFileSync(A + 'ptex/means.json')), NM = (40 + ptex.length) * 3, mp = b.alloc(NM * 4), m = new Float32Array(NM).fill(1); tex.forEach((t, j) => { const k = j < 21 ? j : j + 4; if (raw.has(k)) m.set(t.mean, k * 3); }); m.fill(.02, 66, 69); m.fill(.35, 72, 75); ptex.forEach((t, k) => m.set(t, (40 + k) * 3)); b.f32(mp, NM).set(m);
  const west = (sky.az ?? 65) * Math.PI / 180, az = Math.atan2(-Math.sin(west), -Math.cos(west)), el = sky.el * Math.PI / 180, up = b.alloc(24); b.f32(up, 6).set([Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az), ...sky.E_sun]);
  let t = Date.now(); const nodes = b.guard(() => b.x.kaapi_bake_init(c.h, sp, s.length, W, mp, NM, up, 6)); if (!i) parentPort.postMessage({ log: `bvh ${nodes} nodes ${Date.now() - t} ms, ${c.charts} charts, atlas ${c.lw}x${c.lh}` });
  const nb = c.lw * c.lh * 4, op = b.alloc(nb * 4); b.f32(op, nb).fill(0); t = Date.now(); const S = 64; // slices, for progress
  for (let q = 0; q < S; q++) { b.guard(() => b.x.kaapi_bake(c.h, 0, i + q * n, n * S, spp, op, nb)); if (!i && q % 8 === 0) parentPort.postMessage({ log: `charts ${q + 1}/${S} ${((Date.now() - t) / 1000).toFixed(0)} s` }); }
  t = Date.now(); for (let q = 0; q < S; q++) b.guard(() => b.x.kaapi_bake(c.h, 1, i + q * n, n * S, spp, op, nb)); if (!i) parentPort.postMessage({ log: `points ${((Date.now() - t) / 1000).toFixed(0)} s` });
  const px = b.f32(op, nb).slice(); let sites; if (!i) { const ns = c.lw * c.lh * 6, q = b.alloc(ns * 4); b.f32(q, ns).fill(0); b.guard(() => b.x.kaapi_bake(c.h, 2, 0, 0, 0, q, ns)); sites = b.f32(q, ns).slice(); }
  parentPort.postMessage({ sites, px, meta: { w: c.lw, h: c.lh, nv: c.nv, vt0: c.vt0 } });
}
