import * as THREE from 'three';
/*
 * Sculpted shapes (sculpt.js) baked by tools/shapes.mjs, so that no start has to sculpt them again. A pack is gzip of:
 * number of shapes, then for each its vertices, indices, scale and whether it has colours, positions (16 bit, the steps
 * from one vertex to the next), indices (likewise), normals and colours (8 bit).
 */
export async function loadShapes(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const b = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), out = [], n = new Uint32Array(b, 0, 1)[0];
  for (let k = 0, o = 4; k < n; k++) {
    const [nv, ni, scale, col] = new Uint32Array(b, o, 4); o += 16;
    const p = new Int16Array(b, o, nv * 3), P = new Float32Array(nv * 3); o += nv * 6 + 3 & ~3; { const c = [0, 0, 0]; for (let i = 0; i < p.length; i++) P[i] = (c[i % 3] += p[i]) / scale; }
    const d = new Int16Array(b, o, ni), I = new Uint16Array(ni); o += ni * 2 + 3 & ~3; { let c = 0; for (let i = 0; i < ni; i++) I[i] = c = c + d[i] & 65535; }
    const bytes = (T, k) => { const q = new T(b, o, nv * 3), a = new Float32Array(nv * 3); o += nv * 3 + 3 & ~3; for (let i = 0; i < a.length; i++) a[i] = q[i] / k; return new THREE.BufferAttribute(a, 3); };
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', bytes(Int8Array, 127)); g.setAttribute('aBind', new THREE.BufferAttribute(P.slice(), 3)); if (col) g.setAttribute('color', bytes(Uint8Array, 255));
    g.setIndex(new THREE.BufferAttribute(I, 1)); out.push(g);
  }
  return out;
}
