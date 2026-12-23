import * as THREE from 'three';
/*
 * Textures in the graphics card's own formats. Pictures travel as WebP; workers unpack them and pack them again as
 * BC1 to BC7 (squeeze.cpp), which the card reads as they are: four to eight times less memory than plain pixels, and
 * less to fetch for every pixel drawn. Cards without these formats (phones) get plain pixels, half as wide and high.
 */
const BC1 = 1, BC3 = 3, BC4 = 4, BC5 = 5, BC7 = 7;
const FORMAT = { [BC1]: THREE.RGB_S3TC_DXT1_Format, [BC3]: THREE.RGBA_S3TC_DXT5_Format, [BC4]: THREE.RED_RGTC1_Format, [BC5]: THREE.RED_GREEN_RGTC2_Format, [BC7]: THREE.RGBA_BPTC_Format };
/** What a picture is for: opaque colour; colour with an outline; normals with roughness in alpha; one or two plain values. */
const USE = { color: BC1, cutout: BC3, normal: BC7, one: BC4, two: BC5 };
const S = { on: false, shrink: 1, have: new Map(), pool: [], id: 0, wait: new Map(), pending: new Set() };

/** gl: any WebGL2 context, to ask what the card can do. */
export function setupTextures(gl, { small = false, plain = false } = {}) {
  S.on = !plain && !!gl && ['WEBGL_compressed_texture_s3tc', 'WEBGL_compressed_texture_s3tc_srgb', 'EXT_texture_compression_rgtc', 'EXT_texture_compression_bptc'].every((n) => gl.getExtension(n));
  S.shrink = small || !S.on ? 2 : 1;
}
function send(m, move = []) {
  if (!S.pool.length) for (let i = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1)); i > 0; i--) {
    const w = new Worker(new URL('./squeeze-worker.js', import.meta.url), { type: 'module' }); w.jobs = 0; S.pool.push(w);
    w.postMessage({ wasm: new URL('./squeeze.wasm', import.meta.url).href });
    w.onmessage = ({ data: d }) => { w.jobs--; const [ok, no] = S.wait.get(d.id); S.wait.delete(d.id); if (d.error) no(new Error(d.error)); else ok(d); };
    w.onerror = (e) => { for (const [, no] of S.wait.values()) no(new Error(e.message || 'textures')); S.wait.clear(); };
  }
  const w = S.pool.reduce((a, b) => (b.jobs < a.jobs ? b : a)); w.jobs++;
  return new Promise((ok, no) => { S.wait.set(++S.id, [ok, no]); w.postMessage({ ...m, id: S.id }, move); });
}
const track = (p, what) => { const q = p.catch((e) => { console.warn(what, e.message); }).finally(() => S.pending.delete(q)); S.pending.add(q); return p; };
/** Everything asked for so far is there. */
export async function textured() { while (S.pending.size) await Promise.all(S.pending); }
/** The workers can go (they come back if needed). */
export function endTextures() { if (!S.pending.size) for (const w of S.pool.splice(0)) w.postMessage({ end: true }); }

const levels = (d, w, h, f) => {
  const out = [], n = f === BC1 || f === BC4 ? 8 : 16;
  for (let o = 0; ; w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) { const b = (w + 3 >> 2) * (h + 3 >> 2) * n; out.push({ data: d.subarray(o, o + b), width: w, height: h }); o += b; if (w === 1 && h === 1) return out; }
};
const drop = (t) => { t.onUpdate = () => { for (const m of t.mipmaps) m.data = null; t.onUpdate = null; }; };   // once on the card, the page's copy can go
const dress = (t, { srgb, wrap = true, sharp = 4 }) => { if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = sharp; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };

/** A texture from a picture, empty until it has come; `t.userData.ready` resolves with it. flip: rows run up, as three's loader has them. */
export function picture(url, o = {}) {
  const key = url + JSON.stringify(o); let t = S.have.get(key);   // (bark, moss and masonry serve in several places)
  if (!t) S.have.set(key, t = bring(url, o));
  return t;
}
function bring(url, o) {
  const { use = 'color', srgb = use === 'color' || use === 'cutout', flip = true, max = 0 } = o, full = new URL(url, location.href).href;
  if (!S.on) {
    const t = dress(new THREE.Texture(), { ...o, srgb }); t.flipY = flip;
    t.userData.ready = track(new THREE.ImageLoader().loadAsync(full).then(async (im) => {
      const k = Math.min(1 / S.shrink, (max || 1e5) / Math.max(im.width, im.height)); t.image = k < 1 ? await createImageBitmap(im, { resizeWidth: im.width * k, resizeHeight: im.height * k, resizeQuality: 'high', premultiplyAlpha: 'none', imageOrientation: flip ? 'flipY' : 'none' }) : im;
      if (k < 1) t.flipY = false; t.needsUpdate = true; return t;
    }), url);
    return t;
  }
  const f = USE[use], t = dress(new THREE.CompressedTexture([], 4, 4, FORMAT[f], THREE.UnsignedByteType), { ...o, srgb });
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.userData.ready = track(send({ url: full, max, shrink: S.shrink, alpha: use === 'cutout' || use === 'normal', flip, format: f, srgb }).then((d) => { fill(t, d, f); return t; }), url);
  return t;
}
function fill(t, d, f) { t.image.width = d.w; t.image.height = d.h; t.mipmaps = levels(d.out, d.w, d.h, f); drop(t); t.needsUpdate = true; }

