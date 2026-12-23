window.__bake = async (only) => {
  const R = __rainier, T = __cine.THREE, hf = R.hf, r = R.renderer;
  const put = (n, a) => fetch('/' + n, { method: 'POST', body: a });
  if (only === 'clouds') return cloudNoise(R, T, put);
  if (only) { const o = {}; await sprites(R, T, o, put); await put('sprites.json', JSON.stringify(o.sprites)); return; }
  await put('height.f32', hf.heights); await put('relief.u8', hf.detail); await put('cover.u8', hf.cover); await put('flags.u8', hf.flags);
  await put('trail.u8', R.paths.trailTex.image.data);
  const info = { half: hf.half, cell: hf.cell, res: hf.res, dRes: hf.dRes, trees: {} };
  const read = (tex) => {
    // the atlases are render targets: draw them into a plain one and read that back
    const w = tex.image.width, h = tex.image.height, rt = new T.WebGLRenderTarget(w, h), px = new Uint8Array(w * h * 4);
    const m = new T.Mesh(new T.PlaneGeometry(2, 2), new T.RawShaderMaterial({ glslVersion: T.GLSL3, uniforms: { t: { value: tex } }, vertexShader: 'in vec3 position; void main(){ gl_Position = vec4(position, 1.0); }',
      fragmentShader: 'precision highp float; uniform highp sampler2D t; out vec4 o; void main(){ o = texelFetch(t, ivec2(gl_FragCoord.xy), 0); }', depthTest: false, blending: T.NoBlending }));
    m.frustumCulled = false; const s = new T.Scene(); s.add(m);
    r.setRenderTarget(rt); r.render(s, new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)); r.readRenderTargetPixels(rt, 0, 0, w, h, px); r.setRenderTarget(null);
    return px;
  };
  for (const [k, K] of Object.entries(R.vegetation.kinds)) {
    const o = K.far.views;
    info.trees[k] = { R: o.R, H: o.H, size: o.size };
    await put(`tree_${k}_c.rgba`, read(o.color)); await put(`tree_${k}_n.rgba`, read(o.normal));
  }
  await sprites(R, T, info, put); await cloudNoise(R, T, put);
  await put('info.json', JSON.stringify(info));
};
// Every plant and rock, seen from around and above, drawn with the game's own shaders: colour without light, and normals.
async function sprites(R, T, info, put) {
  const r = R.renderer, V = R.vegetation, M = R.meadow, U = V.understory, F = R.flowers, S = V.pools.scanned, u = R.atmo.uniforms, ELS = [0, 30, 62];
  const wood = [11990, 700, 9583], open = [-1333, 1660, 5996], out = [];
  const add = (name, geo, mat, cw, ch, az, at, o = {}) => { if (geo) out.push({ name, geo, mat, cw, ch, az, at, ...o }); };
  add('maple', V.pools.decid.geometry, V.pools.decid.material, 160, 192, 8, wood); add('bush0', V.pools.shrub[0].geometry, V.pools.shrub[0].material, 112, 96, 4, open); add('bush1', V.pools.shrub[1].geometry, V.pools.shrub[1].material, 128, 112, 4, wood);
  add('snag', V.pools.snag.geometry, V.pools.snag.material, 64, 192, 4, open); add('tuft', V.pools.grass.geometry, V.pools.grass.material, 96, 72, 4, open); add('bloom', V.pools.flower.geometry, V.pools.flower.material, 64, 64, 4, open);
  S.rock.forEach((fam, f) => fam.forEach((v, i) => add(`rock${f}_${i}`, v.lod[Math.min(1, v.lod.length - 1)].geometry, v.lod[0].material, 128, 96, 6, f === 1 ? wood : open, { size: v.size })));
  S.stump.forEach((v, i) => add(`stump${i}`, v.lod[0].geometry, v.lod[0].material, 96, 96, 6, wood, { size: v.size })); S.branch.forEach((v, i) => add(`branch${i}`, v.lod[0].geometry, v.lod[0].material, 96, 64, 6, wood, { size: v.size })); S.log.forEach((v, i) => add(`log${i}`, v.lod[0].geometry, v.lod[0].material, 192, 48, 8, wood, { size: v.size }));
  ['shrub', 'heath', 'grass'].forEach((n, i) => { const q = i === 2 ? [128, 80] : [128, 96]; add(`near_${n}`, M.near.kinds[i].geo, M.near.kinds[i].mat, ...q, 8, open); add(`mid_${n}`, M.mid.kinds[i].geo, M.mid.kinds[i].mat, 96, 64, 4, open); });
  add('leafy_shrub', M.leafy.kinds[0].geo, M.leafy.kinds[0].mat, 160, 128, 6, open); add('leafy_heath', M.leafy.kinds[1].geo, M.leafy.kinds[1].mat, 160, 96, 6, open);
  F.near.kinds.forEach((k, i) => add(`flower${i}`, k.geo, k.mat, 64, 80, 4, open)); F.far.kinds.forEach((k, i) => add(`fleck${i}`, k.geo, k.mat, 48, 32, 4, open));
  [0, 1].forEach((i) => add(`fern${i}`, U.ferns.kinds[i].geo, U.ferns.kinds[i].mat, 192, 128, 6, wood)); ['sorrel', 'herb', 'sprig'].forEach((n, i) => add(n, U.low.kinds[i].geo, U.low.kinds[i].mat, 112, 72, 4, wood));
  U.cobbles.kinds.forEach((k, i) => add(`cobble${i}`, k.geo, k.mat, 64, 48, 4, wood, { tint: [1, 0.2, 0.3] }));
  info.sprites = {}; const SS = 3, keep = [M.reachN, M.reachM, F.reachN, F.reachF, U.reachF, U.reachH, U.reachS, U.reachB].map((v) => [v, v.value.clone()]), q0 = u.uSeason.value;
  for (const [v] of keep) v.value.set(0, 1e6, 0.99);
  for (const season of ['autumn']) for (const o of out) {
    const g = o.geo, p = g.attributes.position; let R0 = 0, sx = 0, sz = 0, y0 = 1e9, y1 = -1e9; const idx = g.index; const n = idx ? idx.count : p.count;
    const rs = []; for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 60000))) { const j = idx ? idx.getX(i) : i, x = p.getX(j), y = p.getY(j), z = p.getZ(j); if (!(Math.abs(x) < 1e4)) continue; rs.push(Math.hypot(x, z)); y0 = Math.min(y0, y); y1 = Math.max(y1, y); sx = Math.max(sx, Math.abs(x)); sz = Math.max(sz, Math.abs(z)); }
    rs.sort((a, b) => a - b); R0 = rs[Math.floor(rs.length * 0.999)] * 1.02; y1 += 0.02 * (y1 - y0); const H = y1 - y0, W = o.cw * o.az, HH = o.ch * 3, planes = [];
    const list = Array.isArray(o.mat) ? o.mat : [o.mat];
    for (const pass of ['color', 'normal']) {
      const mats = list.map((m) => { const c = m.clone(); c.onBeforeCompile = (s, rr) => { m.onBeforeCompile(s, rr); s.fragmentShader = s.fragmentShader.replace(/\}\s*$/, pass === 'color' ? ' gl_FragColor = vec4(sqrt(clamp(diffuseColor.rgb, 0.0, 1.0)), 1.0); }' : ' { vec3 q_ = normalize((vec4(normalize(normal), 0.0) * viewMatrix).xyz); gl_FragColor = vec4(q_ * 0.5 + 0.5, 1.0); } }'); }; const kk = m.customProgramCacheKey(); c.customProgramCacheKey = () => `${kk}-bake-${pass}`; c.userData = m.userData; return c; });
      const mesh = new T.InstancedMesh(g, Array.isArray(o.mat) ? mats : mats[0], 1); mesh.setMatrixAt(0, new T.Matrix4().makeTranslation(...o.at)); mesh.setColorAt(0, new T.Color(...(o.tint || [1, 1, 1]))); mesh.frustumCulled = false;
      const sc = new T.Scene(); sc.add(mesh, new T.AmbientLight(0xffffff, 1), new T.DirectionalLight(0xffffff, 1)); u.uFocus.value.set(...o.at);
      const rt = new T.WebGLRenderTarget(o.cw * SS, o.ch * SS, { type: T.UnsignedByteType }), px = new Uint8Array(o.cw * SS * o.ch * SS * 4), img = new Uint8Array(W * HH * 4), pc = r.getClearColor(new T.Color()), pa = r.getClearAlpha();
      for (let e = 0; e < 3; e++) { const el = ELS[e] * Math.PI / 180, hh = (H * Math.cos(el) + 2 * R0 * Math.sin(el)) / 2, cam = new T.OrthographicCamera(-R0, R0, hh, -hh, 0.01, 4000); cam.up.set(0, 1, 0);
        for (let k = 0; k < o.az; k++) { const a = k / o.az * Math.PI * 2, D = Math.max(12, R0 * 4 + H * 2); cam.position.set(o.at[0] + Math.sin(a) * Math.cos(el) * D, o.at[1] + y0 + H / 2 + Math.sin(el) * D, o.at[2] + Math.cos(a) * Math.cos(el) * D); cam.lookAt(o.at[0], o.at[1] + y0 + H / 2, o.at[2]); cam.updateMatrixWorld();
          r.setRenderTarget(rt); r.setClearColor(0, 0); r.clear(); r.render(sc, cam); r.readRenderTargetPixels(rt, 0, 0, o.cw * SS, o.ch * SS, px);
          for (let y = 0; y < o.ch; y++) for (let x = 0; x < o.cw; x++) { let c0 = 0, c1 = 0, c2 = 0, al = 0; for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) { const q = (((o.ch - 1 - y) * SS + j) * o.cw * SS + x * SS + i) * 4; if (px[q + 3] > 100) { c0 += px[q]; c1 += px[q + 1]; c2 += px[q + 2]; al++; } } const t = ((e * o.ch + y) * W + k * o.cw + x) * 4; if (al) { img[t] = c0 / al; img[t + 1] = c1 / al; img[t + 2] = c2 / al; img[t + 3] = al / (SS * SS) * 255; } }
        } }
      r.setRenderTarget(null); r.setClearColor(pc, pa); rt.dispose(); mats.forEach((m) => m.dispose()); mesh.dispose(); planes.push(img);
    }
    info.sprites[o.name] = { size: o.size || [sx * 2, H, sz * 2], R: R0, H, y0, cw: o.cw, ch: o.ch, az: o.az }; await put(`sp_${o.name}_c.rgba`, planes[0]); await put(`sp_${o.name}_n.rgba`, planes[1]);
  }
  for (const [v, k] of keep) v.value.copy(k);
}

