import * as S from './wgsl.js';
import { planes, visible, quality, folkLayers, pictures, packCast, createEye, spotAt, SP, NEAR } from './scene.js';

/** An adapter that can hold the city, or null. The static vertices alone are close to 300 MB in one buffer. */
export async function findGpu() { try { const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }); return a && a.limits.maxBufferSize >= 4e8 && a.limits.maxTextureDimension2D >= 8192 ? a : null; } catch { return null; } }

/** The same renderer as createGfx in gfx.js, on WebGPU: same calls, same picture. `q.shadow` is the size of a shadow map. */
export async function createGpu(canvas, base, progress = () => {}, half = false, adapter = null, shadow = 2048) {
  adapter ??= await findGpu(); if (!adapter) throw new Error('This device has no WebGPU adapter the game can use.');
  const dev = await adapter.requestDevice({ requiredLimits: { maxBufferSize: adapter.limits.maxBufferSize }, requiredFeatures: adapter.features.has('timestamp-query') && globalThis.__shots ? ['timestamp-query'] : [] }), Q = dev.queue;
  const ctx = canvas.getContext('webgpu'), form = navigator.gpu.getPreferredCanvasFormat(), TU = GPUTextureUsage, BU = GPUBufferUsage, SM = shadow, HDR = 'rgba16float', FS = GPUShaderStage.FRAGMENT, VS = GPUShaderStage.VERTEX, VF = VS | FS;
  if (!ctx) throw new Error('This canvas cannot show WebGPU.'); ctx.configure({ device: dev, format: form, alphaMode: 'opaque', usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
  const g = { dev, api: 'WebGPU', q: quality(), stats: { tris: 0, calls: 0 }, lmMax: 6, finish: () => Q.onSubmittedWorkDone() }; dev.lost.then((i) => { if (i.reason !== 'destroyed') { g.lost = i.message; console.error('WebGPU device lost:', i.message); } }); dev.addEventListener('uncapturederror', (e) => { g.errors = (g.errors || 0) + 1; if (g.errors < 6) console.error('WebGPU:', e.error.message); });
  const { np, who, hair } = await folkLayers(base);

  // ---- what every shader is given
  const fd = new Float32Array(152 + 12 + 320), fb = dev.createBuffer({ size: fd.byteLength, usage: BU.UNIFORM | BU.COPY_DST });
  const smp = (u, v, mip, an = 1) => dev.createSampler({ addressModeU: u, addressModeV: v, magFilter: 'linear', minFilter: 'linear', mipmapFilter: mip ? 'linear' : 'nearest', maxAnisotropy: an }), R = 'repeat', K = 'clamp-to-edge';
  const samplers = [smp(R, R, 1, 8), smp(K, K, 1, 8), smp(R, K, 1, 8), smp(R, K, 1), smp(R, R, 1), smp(K, K, 0), dev.createSampler({}), dev.createSampler({ magFilter: 'linear', minFilter: 'linear', compare: 'less-equal' })];
  const tx = (sampleType = 'float', viewDimension = '2d', visibility = FS) => ({ visibility, texture: { sampleType, viewDimension } }), layout = (l) => dev.createBindGroupLayout({ entries: l.map((e, binding) => ({ binding, ...e })) });
  const group = (l, r) => dev.createBindGroup({ layout: l, entries: r.map((resource, binding) => ({ binding, resource })) }), A2 = '2d-array', NF = 'unfilterable-float';
  const L0 = layout([{ visibility: VF, buffer: {} }, ...Array(6).fill({ visibility: FS, sampler: {} }), { visibility: FS, sampler: { type: 'non-filtering' } }, { visibility: FS, sampler: { type: 'comparison' } }]);
  const L1 = layout([tx('float', A2), tx('float', A2), tx('float', A2), tx('float', A2), tx(), tx(), tx('float', '2d', VF), tx('float', '2d', VF), tx(), tx(), tx(), { visibility: VS, buffer: { type: 'read-only-storage' } }]);
  const LV = layout([tx('depth', A2), tx(NF), tx(), tx()]), LP = layout([tx('depth', A2), tx(NF), tx(), tx(), tx()]), LR = layout([{ visibility: FS, texture: { sampleType: 'depth', multisampled: true } }]), LM = layout([tx(), { visibility: FS, sampler: {} }]);
  const g0 = group(L0, [{ buffer: fb }, ...samplers]);

  // ---- pipelines, all compiled side by side
  const mod = async (name, code) => { const m = dev.createShaderModule({ code, label: name }), i = await m.getCompilationInfo(), e = i.messages.filter((x) => x.type === 'error'); if (e.length) throw new Error(`${name}: ` + e.slice(0, 4).map((x) => `${x.lineNum}:${x.linePos} ${x.message}\n${(code.split('\n')[x.lineNum - 1] || '').slice(Math.max(0, x.linePos - 60), x.linePos + 60)}`).join('\n')); return m; };
  const at = (shaderLocation, format, offset) => ({ shaderLocation, format, offset }), still = [{ arrayStride: 36, attributes: [at(0, 'float32x3', 0), at(1, 'snorm8x4', 12), at(2, 'float32x2', 16), at(3, 'unorm16x2', 24), at(4, 'unorm8x4', 28), at(5, 'uint32', 32)] }];
  const skin = [{ arrayStride: 36, attributes: [at(0, 'float32x3', 0), at(1, 'snorm8x4', 12), at(2, 'float32x2', 16), at(6, 'uint32', 24), at(7, 'float32x2', 28)] }], perSpot = [{ arrayStride: 36, stepMode: 'instance', attributes: [at(0, 'float32x3', 0), at(1, 'float32x3', 12), at(2, 'float32x3', 24)] }];
  const add = (srcFactor, dstFactor, a = [srcFactor, dstFactor]) => ({ color: { srcFactor, dstFactor }, alpha: { srcFactor: a[0], dstFactor: a[1] } });
  const pipes = {}, making = [], make = (name, groups, vertex, fragment, rest = {}) => making.push(dev.createRenderPipelineAsync({ label: name, layout: dev.createPipelineLayout({ bindGroupLayouts: groups }), vertex, fragment, ...rest }).then((p) => { pipes[name] = p; }, (e) => { throw new Error(`${name}: ${e.message}`); }));
  const mods = Object.fromEntries(await Promise.all(Object.entries({ mv: S.MAIN_VS(hair), m0: S.MAIN_FS(0, who, hair, SM), m1: S.MAIN_FS(1, who, hair, SM), m2: S.MAIN_FS(2, who, hair, SM), m3: S.MAIN_FS(3, who, hair, SM), depth: S.DEPTH(hair), sky: S.SKY, spot: S.SPOT, resolve: S.RESOLVE, ao: S.AO, aob: S.AOBLUR, vol: S.VOL(SM), comb: S.COMBINE, blur: S.BLUR, down: S.DOWN, up: S.UP, expo: S.EXPO, final: S.FINAL, mip: S.MIP, far0: S.FARTHEST0, far: S.FARTHEST, hide: S.HIDE }).map(async ([k, c]) => [k, await mod(k, c)])));
  const D32 = 'depth32float', near = (depthWriteEnabled, bias = {}) => ({ format: D32, depthWriteEnabled, depthCompare: 'greater-equal', ...bias }), world = [L0, L1, LV], four = { multisample: { count: 4 } }, cover = { multisample: { count: 4, alphaToCoverageEnabled: true } };
  // drawn upside down, so what faces the eye runs the other way round
  const lit = (name, m, kinds, depthStencil, blend, cullMode, ms) => { for (const [k, buffers] of kinds) make(name + k, world, { module: mods.mv, entryPoint: k, buffers }, { module: mods[m], targets: [{ format: HDR, blend }] }, { primitive: { cullMode, frontFace: 'cw' }, depthStencil, ...ms }); };
  const ST = ['still', still], SK = ['skin', skin];
  for (const [k, buffers] of [ST, SK]) make('bare' + k, world, { module: mods.mv, entryPoint: 'bare' + k, buffers }, undefined, { primitive: { cullMode: 'back', frontFace: 'cw' }, depthStencil: near(true), ...four });
  lit('main', 'm0', [ST, SK], near(true), undefined, 'back', four); lit('alpha', 'm1', [ST, SK], near(true), undefined, 'none', cover); lit('decal', 'm2', [ST], near(false, { depthBias: 200, depthBiasSlopeScale: 1 }), add('src-alpha', 'one-minus-src-alpha'), 'none', four); lit('glass', 'm3', [ST, SK], near(false), add('one', 'one-minus-src-alpha'), 'none', four);
  for (const C of [0, 1, 2]) for (const [k, buffers] of [ST, SK]) for (const cut of [false, true]) make(`shadow${C}${k}${cut}`, [L0, L1], { module: mods.depth, entryPoint: k, buffers, constants: { C } }, cut ? { module: mods.depth, entryPoint: 'cut', targets: [] } : undefined, { depthStencil: near(true, { depthCompare: 'less-equal', depthBias: 2, depthBiasSlopeScale: 1.6 }) });
  const RG = 'rg16float', fullPipe = (name, m, format, groups = [L0, LP], o = {}) => make(name, groups, { module: mods[m], entryPoint: o.vs || 'vs' }, { module: mods[m], targets: [{ format, blend: o.blend }], constants: o.constants }, o.rest || {});
  fullPipe('sky', 'sky', HDR, world, { rest: { depthStencil: near(false), ...four } }); fullPipe('resolve', 'resolve', 'r32float', [LR]); fullPipe('ao', 'ao', RG); fullPipe('aobX', 'aob', RG, undefined, { constants: { UP: 0 } }); fullPipe('aobY', 'aob', RG, undefined, { constants: { UP: 1 } }); fullPipe('vol', 'vol', HDR); fullPipe('comb', 'comb', HDR); fullPipe('blur', 'blur', HDR);
  fullPipe('down0', 'down', HDR, undefined, { constants: { FIRST: 1 } }); fullPipe('down', 'down', HDR, undefined, { constants: { FIRST: 0 } }); fullPipe('up', 'up', HDR, undefined, { blend: add('one', 'one') }); fullPipe('expo', 'expo', HDR); fullPipe('final', 'final', form, undefined, { vs: 'vsUp' });
  make('spot', [L0], { module: mods.spot, entryPoint: 'vs', buffers: perSpot }, { module: mods.spot, entryPoint: 'fs', targets: [{ format: HDR, blend: add('zero', 'src', ['one', 'zero']) }] }, { primitive: { topology: 'triangle-strip' } });
  for (const f of ['rgba8unorm', 'rgba8unorm-srgb']) fullPipe('mip' + f, 'mip', f, [LM]);

  // what is hidden behind what is worked out on the card (see HIDE in wgsl.js)
  const CS = GPUShaderStage.COMPUTE, out32 = { visibility: CS, storageTexture: { access: 'write-only', format: 'r32float' } }, LF0 = layout([{ visibility: CS, texture: { sampleType: 'depth', multisampled: true } }, out32]), LF = layout([tx(NF, '2d', CS), out32]);
  const LH0 = layout([{ visibility: CS, buffer: {} }]), LH = layout([{ visibility: CS, buffer: { type: 'read-only-storage' } }, { visibility: CS, buffer: { type: 'storage' } }, { visibility: CS, buffer: { type: 'storage' } }, tx(NF, '2d', CS)]), gh0 = group(LH0, [{ buffer: fb }]);
  for (const [name, l] of [['far0', [LF0]], ['far', [LF]], ['hide', [LH0, LH]]]) making.push(dev.createComputePipelineAsync({ label: name, layout: dev.createPipelineLayout({ bindGroupLayouts: l }), compute: { module: mods[name], entryPoint: 'main' } }).then((p) => { pipes[name] = p; }));

  // ---- textures
  const pic = await pictures(base, np, half, progress), px = half ? 2 : 1; g.sky = pic.light; fd.set(pic.gain, 164); fd.set(pic.rev, 324);
  await Promise.all(making);
  const SRGB = 'rgba8unorm-srgb', U8 = 'rgba8unorm';
  const mips = (t, layers, levels) => { const p = pipes['mip' + t.format], s = samplers[5]; for (let l = 0; l < layers; l++) { const e = dev.createCommandEncoder(); for (let m = 1; m < levels; m++) { const v = (baseMipLevel) => t.createView({ dimension: '2d', baseArrayLayer: l, arrayLayerCount: 1, baseMipLevel, mipLevelCount: 1 }); const r = e.beginRenderPass({ colorAttachments: [{ view: v(m), loadOp: 'clear', storeOp: 'store' }] }); r.setPipeline(p); r.setBindGroup(0, group(LM, [v(m - 1), s])); r.draw(3); r.end(); } Q.submit([e.finish()]); } };
  const texture = (w, h, format, layers = 1, levels = 1, more = 0) => dev.createTexture({ size: [w, h, layers], format, mipLevelCount: levels, usage: TU.TEXTURE_BINDING | TU.COPY_DST | TU.RENDER_ATTACHMENT | more });
  const put = (m, t, y = 0, z = 0) => Q.copyExternalImageToTexture({ source: m }, { texture: t, origin: [0, y, z], premultipliedAlpha: false }, [m.width, m.height]);
  const arr = (ims, size, format) => { const n = Math.log2(size) + 1, t = texture(size, size, format, ims.length, n); ims.forEach((m, i) => put(m, t, 0, i)); mips(t, ims.length, n); return t.createView({ dimension: A2 }); };
  const flat = (m, format) => { const n = Math.floor(Math.log2(Math.max(m.width, m.height))) + 1, t = texture(m.width, m.height, format, 1, n); put(m, t); mips(t, 1, n); return t.createView(); };
  const one = (...c) => { const t = texture(1, 1, U8); Q.writeTexture({ texture: t }, new Uint8Array(c), {}, [1, 1]); return t.createView(); };
  const rows = dev.createBuffer({ size: 1 << 20, usage: BU.STORAGE | BU.COPY_DST });
  const W = [arr(pic.ac, 1024 / px, SRGB), arr(pic.an, 1024 / px, U8), arr(pic.pc, 1024 / px, SRGB), arr(pic.pn, 512 / px, U8), flat(pic.dec, SRGB), flat(pic.fol, SRGB), one(150, 158, 170, 255), one(255, 255, 255, 255), one(128, 128, 128, 255), null, flat(pic.sky, U8), { buffer: rows }]; let g1 = null;
  { const t = texture(256, 128, HDR, 1, 5), d = new Uint16Array(pic.env); let o = 0; for (let l = 0; l < 5; l++) { const w = 256 >> l, h = 128 >> l; Q.writeTexture({ texture: t, mipLevel: l }, d.subarray(o, o + w * h * 4), { bytesPerRow: w * 8 }, [w, h]); o += w * h * 4; } W[9] = t.createView(); }
  await Q.onSubmittedWorkDone(); pic.close();
  g.setNoise = (d, n) => { const l = Math.log2(n) + 1, t = texture(n, n, U8, 1, l); Q.writeTexture({ texture: t }, d, { bytesPerRow: n * 4 }, [n, n]); mips(t, 1, l); W[8] = t.createView(); g1 = null; };
  /** Baked light: charts (lossy) on top, one-texel vertices (lossless) in the rows below them. */
  g.setLightmap = (a, v, ap, vp, max) => { for (const [i, top, low] of [[6, a, ap], [7, v, vp]]) { const t = texture(top.width, top.height + low.height, U8); put(top, t); put(low, t, top.height); W[i] = t.createView(); } g.lmMax = max; fd[162] = a.height / (a.height + ap.height); g1 = null; };

  // ---- geometry
  const full = (d, usage) => { const b = dev.createBuffer({ size: d.byteLength, usage, mappedAtCreation: true }); new Uint8Array(b.getMappedRange()).set(new Uint8Array(d.buffer || d, d.byteOffset || 0, d.byteLength)); b.unmap(); return b; };
  const hide = { n: 0 };
  g.setWorld = (c) => { const vb = full(c.verts, BU.VERTEX); g.lists = c.index.map((ix, l) => ({ vb, ib: full(ix, BU.INDEX), chunks: c.chunks.filter((k) => k.list === l), n: ix.length }));
    const all = g.lists.flatMap((L) => L.chunks), f = new Float32Array(all.length * 8), u = new Uint32Array(f.buffer), a = new Uint32Array(all.length * 5); all.forEach((k, i) => { k.id = i; f.set(k.lo, i * 8); u[i * 8 + 3] = k.count; f.set(k.hi, i * 8 + 4); u[i * 8 + 7] = k.list ? 0 : 1; a.set([0, 1, k.first, 0, 0], i * 5); });
    hide.n = all.length; hide.box = full(f, BU.STORAGE); hide.early = full(a, BU.STORAGE | BU.INDIRECT | BU.COPY_SRC); hide.late = full(a, BU.STORAGE | BU.INDIRECT | BU.COPY_SRC); hide.group = null; };
  const roomy = (usage) => { let b = null; return (d) => { if (!b || b.size < d.byteLength) { b?.destroy(); b = dev.createBuffer({ size: Math.max(1 << 16, d.byteLength * 1.5 + 3 & ~3), usage: usage | BU.COPY_DST }); } if (d.byteLength) Q.writeBuffer(b, 0, d); return b; }; };
  const dyn = { v: roomy(BU.VERTEX), i: roomy(BU.INDEX), no: 0, na: 0 }, spot = { v: roomy(BU.VERTEX), n: 0, t: texture(SP, SP, HDR) }, cast = { list: new Uint32Array(0) };
  /** Moving things, rewritten by Blood every frame: opaque indices first, then alpha-tested ones. */
  g.setDynamic = (verts, idx, no) => { dyn.vb = dyn.v(verts); dyn.ib = dyn.i(idx); dyn.no = no; dyn.na = idx.length - no; };
  g.setCast = (F, I, meta) => { const c = packCast(F, I, meta); cast.vb = full(c.verts, BU.VERTEX); cast.ib = full(c.index, BU.INDEX); };
  /** How the cast stands this frame: rows of numbers, and for each figure { where its row starts, first index, solid, cut-out }. */
  g.pose = (r, list, dark = new Float32Array(0)) => { spot.n = dark.length / 9; if (spot.n) spot.vb = spot.v(dark); if (r.length) Q.writeBuffer(rows, 0, r); cast.list = list.slice(); };

  // ---- targets
  const shT = dev.createTexture({ size: [SM, SM, 4], format: D32, usage: TU.TEXTURE_BINDING | TU.RENDER_ATTACHMENT }), shV = [0, 1, 2, 3].map((i) => shT.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 })), shA = shT.createView({ dimension: A2 }), spotV = spot.t.createView();
  const none = one(0, 0, 0, 255), expV = [0, 1].map(() => texture(1, 1, HDR).createView()); let expI = 0, frame = 0, T = null;
  const targets = (w, h) => {
    if (T && T.w === w && T.h === h) return T; T?.all.forEach((t) => t.destroy()); T = { w, h, all: [] };
    const t = (a, b, format, sampleCount = 1) => { const x = dev.createTexture({ size: [a, b], format, sampleCount, usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING }); T.all.push(x); return x.createView(); };
    T.msc = t(w, h, HDR, 4); T.msd = t(w, h, D32, 4); T.c0 = t(w, h, HDR); T.d0 = t(w, h, 'r32float'); T.c1 = t(w, h, HDR); T.c2 = t(w, h, HDR); const hw = w >> 1, hh = h >> 1; T.a0 = t(hw, hh, RG); T.a1 = t(hw, hh, RG); T.v = t(hw, hh, HDR); T.bl = []; for (let i = 0, a = hw, b = hh; i < 7 && b > 4; i++, a >>= 1, b >>= 1) T.bl.push(t(a, b, HDR));
    const P = (d, a = none, b = none, c = none) => group(LP, [shA, d, a, b, c]); T.gv = group(LV, [shA, T.d0, T.c1, spotV]); T.gr = group(LR, [T.msd]); T.gd = P(T.d0); T.ga = [P(none1, T.a0), P(none1, T.a1)]; T.gc = P(T.d0, T.c0, T.a0, T.v); T.gb = P(T.d0, T.c1);
    { const up2 = (v) => { let n = 1; while (n * 2 < v) n *= 2; return n; }, a = up2(w), b = up2(h), n = Math.log2(Math.max(a, b)) + 1, x = dev.createTexture({ size: [a, b], format: 'r32float', mipLevelCount: n, usage: TU.STORAGE_BINDING | TU.TEXTURE_BINDING }), v = (l) => x.createView({ baseMipLevel: l, mipLevelCount: 1 }); T.all.push(x); T.far = x.createView(); T.fars = Array.from({ length: n }, (_, l) => [Math.max(1, a >> l), Math.max(1, b >> l), l ? group(LF, [v(l - 1), v(l)]) : group(LF0, [T.msd, v(0)])]); hide.group = null; }
    T.down = T.bl.map((_, i) => P(none1, i ? T.bl[i - 1] : T.c2)); T.up = T.bl.map((b) => P(none1, b)); T.ge = [0, 1].map((i) => P(none1, T.bl[T.bl.length - 2], expV[i])); T.gf = [0, 1].map((i) => P(none1, T.c2, T.bl[0], expV[i])); return T;
  };
  const none1 = texture(1, 1, 'r32float').createView();

  // ---- drawing
  const eye = createEye(pic.light, SM, fd), casc = eye.casc; g.sun = eye.sun; g.motionFrom = (cam) => eye.from(cam, canvas.width, canvas.height);
  const draw = (p, l, pl) => { const L = g.lists[l]; if (!L.n) return; p.setVertexBuffer(0, L.vb); p.setIndexBuffer(L.ib, 'uint32'); visible(L.chunks, pl, (first, count) => { p.drawIndexed(count, 1, first); g.stats.calls++; g.stats.tris += count / 3; }); };
  /** The blocks of a list in view, nearest first, so that what is behind them is never shaded; the card fills in how many triangles of each to draw. */
  const inView = (l, pl) => { const e = fd.subarray(80, 83), out = []; for (const c of g.lists[l].chunks) { let ok = true; for (const p of pl) if (p[0] * (p[0] > 0 ? c.hi[0] : c.lo[0]) + p[1] * (p[1] > 0 ? c.hi[1] : c.lo[1]) + p[2] * (p[2] > 0 ? c.hi[2] : c.lo[2]) + p[3] < 0) { ok = false; break; } if (!ok) continue; let d = 0; for (let i = 0; i < 3; i++) { const v = Math.max(c.lo[i] - e[i], 0, e[i] - c.hi[i]); d += v * v; } c.d = d; out.push(c); } return out.sort((a, b) => a.d - b.d); };
  const drawSeen = (p, l, list, args) => { const L = g.lists[l]; if (!L.n) return; p.setVertexBuffer(0, L.vb); p.setIndexBuffer(L.ib, 'uint32'); for (const c of list) p.drawIndexedIndirect(args, c.id * 20); g.stats.calls += list.length; };
  const drawDyn = (p, name, cut, tail = '') => {
    const n = cut ? dyn.na : dyn.no; if (n) { p.setPipeline(pipes[name + 'still' + tail]); p.setVertexBuffer(0, dyn.vb); p.setIndexBuffer(dyn.ib, 'uint32'); p.drawIndexed(n, 1, cut ? dyn.no : 0); g.stats.calls++; g.stats.tris += n / 3; }
    const L = cast.list; p.setPipeline(pipes[name + 'skin' + tail]); p.setVertexBuffer(0, cast.vb); p.setIndexBuffer(cast.ib, 'uint32'); for (let i = 0; i < L.length; i += 4) { const k = L[i + (cut ? 3 : 2)]; if (!k) continue; p.drawIndexed(k, 1, L[i + 1] + (cut ? L[i + 2] : 0), 0, L[i]); g.stats.calls++; g.stats.tris += k / 3; }
  };
  /** cam: {eye, x, y, z, fov (vertical, rad), time, dt, blur} — axes are the camera's right, up and back vectors. */
  g.render = (cam, Wd = canvas.width, Hd = canvas.height) => {
    const s = g.q.scale, w = Math.max(16, Math.round(Wd * s)), h = Math.max(16, Math.round(Hd * s)), t = targets(w, h); frame++; g.stats.tris = g.stats.calls = 0; g1 ??= group(L1, W);
    const { vp, todo } = eye.look(cam, w, h, g.q, frame, g.lmMax); for (let c = 0; c < 4; c++) fd[c * 4 + 2] = c < 3 ? 0 : NEAR;   // depth is near / distance: 1 at the eye, 0 at the end of the world, and exact all the way out
    fd.set(spotAt(cam), 152); fd.set([g.q.static ? 0 : frame % 60 / 60, g.q.grain, cam.fade ?? 1, g.q.sharp], 156); fd[160] = g.q.mb ? (cam.blur ?? .45) : 0; fd[161] = g.q.static || cam.cut || frame < 3 ? 1 : 1 - Math.exp(-(cam.dt || .016) * 1.4); fd[163] = canvas.height; Q.writeBuffer(fb, 0, fd);
    const e = dev.createCommandEncoder(), color = (view, clearValue) => ({ view, loadOp: 'clear', storeOp: 'store', clearValue });
    const shade = (i, C, f) => { const p = e.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: shV[i], depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 }, timestampWrites: mark('shadow' + i) }); p.setBindGroup(0, g0); p.setBindGroup(1, g1); f(p, 'shadow' + C); p.end(); };
    for (const i of todo) shade(i, i, (p, n) => { const all = planes(casc[i].m), pl = all.slice(0, 4).concat([all[5]]); p.setPipeline(pipes[n + 'stillfalse']); draw(p, 0, pl); if (!i) drawDyn(p, n, false, 'false'); p.setPipeline(pipes[n + 'stilltrue']); draw(p, 1, pl); if (!i) drawDyn(p, n, true, 'true'); });
    shade(3, 1, (p, n) => { if (!cam.noDyn) { drawDyn(p, n, false, 'false'); drawDyn(p, n, true, 'true'); } });

    { const p = e.beginRenderPass({ colorAttachments: [color(spotV, [1, 1, 1, -1000])] }); if (spot.n && !cam.noDyn) { p.setPipeline(pipes.spot); p.setBindGroup(0, g0); p.setVertexBuffer(0, spot.vb); p.draw(4, spot.n); g.stats.calls++; } p.end(); }
    { const pl = planes(vp), v = [0, 1, 2].map((l) => inView(l, pl)); hide.group ??= group(LH, [{ buffer: hide.box }, { buffer: hide.early }, { buffer: hide.late }, t.far]);
      const world = (last, name) => { const p = e.beginRenderPass({ colorAttachments: [{ view: t.msc, resolveTarget: last ? t.c0 : undefined, loadOp: last ? 'load' : 'clear', storeOp: last ? 'discard' : 'store' }], depthStencilAttachment: { view: t.msd, depthLoadOp: last || g.q.pre !== false ? 'load' : 'clear', depthStoreOp: 'store', depthClearValue: 0 }, timestampWrites: mark(name) }); p.setBindGroup(0, g0); p.setBindGroup(1, g1); p.setBindGroup(2, t.gv); return p; };
      if (g.q.pre !== false) { const p = e.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: t.msd, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 0 }, timestampWrites: mark('bare') }); p.setBindGroup(0, g0); p.setBindGroup(1, g1); p.setBindGroup(2, t.gv); if (!cam.noDyn) drawDyn(p, 'bare', false); p.setPipeline(pipes.barestill); drawSeen(p, 0, v[0], hide.early); p.end(); }
      { const p = world(false, 'early'); if (!cam.noDyn) drawDyn(p, 'main', false); p.setPipeline(pipes.mainstill); drawSeen(p, 0, v[0], hide.early); p.end(); }
      { const p = e.beginComputePass({ timestampWrites: mark('hide') }); t.fars.forEach(([w, h, b], l) => { p.setPipeline(l ? pipes.far : pipes.far0); p.setBindGroup(0, b); p.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); }); p.setPipeline(pipes.hide); p.setBindGroup(0, gh0); p.setBindGroup(1, hide.group); p.dispatchWorkgroups(Math.ceil(hide.n / 64)); p.end(); }
      { const p = world(true, 'late'); p.setPipeline(pipes.mainstill); drawSeen(p, 0, v[0], hide.late); if (!cam.noDyn) drawDyn(p, 'alpha', true); p.setPipeline(pipes.alphastill); drawSeen(p, 1, v[1], hide.late); p.setPipeline(pipes.decalstill); drawSeen(p, 2, v[2], hide.late); p.setPipeline(pipes.sky); p.draw(3); if (!cam.noDyn) drawDyn(p, 'glass', true); p.end(); } }

    const pass = (name, view, bind, keep) => { const p = e.beginRenderPass({ colorAttachments: [{ view, loadOp: keep ? 'load' : 'clear', storeOp: 'store' }], timestampWrites: mark(name) }); p.setPipeline(pipes[name]); if (name === 'resolve') p.setBindGroup(0, bind); else { p.setBindGroup(0, g0); p.setBindGroup(1, bind); } p.draw(3); p.end(); };
    pass('resolve', t.d0, t.gr); pass('ao', t.a0, t.gd); pass('aobX', t.a1, t.ga[0]); pass('aobY', t.a0, t.ga[1]); pass('vol', t.v, t.gd); pass('comb', t.c1, t.gc); pass('blur', t.c2, t.gb);
    t.bl.forEach((b, i) => pass(i ? 'down' : 'down0', b, t.down[i])); pass('expo', expV[1 - expI], t.ge[expI]); expI = 1 - expI; for (let i = t.bl.length - 1; i > 0; i--) pass('up', t.bl[i - 1], t.up[i], true);
    const out = ctx.getCurrentTexture(); pass('final', out.createView(), t.gf[expI]); let got = null;
    if (g.want) { const row = Wd * 4 + 255 & ~255; got = dev.createBuffer({ size: row * Hd, usage: BU.COPY_DST | BU.MAP_READ }); e.copyTextureToBuffer({ texture: out }, { buffer: got, bytesPerRow: row }, [Wd, Hd]); }
    endMarks(e); Q.submit([e.finish()]); if (got) { const f = g.want; g.want = null; f(got, Wd, Hd); } readMarks();
  };
  /** The picture of the next frame drawn, as RGBA bytes. */
  g.grab = (go) => new Promise((ok, no) => { g.want = async (b, w, h) => { try { await b.mapAsync(GPUMapMode.READ); const s = new Uint8Array(b.getMappedRange()), row = w * 4 + 255 & ~255, d = new Uint8ClampedArray(w * h * 4), bgr = form[0] === 'b'; for (let y = 0; y < h; y++) d.set(s.subarray(y * row, y * row + w * 4), y * w * 4); if (bgr) for (let i = 0; i < d.length; i += 4) { const k = d[i]; d[i] = d[i + 2]; d[i + 2] = k; } b.destroy(); ok(d); } catch (e) { no(e); } }; go(); });

  /** How many of the still world's triangles the last frame drew, of all that lay in view. */
  g.drawn = async () => { const b = dev.createBuffer({ size: hide.n * 20, usage: BU.COPY_DST | BU.MAP_READ }), e = dev.createCommandEncoder(); let n = 0; e.copyBufferToBuffer(hide.early, 0, b, 0, hide.n * 20); Q.submit([e.finish()]); await b.mapAsync(GPUMapMode.READ); const u = new Uint32Array(b.getMappedRange()); for (let i = 0; i < hide.n; i++) n += u[i * 5]; b.destroy(); return n / 3; };

  // ---- how long each pass takes, when asked (g.timing = {})
  const MQ = 96; let mq = null, marks = []; const mark = (name) => { if (!g.timing || !dev.features.has('timestamp-query') || marks.length * 2 + 2 > MQ) return undefined; mq ??= { set: dev.createQuerySet({ type: 'timestamp', count: MQ }), buf: dev.createBuffer({ size: MQ * 8, usage: BU.QUERY_RESOLVE | BU.COPY_SRC }) }; marks.push(name); const i = marks.length * 2; return { querySet: mq.set, beginningOfPassWriteIndex: i - 2, endOfPassWriteIndex: i - 1 }; };
  const endMarks = (e) => { if (!marks.length) return; mq.read = dev.createBuffer({ size: MQ * 8, usage: BU.COPY_DST | BU.MAP_READ }); e.resolveQuerySet(mq.set, 0, marks.length * 2, mq.buf, 0); e.copyBufferToBuffer(mq.buf, 0, mq.read, 0, MQ * 8); };
  const readMarks = () => { if (!marks.length) return; const names = marks, b = mq.read; marks = []; g.timed = b.mapAsync(GPUMapMode.READ).then(() => { const t = new BigUint64Array(b.getMappedRange()); names.forEach((n, i) => { g.timing[n] = (g.timing[n] || 0) + Number(t[i * 2 + 1] - t[i * 2]) / 1e6; }); b.destroy(); }); };
  return g;
}
