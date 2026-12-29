// What both renderers (gfx.js on WebGL 2, gpu.js on WebGPU) work out in the same way: where the eye and the sun are, what is in view, which pictures to fetch.
export const M4 = {
  mul(a, b) { const r = new Float32Array(16); for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + i] * b[c * 4 + k]; r[c * 4 + i] = s; } return r; },
  view(e, x, y, z) { return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -(x[0] * e[0] + x[1] * e[1] + x[2] * e[2]), -(y[0] * e[0] + y[1] * e[1] + y[2] * e[2]), -(z[0] * e[0] + z[1] * e[1] + z[2] * e[2]), 1]); },
};
export const NEAR = 0.05, FAR = 3200;
const TINTS = { 5: [.42, .39, .35], 6: [.36, .325, .275], 7: [.5, .46, .40], 8: [.40, .37, .32], 10: [.4, .38, .35], 12: [.3, .34, .32], 13: [.3, .3, .3], 14: [.4, .36, .3], 15: [.34, .24, .155], 20: [.4, .4, .4], 0: [.6, .56, .5], 1: [.6, .56, .5], 2: [.42, .4, .37], 16: [.5, .5, .5],
  25: [.40, .36, .30], 26: [.30, .28, .25], 27: [.42, .39, .34], 28: [.46, .40, .35], 29: [.42, .41, .38], 30: [.45, .42, .38], 31: [.40, .37, .32], 32: [.44, .38, .29], 33: [.36, .32, .27], 35: [.52, .49, .43], 36: [.56, .50, .41] };
export const quality = () => ({ scale: 1, msaa: 4, vol: 1, ao: 1, mb: 1, bloom: 1, grain: .022, sharp: .18, expo: 1, static: false });

/** Layers of the picture stack: scanned props, then things, the runner, the arms, people. */
export async function folkLayers(base) { const fm = await (await fetch(base + 'folk.json')).json(); return { np: 16 + fm.layers, who: 14 + fm.arms, hair: 15 + fm.layers }; }