// The clouds' tileable noise and weather map, as bytes.
async function cloudNoise(R, T, put) {
  const V = R.vclouds, r = R.renderer, u = V.mat?.uniforms || V.uniforms;
  for (const [n, N, tex, ex] of [['shape', 64, V.shapeRT.texture, 'clamp((a.r - low(a.gba) + 1.0) / (2.0 - low(a.gba)), 0.0, 1.0)'], ['detail', 32, V.detailRT.texture, 'low(a.rgb)']]) {
    const rt = new T.WebGLRenderTarget(N, N), out = new Uint8Array(N * N * N), px = new Uint8Array(N * N * 4), z = { value: 0 };
    const m = new T.Mesh(new T.PlaneGeometry(2, 2), new T.RawShaderMaterial({ glslVersion: T.GLSL3, uniforms: { t: { value: tex }, z }, vertexShader: 'in vec3 position; void main(){ gl_Position = vec4(position, 1.0); }',
      fragmentShader: `precision highp float; precision highp sampler3D; uniform sampler3D t; uniform float z; out vec4 o; float low(vec3 q) { return dot(q, vec3(0.625, 0.25, 0.125)); } void main(){ vec4 a = texelFetch(t, ivec3(gl_FragCoord.xy, int(z)), 0); o = vec4(${ex}, a.gba); }`, depthTest: false, blending: T.NoBlending }));
    m.frustumCulled = false; const s = new T.Scene(); s.add(m);
    for (let k = 0; k < N; k++) { z.value = k; r.setRenderTarget(rt); r.render(s, new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)); r.readRenderTargetPixels(rt, 0, 0, N, N, px); for (let i = 0; i < N * N; i++) out[k * N * N + i] = px[i * 4]; }
    r.setRenderTarget(null); await put(n + '.u8', out);
  }
  const d = V.weather.image.data, o = new Uint8Array(d.length / 2); for (let i = 0; i < d.length / 4; i++) { o[i * 2] = d[i * 4]; o[i * 2 + 1] = d[i * 4 + 1]; } await put('weather.u8', o);
}
