import * as THREE from 'three';

/*
 * What the software renderer cannot run is shaders. Everything whose look lives in one (moving water,
 * spray, fire, stars, house fronts, the tent) is given here in the few words that renderer knows:
 * a texture, colours at the corners, a water surface, or a soft round puff.
 */
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const fr = (x) => x - Math.floor(x);

/** White water that repeats: threads running down it, broken into clots. edge: thins out to both sides. */
function foamTexture(W, H, { fine = 9, long = 3, edge = 0, lo = 0.42, hi = 0.7 }) {
  const cells = (nx, ny, seed) => { const g = Float32Array.from({ length: nx * ny }, (_, i) => fr(Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453)); return (u, v) => { const x = u * nx, y = v * ny, i = Math.floor(x), j = Math.floor(y), a = sm(0, 1, x - i), b = sm(0, 1, y - j), q = (p, r) => g[((r % ny) + ny) % ny * nx + ((p % nx) + nx) % nx]; return (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b; }; };
  const a = cells(fine, long, 1), b = cells(fine * 3, long * 2, 2), c = cells(fine * 7, long * 5, 3), d = cells(3, 3, 4), px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W, v = y / H, e = edge ? 1 - sm(0.45, 1, Math.abs(u * 2 - 1) + (b(u, v) - 0.5) * 0.7) : 1;
    const n = a(u, v) * 0.36 + b(u, v) * 0.36 + c(u, v) * 0.28, w = sm(lo, hi, n + (d(u, v) - 0.5) * 0.22 + (e - 0.8) * 0.25), k = (0.7 + 0.3 * sm(0.35, 0.75, c(u, v) * 0.6 + n * 0.4)) * 255, o = (y * W + x) * 4;
    px[o] = k * 0.965; px[o + 1] = k * 0.985; px[o + 2] = k; px[o + 3] = Math.min(1, w * (0.55 + 0.45 * n * 1.6)) * e * 255;
  }
  const t = new THREE.DataTexture(px, W, H); t.needsUpdate = true; return t;
}

const tinted = (r, g, b, o = {}) => ({ tint: [r, g, b], ...o });

