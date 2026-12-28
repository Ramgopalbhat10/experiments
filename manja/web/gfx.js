import * as S from './shaders.js';
const M4 = {
  mul(a, b) { const r = new Float32Array(16); for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + i] * b[c * 4 + k]; r[c * 4 + i] = s; } return r; },
  view(e, x, y, z) { return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -(x[0] * e[0] + x[1] * e[1] + x[2] * e[2]), -(y[0] * e[0] + y[1] * e[1] + y[2] * e[2]), -(z[0] * e[0] + z[1] * e[1] + z[2] * e[2]), 1]); },
};
const NEAR = 0.05, FAR = 3200, SM = 2048;
const TINTS = { 5: [.42, .39, .35], 6: [.36, .325, .275], 7: [.5, .46, .40], 8: [.40, .37, .32], 10: [.4, .38, .35], 12: [.3, .34, .32], 13: [.3, .3, .3], 14: [.4, .36, .3], 15: [.34, .24, .155], 20: [.4, .4, .4], 0: [.6, .56, .5], 1: [.6, .56, .5], 2: [.42, .4, .37], 16: [.5, .5, .5],
  25: [.40, .36, .30], 26: [.30, .28, .25], 27: [.42, .39, .34], 28: [.46, .40, .35], 29: [.42, .41, .38], 30: [.45, .42, .38], 31: [.40, .37, .32], 32: [.44, .38, .29], 33: [.36, .32, .27], 35: [.52, .49, .43], 36: [.56, .50, .41] };