/** Pictures of one size as the layers of one texture. */
export function pictures(urls, size, o = {}) {
  const { use = 'color', srgb = use === 'color' || use === 'cutout' } = o; if (!S.on) size = Math.min(size, 512);
  const t = S.on ? new THREE.CompressedArrayTexture([], size, size, urls.length, FORMAT[USE[use]], THREE.UnsignedByteType) : new THREE.DataArrayTexture(null, size, size, urls.length);
  dress(t, { ...o, srgb }); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  const get = (u, f) => send({ url: new URL(u, location.href).href, max: size, alpha: use !== 'color', flip: false, format: f, srgb });
  t.userData.ready = track(S.on ? Promise.all(urls.map((u) => get(u, USE[use]))).then((l) => {
    const L = l.map((d) => levels(d.out, size, size, USE[use]));
    t.mipmaps = L[0].map((m, k) => { const n = m.data.length, a = new Uint8Array(n * L.length); L.forEach((q, i) => a.set(q[k].data, i * n)); return { data: a, width: m.width, height: m.height }; });
    drop(t); t.needsUpdate = true; return t;
  }) : Promise.all(urls.map((u) => plain(u, size))).then((l) => {
    const a = new Uint8Array(size * size * 4 * l.length); l.forEach((p, i) => a.set(p, i * size * size * 4)); t.image.data = a; t.format = THREE.RGBAFormat; t.generateMipmaps = true; t.needsUpdate = true; return t;
  }), urls[0]);
  return t;
}
async function plain(url, size) {
  const b = await createImageBitmap(await (await fetch(url)).blob(), { resizeWidth: size, resizeHeight: size, resizeQuality: 'high', premultiplyAlpha: 'none' }), c = document.createElement('canvas'); c.width = c.height = size;
  const gl = (plain.gl ||= document.createElement('canvas').getContext('webgl2')), px = new Uint8Array(size * size * 4), t = gl.createTexture(), f = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, b); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.deleteFramebuffer(f); gl.deleteTexture(t); b.close(); return px;
}

/**
 * What was drawn into a render target, as a texture of its own; the target, several times as large with its samples and
 * depth, goes at once. (rt: `ch` 4, 8 bits.)
 */
export function kept(renderer, rt, o = {}) {
  const { width: w, height: h } = rt; let px;
  if (renderer.isWebGLRenderer) { px = new Uint8Array(w * h * 4); renderer.readRenderTargetPixels(rt, 0, 0, w, h, px); rt.dispose(); }
  else px = renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h).then((a) => { rt.dispose(); return new Uint8Array(a.buffer, a.byteOffset, w * h * 4); });
  return pixels(px, w, h, o);
}
/** Trees and the like are drawn at half the size where they cannot be packed. */
export const drawScale = () => (S.on ? 1 : 0.5);

/** A texture from pixels at hand (layers: a list, one array each). `ch` channels; back: also what the card will read (one channel). */
export function pixels(list, w, h, o = {}) {
  const { use = 'one', ch = 4, srgb = false, back = null } = o, many = Array.isArray(list), n = many ? list.length : 1, one = many ? list : [list], f = USE[use];
  let t;
  if (S.on) {
    t = many ? new THREE.CompressedArrayTexture([], w, h, n, FORMAT[f], THREE.UnsignedByteType) : new THREE.CompressedTexture([], w, h, FORMAT[f], THREE.UnsignedByteType);
    t.userData.ready = track(Promise.all(one.map(async (px) => send({ px: await px, w, h, ch, format: f, srgb, back: !!back }))).then((l) => {
      const L = l.map((d) => levels(d.out, w, h, f)); back?.(l[0].seen);
      t.mipmaps = n === 1 && !many ? L[0] : L[0].map((m, k) => { const b = m.data.length, a = new Uint8Array(b * n); L.forEach((q, i) => a.set(q[k].data, i * b)); return { data: a, width: m.width, height: m.height }; });
      drop(t); t.needsUpdate = true; return t;
    }), use);
  } else {
    const data = many ? Promise.all(one).then((l) => { const d = new Uint8Array(w * h * ch * n); l.forEach((p, i) => d.set(p, i * w * h * ch)); return d; }) : list;
    const form = { 1: THREE.RedFormat, 2: THREE.RGFormat, 4: THREE.RGBAFormat }[ch]; t = many ? new THREE.DataArrayTexture(null, w, h, n) : new THREE.DataTexture(data.then ? null : data, w, h); t.format = form; t.generateMipmaps = true; t.unpackAlignment = 1; if (data.then) t.userData.ready = track(data.then((d) => { t.image.data = d; t.needsUpdate = true; return t; }), use); else { t.needsUpdate = true; t.userData.ready = Promise.resolve(t); }
  }
  dress(t, { wrap: false, ...o, srgb }); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  return t;
}