export async function pictures(base, np, half, progress) {
  const img = async (n) => createImageBitmap(await (await fetch(base + n)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const two = (i) => String(i).padStart(2, '0');
  let done = 0; const tick = (p) => p.then((r) => { progress(++done); return r; });
  const meta = await (await fetch(base + 'tex/meta.json')).json(), sky = await (await fetch(base + 'sky.json')).json();
  // half-size pictures take a quarter of the video memory
  const small = async (m) => { const r = await createImageBitmap(m, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', resizeWidth: m.width >> 1, resizeHeight: m.height >> 1, resizeQuality: 'medium' }); m.close(); return r; };
  const load = (dir, n, k) => Promise.all(Array.from({ length: n }, (_, i) => tick(img(`${dir}/${two(i)}_${k}.webp`).then((m) => half ? small(m) : m))));
  const [ac, an, pc, pn, dec, fol, skyI, env] = await Promise.all([load('tex', meta.length, 'c'), load('tex', meta.length, 'n'), load('ptex', np, 'c'), load('ptex', np, 'n'), img('decals.webp'), img('foliage.webp'), img('sky.webp'), fetch(base + 'env.bin').then((r) => r.arrayBuffer())]);
  const gain = new Float32Array(160), rev = new Float32Array(160); // layers 21 to 24 have no picture
  meta.forEach((m, k) => { const i = k < 21 ? k : k + 4, t = TINTS[i]; for (let c = 0; c < 3; c++) { gain[i * 4 + c] = t ? 1 / m.mean[c] : 1; rev[i * 4 + c] = t ? t[c] / m.mean[c] : 1; } });
  return { ac, an, pc, pn, dec, fol, sky: skyI, env, gain, rev, light: sky, close: () => [...ac, ...an, ...pc, ...pn, dec, fol, skyI].forEach((m) => m.close()) };
}

/** The skins of the cast as vertices of 36 bytes, and their indices. */
export function packCast(F, I, meta) {
  let n = 0; for (const f of meta.figures) for (const l of f.lods) n += l.nv; const ab = new ArrayBuffer(n * 36), f32 = new Float32Array(ab), u32 = new Uint32Array(ab), i8 = new Int8Array(ab), ix = new Uint32Array(meta.ni); let o = 0;
  for (const f of meta.figures) for (const l of f.lods) { for (let k = 0; k < l.ni + l.na; k++) ix[l.i + k] = I[l.i + k] + o; for (let k = 0, q = l.v; k < l.nv; k++, q += 12, o++) { const w = o * 9, c = o * 36 + 12; f32[w] = F[q]; f32[w + 1] = F[q + 1]; f32[w + 2] = F[q + 2]; i8[c] = Math.round(F[q + 3] * 127); i8[c + 1] = Math.round(F[q + 4] * 127); i8[c + 2] = Math.round(F[q + 5] * 127); f32[w + 4] = F[q + 6]; f32[w + 5] = F[q + 7]; u32[w + 6] = F[q + 9]; f32[w + 7] = F[q + 10]; f32[w + 8] = F[q + 11]; } }
  return { verts: ab, index: ix };
}

const dt3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const planes = (m) => [[1, 0], [-1, 0], [1, 1], [-1, 1], [1, 2], [-1, 2]].map(([s, a]) => [0, 1, 2, 3].map((c) => m[c * 4 + 3] + s * m[c * 4 + a]));
/** Calls f(first, count) for every run of the list's chunks that the planes let through; neighbours come as one. */
export function visible(chunks, pl, f) {
  let first = 0, count = 0;
  for (const c of chunks) {
    let vis = true; for (const p of pl) { if (p[0] * (p[0] > 0 ? c.hi[0] : c.lo[0]) + p[1] * (p[1] > 0 ? c.hi[1] : c.lo[1]) + p[2] * (p[2] > 0 ? c.hi[2] : c.lo[2]) + p[3] < 0) { vis = false; break; } }
    if (!vis) continue; if (count && first + count === c.first) { count += c.count; continue; } if (count) f(first, count); first = c.first; count = c.count;
  }
  if (count) f(first, count);
}

/** The darkness that moving things leave on the ground is drawn on a square of it round the eye: SP pixels, SZ metres. */
export const SP = 1024, SZ = 34;
export const spotAt = (cam) => { const l = Math.hypot(cam.z[0], cam.z[2]) || 1, t = SZ / SP; return [Math.round((cam.eye[0] - cam.z[0] / l * SZ * .38 - SZ / 2) / t) * t, Math.round((cam.eye[2] - cam.z[2] / l * SZ * .38 - SZ / 2) / t) * t, 1 / SZ, 0]; };

/** The eye, the sun and its three shadow cascades. `fd` is the block of numbers every shader reads; look() fills its first 152. */
export function createEye(sky, SM, fd) {
  const west = (sky.az ?? 65) * Math.PI / 180, az = Math.atan2(-Math.sin(west), -Math.cos(west)), el = sky.el * Math.PI / 180, sun = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
  const lx = (() => { const l = Math.hypot(sun[0], sun[2]); return [sun[2] / l, 0, -sun[0] / l]; })(), ly = [sun[1] * lx[2] - sun[2] * lx[1], sun[2] * lx[0] - sun[0] * lx[2], sun[0] * lx[1] - sun[1] * lx[0]];
  const splits = [13, 52, 190], casc = splits.map(() => ({ m: null, c: null, age: 0 })); let prevVP = null; const was = { t: 0, e: [0, 0, 0], v: [0, 0, 0] };
  const camVP = (cam, w, h) => { const th = Math.tan(cam.fov / 2), ta = th * w / h; return M4.mul(new Float32Array([1 / ta, 0, 0, 0, 0, 1 / th, 0, 0, 0, 0, -(FAR + NEAR) / (FAR - NEAR), -1, 0, 0, -2 * FAR * NEAR / (FAR - NEAR), 0]), M4.view(cam.eye, cam.x, cam.y, cam.z)); };
  return {
    sun, casc, from(cam, w, h) { prevVP = camVP(cam, w, h); },
    /** Returns the view matrix and which cascades must be drawn again; the outer two are reused until the eye has moved. */
    look(cam, w, h, q, frame, lmMax) {
      const th = Math.tan(cam.fov / 2), ta = th * w / h, e = cam.eye, vp = camVP(cam, w, h); if (!prevVP || cam.cut) prevVP = vp;
      const todo = []; let near = 0;
      casc.forEach((c, i) => { // a sphere around each slice of the view, snapped to texels
        const far = splits[i], k2 = ta * ta + th * th; let mid = Math.min(far, (near + far) / 2 * (1 + k2)); const r = Math.ceil((i ? Math.max(Math.hypot(far - mid, far * Math.sqrt(k2)), 1) : Math.hypot(far - mid, far * Math.sqrt(k2))) * (i ? 1.14 : 1.02));
        const ctr = [0, 1, 2].map((a) => e[a] - cam.z[a] * mid); near = far; const slack = i ? r * .11 : 0;
        if (c.m && c.r === r && Math.hypot(ctr[0] - c.c[0], ctr[1] - c.c[1], ctr[2] - c.c[2]) < slack && !cam.cut) return;
        const tx = 2 * r / SM, a = Math.round(dt3(ctr, lx) / tx) * tx, b = Math.round(dt3(ctr, ly) / tx) * tx, d = dt3(ctr, sun), Z = 320;
        c.r = r; c.c = ctr; c.tx = tx; c.m = new Float32Array([lx[0] / r, ly[0] / r, -sun[0] / Z, 0, lx[1] / r, ly[1] / r, -sun[1] / Z, 0, lx[2] / r, ly[2] / r, -sun[2] / Z, 0, -a / r, -b / r, d / Z, 1]); todo.push(i);
      });
      fd.set(vp, 0); fd.set(prevVP, 16); casc.forEach((c, i) => fd.set(c.m, 32 + i * 16)); let o = 80; const v4 = (...a) => { fd.set(a, o); o += 4; };
      v4(...e, cam.time); v4(...sun, q.expo); v4(...sky.E_sun, .00052 * (1 + 2.6 * (cam.rain || 0))); v4(...cam.x.map((v) => v * ta), 1 / w); v4(...cam.y.map((v) => v * th), 1 / h); v4(...cam.z, NEAR);
      v4(...splits, casc[0].tx); v4(...casc.map((c) => c.tx), 2 * th / h); v4(lmMax, q.static ? 0 : frame, cam.amb ?? .8, q.debug || 0); { const dt = cam.time - was.t; if (dt > 0 && dt < .2 && !cam.cut) { const k = 1 - Math.exp(-dt / .12); for (let a = 0; a < 3; a++) was.v[a] += ((e[a] - was.e[a]) / dt - was.v[a]) * k; } else if (dt) was.v = [0, 0, 0]; was.t = cam.time; was.e = [...e]; } // how fast the eye moves, for the slant of the rain
      const more = [cam.rain || 0, ...was.v, cam.open ?? 1, 1, 1, cam.flash || 0, 0]; sky.sh.forEach((c, i) => v4(...c, more[i]));
      prevVP = vp; return { vp, todo };
    },
  };
}