/** Give every material the software renderer meets a plain description of itself (material.userData.lite). */
export function dress({ assets, atmo, hf, paths, lakes, falls, structures, camp, stars, interact, soft }) {
  dress.soft = soft;
  const load = (n) => { const t = new THREE.TextureLoader().load(`${assets}/lite/${n}.webp`); t.colorSpace = THREE.SRGBColorSpace; return t; };
  soft.maps = { herbs: load('herbs'), leaves: load('leaves'), bark: load('bark'), slab: load('slab'), wall_p: load('wall_p'), wall_b: load('wall_b'), wall_t: load('wall_t'), siding: load('siding'), roof: load('roof'), stone: load('stone'), web: foamTexture(256, 256, { fine: 12, long: 5, lo: 0.4, hi: 0.66 }), strand: foamTexture(64, 256, { fine: 5, long: 6, edge: 1, lo: 0.36, hi: 0.62 }) };
  soft.maps.herbs.userData.max = 1024;
  const L = (m, o) => { m.userData.lite = o; };
  const U = atmo.uniforms;

  // ---- water. Colours at the corners mean: red, it runs; green, how broken; blue, how fast
  const wild = (g, v) => 1 - g.attributes.normal.getY(v);
  L(paths.streamMat, { water: true, color: (g, v, o) => { o[0] = 0.25 + 0.7 * g.attributes.aRib.getX(v); o[1] = Math.min(1, wild(g, v) * 9); o[2] = Math.min(1, g.attributes.aKind.getX(v) / 20); } });   // red: how far across, green: how steep, blue: how wide
  L(paths.trailMat, { skip: true }); L(paths.roadMat, { skip: true });
  L(lakes.material, { water: true, color: (g, v, o) => { o[0] = o[1] = o[2] = 0; } });
  soft.post({ do: 'lakes', list: lakes.lakes.map((l) => [l.cx, l.cz, Math.hypot(l.maxX - l.minX, l.maxZ - l.minZ) / 2 + 40, l.level]) });
  const C = falls.cascades;
  L(C.waterMat, { map: 'strand', blend: true, foam: true, scroll: [0, -0.42], uv: (g, v, o) => { const a = g.attributes.aFlow; o[0] = a.getX(v) * 0.5 + 0.5; o[1] = a.getY(v) * 0.42 + Math.floor(a.getZ(v) / 2 + 0.1) * 17.37; },
    color: (g, v, o) => { const a = g.attributes.aFlow, z = a.getZ(v), f = z - 2 * Math.floor(z / 2 + 0.1); o[0] = o[1] = 0.95; o[2] = Math.min(1, a.getY(v)) * (0.95 - 0.12 * f); } });
  L(C.veilMat, { map: 'web', blend: true, foam: true, scroll: [0, -1.25], uv: (g, v, o) => { const a = g.attributes.aVeil; o[0] = a.getX(v) / 3.1; o[1] = a.getY(v) / 4.4; },
    color: (g, v, o) => { const a = g.attributes.aVeil; o[0] = o[1] = 0.94; o[2] = sm(0.03, 0.5, a.getZ(v)) * 0.85; } });
  L(C.poolMat, { water: true, color: (g, v, o) => { const d = g.attributes.aPool.getY(v); o[0] = 0; o[1] = 0.55 * Math.exp(-Math.max(d - 1, 0) * 0.45); o[2] = 0.3; } });
  L(C.boilMat, { water: true, color: (g, v, o) => { const b = g.attributes.aBoil, d = b.getY(v), e = sm(0, 2.2, b.getZ(v) + 0.6); o[0] = 1; o[1] = Math.exp(-Math.max(d - 0.8, 0) * 0.2) * e * sm(-1.6, -0.5, d); o[2] = 0.3 + 0.7 * Math.exp(-Math.max(d, 0) * 0.3); } });
  L(falls.mesh.material, { map: 'strand', blend: true, foam: true, scroll: [0, -0.55], uv: (g, v, o) => { const a = g.attributes.aUv; o[0] = a.getX(v); o[1] = a.getY(v) / 9; }, color: (g, v, o) => { o[0] = o[1] = 0.95; o[2] = 1; } });
  // the small unnamed falls keep a little spray at their feet
  for (const w of falls.list) if (w.mist) { const [x, y, z] = w.bottom; w.mist.userData.puffs = (put) => { const s = spray(atmo, hf, x, y + 1, z, w), t = U.uTime.value; for (let i = 0; i < 14; i++) { const q = i * 0.618, a = fr(t * (0.25 + 0.1 * fr(q * 7)) + q); put(x + (fr(q * 3.1) - 0.5) * 5 * (0.5 + a), y + a * 3, z + (fr(q * 5.7) - 0.5) * 5 * (0.5 + a), 0.8 + 2.4 * a, ...s, 0.24 * sm(0, 0.15, a) * (1 - a)); } }; }

  // ---- houses: siding with its row of windows, shingles, trim, river stone, glass
  const B = (g, v) => g.attributes.aB, house = (map, cut, k = 1.6) => { const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); L(m, { map, cut, tint: [k, k, k] }); return m; };
  const flat = (map, k, cut) => { const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }); L(m, { map, cut, tint: k.length ? k : [k, k, k] }); return m; };   // their pictures already have the paint on
  const base = { 0: new THREE.Color('#50392a'), 6: new THREE.Color('#6d6d63'), 7: new THREE.Color('#665f54') };
  const parts = [flat('wall_b', 1.15, -1), house('siding'), house('roof', -3), house(undefined, 0, 1), flat('stone', [0.385, 0.322, 0.26]), house('stone', -2, 0.12), flat('wall_p', 1.15, -1), flat('wall_t', 1.15, -1), flat('stone', [0.385, 0.322, 0.26])];
  const kind = (g, i) => { const v = i - i % 3, b = g.attributes.aB, k = b.getX(v); return k > 0.15 && k < 0.5 ? 1 : k < 0.5 ? (g.attributes.aW && Math.abs(g.attributes.aW.getY(v)) > 0.05 ? (Math.max(b.getZ(v), b.getZ(v + 1), b.getZ(v + 2)) < 0.95 ? 8 : g.attributes.aW.getY(v) < 0 ? 6 : g.attributes.color.getX(v) > g.attributes.color.getZ(v) * 2 ? 0 : 7) : 1) : k < 1.5 ? 2 : k < 2.5 ? 3 : k < 3.5 ? 4 : 5; };
  for (const m of [structures.houseMat]) L(m, { mats: parts, split: kind, color: (g, v, o) => { const c = g.attributes.color, k = kind(g, v), b = base[k], q = b ? Math.sqrt(Math.min(1, (c.getX(v) + c.getY(v)) / (b.r + b.g) / 1.15)) : 1, w = b || k === 4 || k === 8; o[0] = w ? q : Math.sqrt(c.getX(v)); o[1] = w ? q : Math.sqrt(c.getY(v)); o[2] = w ? q : Math.sqrt(c.getZ(v)); }, uv: (g, v, o) => { const b = B(g, v), k = kind(g, v); const w = k === 0 || k === 6 || k === 7; o[0] = b.getY(v) / (w ? g.attributes.aW.getX(v) : 2.4); o[1] = w ? 1 - (b.getZ(v) - 0.9) / 3.2 : 1 - b.getZ(v) / 2.4; } });
  L(paths.postMat, { far: 150 }); L(paths.ropeMat, { far: 70 });   // thinner than a pixel beyond
  if (C.stoneMat) L(C.stoneMat, {});

  // ---- the camp
  camp.group.traverse((o) => {
    const m = o.material; if (!m || m.isShaderMaterial) return; const k = m.userData.key || '';
    if (k === 'tent-fly') { L(m, tinted(0.47, 0.112, 0.02)); o.userData.skipLite = false; }
    else if (k === 'tent-inner') L(m, tinted(0.3, 0.29, 0.27));
    else if (k === 'mug') L(m, tinted(0.03, 0.075, 0.15));
  });
  const E = new THREE.Vector3(), glow = (g, f) => { g.userData.puffs = f; };
  glow(camp.fire, (put) => {
    if (!camp.fireOn) return; camp.fire.getWorldPosition(E); const t = U.uTime.value, x = soft.expo;
    for (let i = 0; i < 26; i++) { const q = i * 0.618, a = fr(t * (1.3 + 0.6 * fr(q * 7)) + q * 3), b = 1 - a, w = 0.17 * (1 - a * 0.7); put(E.x + Math.sin(q * 51 + t * 3) * w, E.y + 0.14 + a * 0.72, E.z + Math.cos(q * 37 + t * 2.3) * w, 0.13 * (0.5 + b * 0.8), 1.9, 0.62 * (0.35 + b * 0.65), 0.1 * b, -0.42 * b); }
    for (let i = 0; i < 18; i++) { const q = i * 0.618, a = fr(t * 0.42 * (0.7 + 0.6 * fr(q * 7)) + q); if (fr(q * 13 + a * 5) < 0.3) continue; put(E.x + Math.sin(q * 91 + a * 5) * 0.5 * (0.15 + a), E.y + 0.3 + a * 2.6, E.z + Math.cos(q * 57 + a * 4) * 0.5 * (0.15 + a), 0.012, 9, 3.2 * (1 - a), 0.4 * (1 - a), -1); }
    const A = U.uAmbient.value; for (let i = 0; i < 16; i++) { const q = i * 0.618, a = fr(t * 0.08 * (0.7 + 0.6 * fr(q * 7)) + q * 7), w = 1.2 * (0.12 + a), l = 0.16 * x, h = 0.05 * (1 - a) ** 4; put(E.x + Math.sin(q * 91 + a * 3) * w, E.y + 0.8 + a * 7, E.z + Math.cos(q * 57 + a * 2) * w, 0.22 + a * 1.3, A.r * l + h, A.g * l + h * 0.4, A.b * l + h * 0.1, 0.2 * sm(0, 0.12, a) * (1 - a)); }
  });
  glow(camp.steam, (put) => { if (!camp.cooking) return; camp.steam.getWorldPosition(E); const A = U.uAmbient.value, l = 0.3 * soft.expo, t = U.uTime.value; for (let i = 0; i < 10; i++) { const a = fr(t * 0.25 * (0.7 + 0.6 * fr(i * 4.3)) + i * 0.618); put(E.x + Math.sin(i * 9 + a * 3) * 0.04, E.y + 0.35 + a * 0.6, E.z + Math.cos(i * 5 + a * 2) * 0.04, 0.05 + a * 0.12, A.r * l, A.g * l, A.b * l, 0.3 * (1 - a) * sm(0, 0.15, a)); } });

  // ---- dust, splashes, needles kicked up
  interact.pMesh.userData.puffs = (put) => {
    const P = interact.pPos.array, Q = interact.pCol.array, n = interact.pMesh.geometry.instanceCount, A = U.uAmbient.value, S = U.uLightColor.value, x = soft.expo * 0.6;
    const r = (A.r + S.r * 0.4) * x, g = (A.g + S.g * 0.4) * x, b = (A.b + S.b * 0.4) * x;
    for (let i = 0; i < n; i++) put(P[i * 4], P[i * 4 + 1], P[i * 4 + 2], P[i * 4 + 3], Q[i * 4] * r, Q[i * 4 + 1] * g, Q[i * 4 + 2] * b, Q[i * 4 + 3] * 0.9);
  };

  // ---- stars above the skyline, and the moon
  const pos = stars.points.geometry.attributes.position.array, mag = stars.points.geometry.attributes.aMag.array, col = stars.points.geometry.attributes.color.array;
  const some = [...mag.keys()].sort((a, b) => mag[a] - mag[b]).slice(0, 2400), line = stars.lines.geometry.attributes.position.array, ridge = new Float32Array(128).fill(0.02), at = { x: 1e9, z: 0 };
  const skyline = (e) => {
    if (Math.hypot(e.x - at.x, e.z - at.z) < 60) return; at.x = e.x; at.z = e.z;
    for (let i = 0; i < 128; i++) { const a = i / 128 * 6.28318 - Math.PI, c = Math.cos(a), s = Math.sin(a); let m = 0; for (let d = 40; d < 32000; d *= 1.13) { const x = e.x + c * d, z = e.z + s * d; if (Math.abs(x) > hf.half - 50 || Math.abs(z) > hf.half - 50) break; m = Math.max(m, (hf.heightAt(x, z) + hf.forestAt(x, z) * 24 - e.y) / d); } ridge[i] = Math.atan(m) + 0.006; }
  };
  stars.group.userData.puffs = (put) => {
    const S = U.uStars.value, e = stars.group.position; if (S < 0.02 && U.uNight.value < 0.3) return; skyline(e);
    const M = stars.m3.elements, t = U.uTime.value, k = soft.size[0] / 960;
    const over = (x, y, z) => { if (y < 0.01) return false; const a = (Math.atan2(z, x) + Math.PI) / 6.28318 * 128, i = Math.floor(a), f = a - i; return Math.asin(y) > ridge[i & 127] * (1 - f) + ridge[(i + 1) & 127] * f; };
    if (S > 0.02) for (const i of some) {
      const X = pos[i * 3], Y = pos[i * 3 + 1], Z = pos[i * 3 + 2], y = M[1] * X + M[4] * Y + M[7] * Z; if (y < 0.01) continue;
      const x = M[0] * X + M[3] * Y + M[6] * Z, z = M[2] * X + M[5] * Y + M[8] * Z; if (!over(x, y, z)) continue;
      const m = mag[i], b = Math.min(1, 1.25 * 2.512 ** (-m * 0.52)) * S * sm(-0.02, 0.12, y) * (0.75 + 0.25 * Math.sin(t * (2 + fr(m * 13.1) * 5) + X * 400));
      put(x, y, z, -Math.min(3.4, Math.max(0.85, (1.4 + (3 - m) * 1.1) * 0.55)) * k, col[i * 3], col[i * 3 + 1], col[i * 3 + 2], b);
    }
    if (stars.lines.visible) for (let i = 0; i < line.length; i += 6) for (let j = 0; j < 14; j++) { const f = (j + 0.5) / 14, X = line[i] + (line[i + 3] - line[i]) * f, Y = line[i + 1] + (line[i + 4] - line[i + 1]) * f, Z = line[i + 2] + (line[i + 5] - line[i + 2]) * f, l = Math.hypot(X, Y, Z), y = (M[1] * X + M[4] * Y + M[7] * Z) / l, x = (M[0] * X + M[3] * Y + M[6] * Z) / l, z = (M[2] * X + M[5] * Y + M[8] * Z) / l; if (over(x, y, z)) put(x, y, z, -0.9 * k, 0.3, 0.42, 0.55, 0.45 * S); }
    const D = atmo.lightDir; if (atmo.moon && over(D.x, D.y, D.z)) { const f = soft.pxPerRad || 500; put(D.x, D.y, D.z, -0.0085 * f, 1, 0.97, 0.9, 1); put(D.x, D.y, D.z, -0.0078 * f, 1, 0.97, 0.9, 1); put(D.x, D.y, D.z, -0.06 * f, 0.16, 0.18, 0.24, 0.5); }
  };
}