export async function createGfx(canvas, base, progress = () => {}, half = false) {
  const fm = await (await fetch(base + 'folk.json')).json(), np = 16 + fm.layers, who = 14 + fm.arms, hair = 15 + fm.layers; // picture layers: scanned props, then things, the runner, the arms, people
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!globalThis.__shots });
  if (!gl) throw new Error('This game needs WebGL 2.');
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This game needs float render targets.');
  gl.getExtension('OES_texture_float_linear');
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic'), md = gl.getExtension('WEBGL_multi_draw');
  const g = { gl, q: { scale: 1, msaa: 4, vol: 1, ao: 1, mb: 1, bloom: 1, grain: .022, sharp: .18, expo: 1, static: false } };

  // ---- programs
  const ubo = gl.createBuffer(); const fd = new Float32Array(16 * 5 + 4 * 18);
  gl.bindBuffer(gl.UNIFORM_BUFFER, ubo); gl.bufferData(gl.UNIFORM_BUFFER, fd.byteLength, gl.DYNAMIC_DRAW); gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);
  const prog = (vs, fs, samplers = {}) => {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) { const l = gl.getShaderInfoLog(h); const n = +(l.match(/0:(\d+)/) || [])[1]; throw new Error(l + '\n' + s.split('\n').slice(Math.max(0, n - 2), n + 1).join('\n')); } gl.attachShader(p, h); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const b = gl.getUniformBlockIndex(p, 'Frame'); if (b !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, b, 0);
    gl.useProgram(p); for (const [k, u] of Object.entries(samplers)) { const l = gl.getUniformLocation(p, k); if (l) gl.uniform1i(l, u); }
    p.u = (n) => (p[n] ??= gl.getUniformLocation(p, n)); return p;
  };
  const U = { uAlb: 0, uNrm: 1, uPAlb: 2, uPNrm: 3, uDecal: 4, uFol: 5, uLM: 6, uLV: 7, uNoise: 8, uShadow: 9, uEnv: 10, uSky: 11, uDepth: 12, uPrevC: 13, uSpots: 16 };
  const F = { uDepth: 12, uC: 13, uAo: 14, uVol: 15, uA: 13, uBloom: 14, uExp: 15, uPrev: 14, uShadow: 9, uEnv: 10, uSky: 11 };
  const P = {
    spot: prog(S.SPOT_VS, S.SPOT_FS), main: prog(S.MAIN_VS, S.MAIN_FS(0), U), alpha: prog(S.MAIN_VS, S.MAIN_FS(1), U), decal: prog(S.MAIN_VS, S.MAIN_FS(2), U), glass: prog(S.MAIN_VS, S.MAIN_FS(3), U),
    depth: prog(S.DEPTH_VS, S.DEPTH_FS, U), deptha: prog(S.DEPTH_VS, S.DEPTHA_FS, U), sky: prog(S.FULL_VS, S.SKY_FS, F),
    ao: prog(S.FULL_VS, S.AO_FS, F), aob: prog(S.FULL_VS, S.AOBLUR_FS, F), vol: prog(S.FULL_VS, S.VOL_FS, F), comb: prog(S.FULL_VS, S.COMBINE_FS, F), mb: prog(S.FULL_VS, S.MB_FS, F),
    down: prog(S.FULL_VS, S.DOWN_FS, F), up: prog(S.FULL_VS, S.UP_FS, F), expo: prog(S.FULL_VS, S.EXPO_FS, F), final: prog(S.FULL_VS, S.FINAL_FS, F),
  };

  // ---- textures
  const bind = (u, t, tex) => { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(t, tex); };
  const T2 = gl.TEXTURE_2D, TA = gl.TEXTURE_2D_ARRAY;
  const filt = (t, mag, min, wrap) => { gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, mag); gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, min); gl.texParameteri(t, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(t, gl.TEXTURE_WRAP_T, wrap); };
  const img = async (n) => createImageBitmap(await (await fetch(base + n)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const two = (i) => String(i).padStart(2, '0');
  let done = 0; const tick = (p) => p.then((r) => { progress(++done); return r; });
  const meta = await (await fetch(base + 'tex/meta.json')).json(), sky = await (await fetch(base + 'sky.json')).json();
  g.sky = sky;
  const px = half ? 2 : 1;   // half-size pictures take a quarter of the video memory
  const small = async (m) => { const r = await createImageBitmap(m, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', resizeWidth: m.width >> 1, resizeHeight: m.height >> 1, resizeQuality: 'medium' }); m.close(); return r; };
  const load = (dir, n, k) => Promise.all(Array.from({ length: n }, (_, i) => tick(img(`${dir}/${two(i)}_${k}.webp`).then((m) => half ? small(m) : m))));
  const [ac, an, pc, pn, dec, fol, skyI, envB] = await Promise.all([load('tex', meta.length, 'c'), load('tex', meta.length, 'n'), load('ptex', np, 'c'), load('ptex', np, 'n'), img('decals.webp'), img('foliage.webp'), img('sky.webp'), fetch(base + 'env.bin').then((r) => r.arrayBuffer())]);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  const arr = (unit, ims, size, fmt) => { const t = gl.createTexture(); bind(unit, TA, t); gl.texStorage3D(TA, Math.log2(size) + 1, fmt, size, size, ims.length); ims.forEach((m, i) => gl.texSubImage3D(TA, 0, 0, 0, i, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, m)); gl.generateMipmap(TA); filt(TA, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT); if (aniso) gl.texParameterf(TA, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); return t; };
  arr(0, ac, 1024 / px, gl.SRGB8_ALPHA8); arr(1, an, 1024 / px, gl.RGBA8); arr(2, pc, 1024 / px, gl.SRGB8_ALPHA8); arr(3, pn, 512 / px, gl.RGBA8);
  const flat = (unit, m, fmt, wrap = gl.CLAMP_TO_EDGE, mip = true) => { const t = gl.createTexture(); bind(unit, T2, t); const l = mip ? Math.floor(Math.log2(Math.max(m.width, m.height))) + 1 : 1; gl.texStorage2D(T2, l, fmt, m.width, m.height); gl.texSubImage2D(T2, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, m); if (mip) gl.generateMipmap(T2); filt(T2, gl.LINEAR, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR, wrap); if (aniso && mip) gl.texParameterf(T2, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); return t; };
  flat(4, dec, gl.SRGB8_ALPHA8); flat(5, fol, gl.SRGB8_ALPHA8);
  flat(11, skyI, gl.RGBA8); gl.texParameteri(T2, gl.TEXTURE_WRAP_S, gl.REPEAT);
  { const t = gl.createTexture(); bind(10, T2, t); gl.texStorage2D(T2, 5, gl.RGBA16F, 256, 128); let o = 0; const h = new Uint16Array(envB); for (let l = 0; l < 5; l++) { const w = 256 >> l, q = 128 >> l; gl.texSubImage2D(T2, l, 0, 0, w, q, gl.RGBA, gl.HALF_FLOAT, h.subarray(o, o + w * q * 4)); o += w * q * 4; } filt(T2, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR, gl.CLAMP_TO_EDGE); gl.texParameteri(T2, gl.TEXTURE_WRAP_S, gl.REPEAT); }
  [...ac, ...an, ...pc, ...pn, dec, fol, skyI].forEach((m) => m.close());
  g.setNoise = (px, n) => { const t = gl.createTexture(); bind(8, T2, t); gl.texStorage2D(T2, Math.log2(n) + 1, gl.RGBA8, n, n); gl.texSubImage2D(T2, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.generateMipmap(T2); filt(T2, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT); };
  const px1 = (unit, fmt, d) => { const t = gl.createTexture(); bind(unit, T2, t); gl.texImage2D(T2, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(d)); filt(T2, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); return t; };
  px1(6, 0, [150, 158, 170, 255]); px1(7, 0, [255, 255, 255, 255]); g.lmMax = 6;
  /** Baked light: charts (lossy) on top, one-texel vertices (lossless) in the rows below them. */
  g.setLightmap = (a, v, ap, vp, max) => { for (const [u, top, low] of [[6, a, ap], [7, v, vp]]) { const t = gl.createTexture(); bind(u, T2, t); gl.texStorage2D(T2, 1, gl.RGBA8, top.width, top.height + low.height); gl.texSubImage2D(T2, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, top); gl.texSubImage2D(T2, 0, 0, top.height, gl.RGBA, gl.UNSIGNED_BYTE, low); filt(T2, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); } g.lmMax = max; for (const p of [P.main, P.alpha, P.decal, P.glass]) { gl.useProgram(p); gl.uniform1i(p.u('uWho'), who); gl.useProgram(p); gl.uniform1f(p.u('uPt'), a.height / (a.height + ap.height)); } };
  const gain = new Float32Array(160), rev = new Float32Array(160); // layers 21 to 24 have no picture
  meta.forEach((m, k) => { const i = k < 21 ? k : k + 4, t = TINTS[i]; for (let c = 0; c < 3; c++) { gain[i * 4 + c] = t ? 1 / m.mean[c] : 1; rev[i * 4 + c] = t ? t[c] / m.mean[c] : 1; } });
  for (const p of [P.main, P.alpha, P.decal, P.glass]) { gl.useProgram(p); gl.uniform1i(p.u('uWho'), who); gl.useProgram(p); gl.uniform4fv(p.u('uGain'), gain); gl.uniform4fv(p.u('uRev'), rev); }

  // ---- geometry
  const attrs = () => { const a = (i, n, t, norm, o) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, t, norm, 36, o); }; a(0, 3, gl.FLOAT, false, 0); a(1, 4, gl.BYTE, true, 12); a(2, 2, gl.FLOAT, false, 16); a(3, 2, gl.UNSIGNED_SHORT, true, 24); a(4, 4, gl.UNSIGNED_BYTE, true, 28); gl.enableVertexAttribArray(5); gl.vertexAttribIPointer(5, 1, gl.UNSIGNED_INT, 36, 32); };
  g.setWorld = (c) => {
    const vb = gl.createBuffer(); g.lists = [];
    c.index.forEach((ix, l) => { const va = gl.createVertexArray(); gl.bindVertexArray(va); gl.bindBuffer(gl.ARRAY_BUFFER, vb); if (!l) gl.bufferData(gl.ARRAY_BUFFER, c.verts, gl.STATIC_DRAW); attrs(); const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW); gl.bindVertexArray(null); g.lists.push({ va, chunks: c.chunks.filter((k) => k.list === l), n: ix.length, first: new Int32Array(4096), count: new Int32Array(4096) }); });
  };
  const dyn = { va: gl.createVertexArray(), vb: gl.createBuffer(), ib: gl.createBuffer(), no: 0, na: 0, cap: 0 };
  gl.bindVertexArray(dyn.va); gl.bindBuffer(gl.ARRAY_BUFFER, dyn.vb); attrs(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, dyn.ib); gl.bindVertexArray(null);
  /** Moving things, rewritten by Blood every frame: opaque indices first, then alpha-tested ones. */
  g.setDynamic = (verts, idx, no) => { gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, dyn.vb); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, dyn.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STREAM_DRAW); dyn.no = no; dyn.na = idx.length - no; };

  // the cast: skins that never change, one row of numbers a figure that always does
  const cast = { va: gl.createVertexArray(), rows: gl.createTexture(), list: new Uint32Array(0) }; bind(17, T2, cast.rows); gl.texStorage2D(T2, 1, gl.RGBA32F, 1024, 64); filt(T2, gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE); gl.vertexAttribI4ui(5, 0, 0, 0, 0); gl.vertexAttribI4ui(6, 0, 0, 0, 0);
  for (const p of [P.main, P.alpha, P.decal, P.glass, P.depth, P.deptha]) { gl.useProgram(p); gl.uniform1i(p.u('uRow'), 17); gl.uniform1i(p.u('uAt'), -1); gl.uniform1i(p.u('uHair'), hair); }
  g.setCast = (F, I, meta) => {
    let n = 0; for (const f of meta.figures) for (const l of f.lods) n += l.nv; const ab = new ArrayBuffer(n * 36), f32 = new Float32Array(ab), u32 = new Uint32Array(ab), i8 = new Int8Array(ab), ix = new Uint32Array(meta.ni); let o = 0;
    for (const f of meta.figures) for (const l of f.lods) { for (let k = 0; k < l.ni + l.na; k++) ix[l.i + k] = I[l.i + k] + o; for (let k = 0, q = l.v; k < l.nv; k++, q += 12, o++) { const w = o * 9, c = o * 36 + 12; f32[w] = F[q]; f32[w + 1] = F[q + 1]; f32[w + 2] = F[q + 2]; i8[c] = Math.round(F[q + 3] * 127); i8[c + 1] = Math.round(F[q + 4] * 127); i8[c + 2] = Math.round(F[q + 5] * 127); f32[w + 4] = F[q + 6]; f32[w + 5] = F[q + 7]; u32[w + 6] = F[q + 9]; f32[w + 7] = F[q + 10]; f32[w + 8] = F[q + 11]; } }
    gl.bindVertexArray(cast.va); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, ab, gl.STATIC_DRAW); const a = (i, n, t, norm, at) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, t, norm, 36, at); }; a(0, 3, gl.FLOAT, false, 0); a(1, 4, gl.BYTE, true, 12); a(2, 2, gl.FLOAT, false, 16); gl.enableVertexAttribArray(6); gl.vertexAttribIPointer(6, 1, gl.UNSIGNED_INT, 36, 24); a(7, 2, gl.FLOAT, false, 28);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW); gl.bindVertexArray(null);
  };
  /** How the cast stands this frame: rows of numbers, and for each figure { where its row starts, first index, solid, cut-out }. */
  g.pose = (rows, list, dark = []) => { spot.n = dark.length / 9; if (spot.n) { gl.bindBuffer(gl.ARRAY_BUFFER, spot.vb); gl.bufferData(gl.ARRAY_BUFFER, dark, gl.STREAM_DRAW); } const h = Math.ceil(rows.length / 4096); if (h) { bind(17, T2, cast.rows); const pad = new Float32Array(h * 4096); pad.set(rows); gl.texSubImage2D(T2, 0, 0, 0, 1024, h, gl.RGBA, gl.FLOAT, pad); } cast.list = list.slice(); };

  // ---- targets
  const tex = (w, h, fmt, f, t, filter = gl.LINEAR) => { const x = gl.createTexture(); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(T2, x); gl.texStorage2D(T2, 1, fmt, w, h); filt(T2, filter, filter, gl.CLAMP_TO_EDGE); return x; };
  const fb = (c, d) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); if (c) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T2, c, 0); if (d) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, T2, d, 0); return f; };
  const shT = gl.createTexture(); bind(9, TA, shT); gl.texStorage3D(TA, 1, gl.DEPTH_COMPONENT24, SM, SM, 4); filt(TA, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); gl.texParameteri(TA, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(TA, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const shF = [0, 1, 2, 3].map((i) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, shT, 0, i); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); return f; });
  const expT = [0, 1].map(() => tex(1, 1, gl.RGBA16F)), expF = expT.map((t) => fb(t)); let expI = 0, frame = 0, T = null;
  const targets = (w, h, s) => {
    if (T && T.w === w && T.h === h && T.s === s) return T;
    if (T) { T.all.forEach((x) => gl.deleteTexture(x)); T.fbs.forEach((x) => gl.deleteFramebuffer(x)); T.rbs.forEach((x) => gl.deleteRenderbuffer(x)); }
    const r = (fmt) => { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, fmt, w, h); return b; };
    T = { w, h, s, all: [], fbs: [], rbs: [] }; const t = (...a) => { const x = tex(...a); T.all.push(x); return x; }; const f = (...a) => { const x = fb(...a); T.fbs.push(x); return x; };
    const c = r(gl.RGBA16F), d = r(gl.DEPTH_COMPONENT24); T.rbs.push(c, d); T.ms = f(); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, c); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
    T.c0 = t(w, h, gl.RGBA16F); T.d0 = t(w, h, gl.DEPTH_COMPONENT24, 0, 0, gl.NEAREST); T.f0 = f(T.c0, T.d0);
    T.c1 = t(w, h, gl.RGBA16F); T.f1 = f(T.c1); T.c2 = t(w, h, gl.RGBA16F); T.f2 = f(T.c2);
    const hw = w >> 1, hh = h >> 1; T.hw = hw; T.hh = hh; T.a0 = t(hw, hh, gl.RG16F); T.af0 = f(T.a0); T.a1 = t(hw, hh, gl.RG16F); T.af1 = f(T.a1); T.v = t(hw, hh, gl.RGBA16F); T.vf = f(T.v);
    T.bl = []; for (let i = 0, a = hw, b = hh; i < 7 && b > 4; i++, a >>= 1, b >>= 1) { const x = t(a, b, gl.RGBA16F); T.bl.push({ t: x, f: f(x), w: a, h: b }); } return T;
  };

  // the dark that moving things leave on the ground, on a square of it round the eye
  const SP = 1024, SZ = 34, spot = { t: gl.createTexture(), va: gl.createVertexArray(), vb: gl.createBuffer(), n: 0 }; bind(16, T2, spot.t); gl.texStorage2D(T2, 1, gl.RGBA16F, SP, SP); filt(T2, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); spot.f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, spot.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T2, spot.t, 0);
  gl.bindVertexArray(spot.va); gl.bindBuffer(gl.ARRAY_BUFFER, spot.vb); for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12); gl.vertexAttribDivisor(i, 1); } gl.bindVertexArray(null);
  const spots = (cam) => {
    const l = Math.hypot(cam.z[0], cam.z[2]) || 1, t = SZ / SP, x0 = Math.round((cam.eye[0] - cam.z[0] / l * SZ * .38 - SZ / 2) / t) * t, z0 = Math.round((cam.eye[2] - cam.z[2] / l * SZ * .38 - SZ / 2) / t) * t; const at = (p) => gl.uniform4f(p.u('uSpot'), x0, z0, 1 / SZ, 0);
    bind(16, T2, null); gl.bindFramebuffer(gl.FRAMEBUFFER, spot.f); gl.viewport(0, 0, SP, SP); gl.clearColor(1, 1, 1, -1000); gl.clear(gl.COLOR_BUFFER_BIT); gl.clearColor(0, 0, 0, 0);
    if (spot.n && !cam.noDyn) { gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ONE, gl.ZERO); gl.useProgram(P.spot); at(P.spot); gl.bindVertexArray(spot.va); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, spot.n); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); g.stats.calls++; }
    bind(16, T2, spot.t); for (const p of [P.main, P.alpha, P.decal, P.glass]) { gl.useProgram(p); at(p); }
  };

  // ---- drawing
  const planes = (m) => [[1, 0], [-1, 0], [1, 1], [-1, 1], [1, 2], [-1, 2]].map(([s, a]) => [0, 1, 2, 3].map((c) => m[c * 4 + 3] + s * m[c * 4 + a]));
  g.stats = { tris: 0, calls: 0 };
  const draw = (l, pl) => {
    const L = g.lists[l]; let n = 0, lastEnd = -1;
    for (const c of L.chunks) {
      let vis = true; for (const p of pl) { if (p[0] * (p[0] > 0 ? c.hi[0] : c.lo[0]) + p[1] * (p[1] > 0 ? c.hi[1] : c.lo[1]) + p[2] * (p[2] > 0 ? c.hi[2] : c.lo[2]) + p[3] < 0) { vis = false; break; } }
      if (!vis) continue; g.stats.tris += c.count / 3; if (lastEnd === c.first) L.count[n - 1] += c.count; else { L.first[n] = c.first * 4; L.count[n++] = c.count; } lastEnd = c.first + c.count;
    }
    if (!n) return; gl.bindVertexArray(L.va); g.stats.calls += n;
    if (md) md.multiDrawElementsWEBGL(gl.TRIANGLES, L.count, 0, gl.UNSIGNED_INT, L.first, 0, n); else for (let i = 0; i < n; i++) gl.drawElements(gl.TRIANGLES, L.count[i], gl.UNSIGNED_INT, L.first[i]);
  };
  const drawDyn = (alpha, p) => {
    const n = alpha ? dyn.na : dyn.no; if (n) { gl.bindVertexArray(dyn.va); gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, alpha ? dyn.no * 4 : 0); g.stats.calls++; g.stats.tris += n / 3; }
    const L = cast.list, at = p.u('uAt'); gl.bindVertexArray(cast.va); for (let i = 0; i < L.length; i += 4) { const k = L[i + (alpha ? 3 : 2)]; if (!k) continue; gl.uniform1i(at, L[i]); gl.drawElements(gl.TRIANGLES, k, gl.UNSIGNED_INT, (L[i + 1] + (alpha ? L[i + 2] : 0)) * 4); g.stats.calls++; g.stats.tris += k / 3; } gl.uniform1i(at, -1);
  };
  const full = gl.createVertexArray(); const tri = () => { gl.bindVertexArray(full); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  const az = Math.atan2(-Math.sin(65 * Math.PI / 180), -Math.cos(65 * Math.PI / 180)), el = sky.el * Math.PI / 180; const sun = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)]; g.sun = sun;
  const lx = (() => { const l = Math.hypot(sun[0], sun[2]); return [sun[2] / l, 0, -sun[0] / l]; })(), ly = [sun[1] * lx[2] - sun[2] * lx[1], sun[2] * lx[0] - sun[0] * lx[2], sun[0] * lx[1] - sun[1] * lx[0]];
  const dt3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const splits = [13, 52, 190]; const casc = splits.map(() => ({ m: null, c: null, age: 0 })); let prevVP = null;

  const camVP = (cam, w, h) => { const th = Math.tan(cam.fov / 2), ta = th * w / h; return M4.mul(new Float32Array([1 / ta, 0, 0, 0, 0, 1 / th, 0, 0, 0, 0, -(FAR + NEAR) / (FAR - NEAR), -1, 0, 0, -2 * FAR * NEAR / (FAR - NEAR), 0]), M4.view(cam.eye, cam.x, cam.y, cam.z)); };
  g.motionFrom = (cam) => { prevVP = camVP(cam, canvas.width, canvas.height); };
  /** cam: {eye, x, y, z, fov (vertical, rad), time, dt, blur} — axes are the camera's right, up and back vectors. */
  g.render = (cam, W = canvas.width, H = canvas.height) => {
    const s = g.q.scale, w = Math.max(16, Math.round(W * s)), h = Math.max(16, Math.round(H * s)); const t = targets(w, h, g.q.msaa); frame++; g.stats.tris = g.stats.calls = 0;
    const th = Math.tan(cam.fov / 2), ta = th * w / h, e = cam.eye; const pr = new Float32Array([1 / ta, 0, 0, 0, 0, 1 / th, 0, 0, 0, 0, -(FAR + NEAR) / (FAR - NEAR), -1, 0, 0, -2 * FAR * NEAR / (FAR - NEAR), 0]);
    const vp = M4.mul(pr, M4.view(e, cam.x, cam.y, cam.z)); if (!prevVP || cam.cut) prevVP = vp;
    // cascades: a sphere around each slice of the view, snapped to texels; the outer two are reused until the eye has moved
    const todo = []; let near = 0;
    casc.forEach((c, i) => {
      const far = splits[i], k2 = ta * ta + th * th; let mid = Math.min(far, (near + far) / 2 * (1 + k2)); const r = Math.ceil((i ? Math.max(Math.hypot(far - mid, far * Math.sqrt(k2)), 1) : Math.hypot(far - mid, far * Math.sqrt(k2))) * (i ? 1.14 : 1.02));
      const ctr = [0, 1, 2].map((a) => e[a] - cam.z[a] * mid); near = far; const slack = i ? r * .11 : 0;
      if (c.m && c.r === r && Math.hypot(ctr[0] - c.c[0], ctr[1] - c.c[1], ctr[2] - c.c[2]) < slack && !cam.cut) return;
      const tx = 2 * r / SM, a = Math.round(dt3(ctr, lx) / tx) * tx, b = Math.round(dt3(ctr, ly) / tx) * tx, d = dt3(ctr, sun), Z = 320;
      c.r = r; c.c = ctr; c.tx = tx; c.m = new Float32Array([lx[0] / r, ly[0] / r, -sun[0] / Z, 0, lx[1] / r, ly[1] / r, -sun[1] / Z, 0, lx[2] / r, ly[2] / r, -sun[2] / Z, 0, -a / r, -b / r, d / Z, 1]); todo.push(i);
    });
    fd.set(vp, 0); fd.set(prevVP, 16); casc.forEach((c, i) => fd.set(c.m, 32 + i * 16)); let o = 80; const v4 = (...a) => { fd.set(a, o); o += 4; };
    v4(...e, cam.time); v4(...sun, g.q.expo); v4(...sky.E_sun, .00052); v4(...cam.x.map((v) => v * ta), 1 / w); v4(...cam.y.map((v) => v * th), 1 / h); v4(...cam.z, NEAR);
    v4(...splits, casc[0].tx); v4(...casc.map((c) => c.tx), 2 * th / h); v4(g.lmMax, g.q.static ? 0 : frame, cam.amb ?? .8, g.q.debug || 0); for (const c of sky.sh) v4(...c, 0);
    gl.bindBuffer(gl.UNIFORM_BUFFER, ubo); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, fd); prevVP = vp;

    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    bind(9, TA, null); gl.viewport(0, 0, SM, SM); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 2.5);
    for (const i of todo) { gl.bindFramebuffer(gl.FRAMEBUFFER, shF[i]); gl.clear(gl.DEPTH_BUFFER_BIT); const pl = planes(casc[i].m).slice(0, 4).concat([planes(casc[i].m)[5]]); gl.useProgram(P.depth); gl.uniform1i(P.depth.u('uC'), i); draw(0, pl); if (!i) drawDyn(false, P.depth); gl.useProgram(P.deptha); gl.uniform1i(P.deptha.u('uC'), i); draw(1, pl); if (!i) drawDyn(true, P.deptha); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, shF[3]); gl.clear(gl.DEPTH_BUFFER_BIT); if (!cam.noDyn) { gl.useProgram(P.depth); gl.uniform1i(P.depth.u('uC'), 1); drawDyn(false, P.depth); gl.useProgram(P.deptha); gl.uniform1i(P.deptha.u('uC'), 1); drawDyn(true, P.deptha); }
    gl.disable(gl.POLYGON_OFFSET_FILL); bind(9, TA, shT);

    spots(cam);
    bind(12, T2, t.d0); bind(13, T2, t.c1); gl.bindFramebuffer(gl.FRAMEBUFFER, t.ms); gl.viewport(0, 0, w, h); gl.clear(gl.DEPTH_BUFFER_BIT); const pl = planes(vp);
    gl.enable(gl.CULL_FACE); gl.useProgram(P.main); if (!cam.noDyn) drawDyn(false, P.main); draw(0, pl); gl.disable(gl.CULL_FACE);
    if (t.s > 1) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.useProgram(P.alpha); if (!cam.noDyn) drawDyn(true, P.alpha); draw(1, pl); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2); gl.useProgram(P.decal); draw(2, pl); gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.BLEND);
    gl.useProgram(P.sky); tri();
    if (!cam.noDyn) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(P.glass); drawDyn(true, P.glass); gl.disable(gl.BLEND); } gl.depthMask(true);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.f0); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);

    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); const pass = (p, f, W, H, texs) => { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, W, H); for (const [u, x] of texs) bind(u, T2, x); gl.useProgram(p); };
    pass(P.ao, t.af0, t.hw, t.hh, [[12, t.d0]]); tri(); pass(P.aob, t.af1, t.hw, t.hh, [[13, t.a0]]); gl.uniform2f(P.aob.u('uD'), 1 / t.hw, 0); tri(); pass(P.aob, t.af0, t.hw, t.hh, [[13, t.a1]]); gl.uniform2f(P.aob.u('uD'), 0, 1 / t.hh); tri();
    pass(P.vol, t.vf, t.hw, t.hh, [[12, t.d0]]); tri();
    pass(P.comb, t.f1, w, h, [[12, t.d0], [13, t.c0], [14, t.a0], [15, t.v]]); tri();
    pass(P.mb, t.f2, w, h, [[12, t.d0], [13, t.c1]]); gl.uniform1f(P.mb.u('uAmt'), g.q.mb ? (cam.blur ?? .45) : 0); tri();
    let src = t.c2, sw = w, sh = h; t.bl.forEach((b, i) => { pass(P.down, b.f, b.w, b.h, [[13, src]]); gl.uniform4f(P.down.u('uP'), 1 / sw, 1 / sh, i ? 0 : 1, 0); tri(); src = b.t; sw = b.w; sh = b.h; });
    pass(P.expo, expF[1 - expI], 1, 1, [[13, t.bl[t.bl.length - 2].t], [14, expT[expI]]]); gl.uniform1f(P.expo.u('uK'), g.q.static || cam.cut || frame < 3 ? 1 : 1 - Math.exp(-(cam.dt || .016) * 1.4)); tri(); expI = 1 - expI;
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); for (let i = t.bl.length - 1; i > 0; i--) { const b = t.bl[i], a = t.bl[i - 1]; pass(P.up, a.f, a.w, a.h, [[13, b.t]]); gl.uniform4f(P.up.u('uP'), 1 / b.w, 1 / b.h, .9, 0); tri(); } gl.disable(gl.BLEND);
    pass(P.final, null, canvas.width, canvas.height, [[13, t.c2], [14, t.bl[0].t], [15, expT[expI]]]); gl.uniform4f(P.final.u('uFx'), g.q.static ? 0 : frame % 60 / 60, g.q.grain, cam.fade ?? 1, g.q.sharp); tri();
    gl.depthMask(true);
  };
  return g;
}
