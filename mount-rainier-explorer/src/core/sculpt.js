import * as THREE from 'three';
import { clamp } from './noise.js';

/*
 * Small organic shapes (the hiker, hands) described as signed distance fields and
 * turned into smooth meshes when the game loads.
 */

// --- distance fields -------------------------------------------------------------
export const mix = (a, b, t) => a + (b - a) * t;
export const smin = (a, b, k) => { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return mix(b, a, h) - k * h * (1 - h); };
export const smax = (a, b, k) => -smin(-a, -b, k);
/** A limb from a to b whose radius runs from ra to rb; `flat` squeezes it front to back. */
export const limbSdf = (x, y, z, a, b, ra, rb, flat = 1) => {
  const px = x - a[0], py = y - a[1], pz = (z - a[2]) / flat, bx = b[0] - a[0], by = b[1] - a[1], bz = (b[2] - a[2]) / flat;
  const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return (Math.hypot(px - bx * t, py - by * t, pz - bz * t) - mix(ra, rb, t)) * Math.min(1, flat + 0.1);
};
export const ball = (x, y, z, c, r) => { const k0 = Math.hypot((x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]); return (k0 - 1) * Math.min(...r); };
export const slab = (x, y, z, c, h, r) => {
  const qx = Math.abs(x - c[0]) - h[0] + r, qy = Math.abs(y - c[1]) - h[1] + r, qz = Math.abs(z - c[2]) - h[2] + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
};

/** Surface nets: one vertex per crossed cell, pulled onto the surface; normals from the field. */
export function sculpt(f, lo, hi, step) {
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / step) + 1), [nx, ny, nz] = n, V = new Float32Array(nx * ny * nz);
  for (let k = 0, o = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, o++) V[o] = f(lo[0] + i * step, lo[1] + j * step, lo[2] + k * step);
  const id = new Int32Array(nx * ny * nz).fill(-1), P = [], N = [], I = [], at = (i, j, k) => k * nx * ny + j * nx + i;
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, c = 0;
    for (let e = 0; e < 12; e++) {
      const ax = e >> 2, u = e & 1, v = (e >> 1) & 1, a = [0, 0, 0], b = [0, 0, 0];
      a[(ax + 1) % 3] = b[(ax + 1) % 3] = u; a[(ax + 2) % 3] = b[(ax + 2) % 3] = v; b[ax] = 1;
      const va = V[at(i + a[0], j + a[1], k + a[2])], vb = V[at(i + b[0], j + b[1], k + b[2])];
      if ((va < 0) === (vb < 0)) continue;
      const t = va / (va - vb); sx += a[0] + (b[0] - a[0]) * t; sy += a[1] + (b[1] - a[1]) * t; sz += a[2] + (b[2] - a[2]) * t; c++;
    }
    if (!c) continue;
    const x = lo[0] + (i + sx / c) * step, y = lo[1] + (j + sy / c) * step, z = lo[2] + (k + sz / c) * step, h = step * 0.5;
    id[at(i, j, k)] = P.length / 3;
    P.push(x, y, z);
    const gx = f(x + h, y, z) - f(x - h, y, z), gy = f(x, y + h, z) - f(x, y - h, z), gz = f(x, y, z + h) - f(x, y, z - h), l = Math.hypot(gx, gy, gz) || 1;
    N.push(gx / l, gy / l, gz / l);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = V[at(i, j, k)] < 0;
    const face = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) I.push(a, c, b, a, d, c); else I.push(a, b, c, a, c, d); };
    if (s !== (V[at(i + 1, j, k)] < 0)) face(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
    if (s !== (V[at(i, j + 1, k)] < 0)) face(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s);
    if (s !== (V[at(i, j, k + 1)] < 0)) face(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aBind', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  return g;
}