// ---- how a drop of spray at a place is lit
const lit = new WeakMap();
function spray(atmo, hf, x, y, z, key, a = 0.24, s = 0.17) {
  const U = atmo.uniforms, D = atmo.lightDir, t = U.uTime.value; let e = lit.get(key);
  if (!e || t - e.t > 1.5 || t < e.t || D.dot(e.d) < 0.9999) { let v = 1; for (let d = 6; d < 4000; d *= 1.35) if (hf.heightAt(x + D.x * d, z + D.z * d) > y + D.y * d) { v = 0; break; } e = { t, v, d: D.clone() }; lit.set(key, e); }
  const A = U.uAmbient.value, S = U.uLightColor.value, k = dress.soft.expo, q = s * e.v; return [(A.r * a + S.r * q) * k, (A.g * a + S.g * q) * k, (A.b * a + S.b * q) * k];
}

/** The drops of a fall, each on its simulated path down the rock (see cascades.js). */
export function fallDrops(tex, rows, N, ad, count, it, atmo, hf) {
  const o = new THREE.Object3D(), dur = Float32Array.from({ length: rows }, (_, r) => Math.floor(tex[r * N * 4 + 3] / 10) * 0.05);
  o.userData.puffs = (put) => {
    const e = dress.soft.eye, d = Math.hypot(e.x - it.x, e.z - it.z), k = Math.min(1, 45 / Math.max(d, 1)), n = Math.min(count, Math.round(2600 * (0.35 + 0.65 * k))), t = atmo.uniforms.uTime.value; if (d > 420 || atmo.uniforms.uSeason.value > 1.5) return;
    const [r, g, b] = spray(atmo, hf, it.x + it.dir[0] * (it.run0 + 3), it.h0 - it.H * 0.4, it.z + it.dir[1] * (it.run0 + 3), o, 0.3, 0.2), big = d < 60 ? 1.25 : 1.25 + (d - 60) * 0.012;
    for (let i = 0; i < n; i++) {
      const row = ad[i * 4], s = fr(t / dur[row] + ad[i * 4 + 1]), x = s * (N - 1), j = Math.min(N - 2, Math.floor(x)), f = x - j, A = (row * N + j) * 4, q = ad[i * 4 + 3], w = tex[A + 3] * 0.1, br = w - Math.floor(w), h = 0.25 + 0.5 * br, v = 0.62 + 0.5 * fr(q * 57.3);
      put(tex[A] + (tex[A + 4] - tex[A]) * f + (fr(q * 7.13) - 0.5) * h, tex[A + 1] + (tex[A + 5] - tex[A + 1]) * f + (fr(q * 13.7) - 0.5) * h * 0.7, tex[A + 2] + (tex[A + 6] - tex[A + 2]) * f + (fr(q * 29.1) - 0.5) * h, ad[i * 4 + 2] * (0.8 + 0.9 * br) * big, r * v, g * v, b * v, 0.62 * sm(0, 0.04, s) * (1 - sm(0.93, 1, s)));
    }
  };
  return o;
}
/** Clouds of spray climbing off the boil. */
export function fallSpray(from, drift, puff, n, it, atmo, hf) {
  const o = new THREE.Object3D();
  o.userData.puffs = (put) => {
    if (atmo.uniforms.uSeason.value > 1.5) return; const t0 = atmo.uniforms.uTime.value, c = spray(atmo, hf, it.bottom[0], it.bottomH + 4, it.bottom[2], o, 0.28, 0.17), eye = dress.soft.eye;
    for (let i = 0; i < n; i++) { const p = i * 4, q = i * 3, t = fr(t0 * puff[p + 2] + puff[p]), e = 1 - (1 - t) * (1 - t), x = from[q] + drift[q] * t, y = from[q + 1] + puff[p + 3] * (e - 0.25 * t * t), z = from[q + 2] + drift[q + 2] * t; put(x, y, z, puff[p + 1] * (0.5 + 1.3 * t), ...c, 0.34 * sm(0, 0.16, t) * (1 - t) * (1 - t) * sm(1, 5, Math.hypot(eye.x - x, eye.y - y, eye.z - z))); }
  };
  return o;
}
