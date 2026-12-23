import * as THREE from 'three';
import { smin, smax, limbSdf, slab, sculpt } from '../src/core/sculpt.js';
import { fbm, smoothstep } from '../src/core/noise.js';

// The hiker's hands as seen in first person; tools/shapes.mjs bakes them into assets/hands.pack.
/** A gripping hand in a jacket sleeve; side = 1 right, -1 left. */
export function hand(side) {
  const g = [];
  const knuckles = [], tips = [], seg = [];
  for (let i = 0; i < 4; i++) {
    const x = -0.029 + i * 0.0192, len = [0.9, 1.06, 1, 0.82][side > 0 ? i : i], y = 0.043 - Math.abs(i - 1.4) * 0.004;
    const A = [x, y, 0.004], B = [x * 0.97, y + 0.017, -0.031 * len], C = [x * 0.93, y + 0.017 + 0.024 * len, -0.034 * len], D = [x * 0.9, y + 0.017 + 0.041 * len, -0.022 * len];
    seg.push([A, B, 0.0102, 0.0092], [B, C, 0.0092, 0.0083], [C, D, 0.0083, 0.0068]);
    knuckles.push(A, B, C); tips.push(D);
  }
  const T0 = [0.03, -0.022, 0.006], T1 = [0.047, 0.004, 0.012], T2 = [0.034, 0.03, 0.022], T3 = [0.017, 0.043, 0.024];
  const flesh = (x0, y, z) => {
    const x = x0 * side;
    let d = slab(x, y, z, [0, 0.002, 0], [0.041, 0.05, 0.0165], 0.015);
    d = smin(d, limbSdf(x, y, z, [0.022, -0.03, 0.004], [0.036, -0.004, 0.009], 0.018, 0.014), 0.014);   // heel of the thumb
    d = smin(d, limbSdf(x, y, z, [0, -0.045, -0.001], [0, -0.16, -0.002], 0.0255, 0.029, 0.78), 0.028);
    let f = 1;
    for (const [A, B, ra, rb] of seg) f = Math.min(f, limbSdf(x, y, z, A, B, ra, rb));
    d = smin(d, f, 0.0075);
    for (const [A, B, ra, rb] of [[T0, T1, 0.0145, 0.0118], [T1, T2, 0.0118, 0.0102], [T2, T3, 0.0102, 0.0078]]) d = smin(d, limbSdf(x, y, z, A, B, ra, rb), 0.006);
    // knuckle pads and the tendons running back from them
    for (const K of knuckles) d -= 0.0011 * Math.exp(-(((x - K[0]) ** 2 + (y - K[1]) ** 2 + (z - K[2]) ** 2) / 0.00006));
    return d + (fbm(x0 * 90, y * 70 + z * 80, 2) - 0.4) * 0.0012;
  };
  const near = (x, y, z, L, r) => { let m = 9; for (const K of L) m = Math.min(m, Math.hypot(x - K[0], y - K[1], z - K[2])); return Math.exp(-((m / r) ** 2)); };
  const tint = (geo, f) => { const P = geo.attributes.position, c = new Float32Array(P.count * 3), k = new THREE.Color(); for (let i = 0; i < P.count; i++) { f(k, P.getX(i), P.getY(i), P.getZ(i)); k.toArray(c, i * 3); } geo.setAttribute('color', new THREE.BufferAttribute(c, 3)); return geo; };
  const skin = new THREE.Color('#bd8766'), flush = new THREE.Color('#a9604a'), pale = new THREE.Color('#d3a184');
  g.push(tint(sculpt(flesh, [-0.075, -0.17, -0.06], [0.075, 0.13, 0.05], 0.0042), (k, x0, y, z) => {
    const x = x0 * side;
    k.copy(skin).lerp(flush, 0.5 * near(x, y, z, knuckles, 0.009) + 0.3 * near(x, y, z, [...tips, T3], 0.012)).lerp(pale, 0.35 * near(x, y, z, tips, 0.005)).multiplyScalar(0.86 + 0.3 * fbm(x0 * 60 + 3, y * 60 + z * 40, 3));
  }));
  // softshell sleeve, creased where it bunches at the wrist
  const cloth = (x, y, z) => {
    let d = limbSdf(x, y, z, [0, -0.105, 0], [0, -0.42, -0.004], 0.04, 0.053, 0.9);
    d += 0.0035 * Math.sin(y * 150 + 6 * fbm(x * 30, z * 30 + y * 9, 2)) * smoothstep(-0.3, -0.12, y) + (fbm(x * 26, y * 18 + z * 22, 3) - 0.45) * 0.009;
    d -= 0.0025 * smoothstep(-0.118, -0.112, y);
    return smax(smax(d, y + 0.092, 0.003), -limbSdf(x, y, z, [0, -0.06, 0], [0, -0.13, 0], 0.036, 0.034, 0.9), 0.003);
  };
  const shell = new THREE.Color('#3f4a51'), worn = new THREE.Color('#5d6a72');
  g.push(tint(sculpt(cloth, [-0.07, -0.44, -0.065], [0.07, -0.08, 0.065], 0.0062), (k, x, y, z) => k.copy(shell).lerp(worn, 0.5 * fbm(x * 40, y * 30 + z * 34, 3)).multiplyScalar(0.8 + 0.35 * fbm(x * 160, y * 160 + z * 120, 2) - (y > -0.112 ? 0.12 : 0))));
  return g;
}

