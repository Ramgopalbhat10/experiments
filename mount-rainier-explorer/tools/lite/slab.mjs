// The gorge walls' scanned slab, cut down to what the no-GPU renderer can draw by the hundred.
//   node tools/lite/slab.mjs <node_modules with three and meshoptimizer> <out dir>
import fs from 'fs'; import path from 'path'; import { pathToFileURL } from 'url';
const ROOT = path.resolve(import.meta.dirname, '../..'), [, , NM, OUT] = process.argv, imp = (p) => import(pathToFileURL(path.join(NM, p)).href);
globalThis.self = globalThis;
const THREE = await imp('three/build/three.module.js'), { MeshoptDecoder } = await imp('three/examples/jsm/libs/meshopt_decoder.module.js'), { MeshoptSimplifier: M } = await imp('meshoptimizer/meshopt_simplifier.js'); await MeshoptDecoder.ready; await M.ready;
const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/models/cliffs.json'))), bin = Buffer.from(j.buffers[0].uri.split(',')[1], 'base64');
const node = j.nodes.find((n) => n.extras?.asset === 'namaqualand_cliff_02' && n.extras.lod === 1) || j.nodes.find((n) => 'mesh' in n && n.extras?.lod === 1), prim = j.meshes[node.mesh].primitives[0];
const T = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }, C = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const read = (i) => {
  const a = j.accessors[i], v = j.bufferViews[a.bufferView], x = v.extensions?.EXT_meshopt_compression, st = x ? x.byteStride : v.byteStride || C[a.type] * T[a.componentType].BYTES_PER_ELEMENT, out = new Uint8Array((x ? x.count : a.count) * st);
  if (x) MeshoptDecoder.decodeGltfBuffer(out, x.count, x.byteStride, bin.subarray(x.byteOffset || 0, (x.byteOffset || 0) + x.byteLength), x.mode, x.filter); else out.set(bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + out.length));
  const n = C[a.type], K = T[a.componentType], q = new Float32Array(a.count * n), dv = new K(out.buffer), e = K.BYTES_PER_ELEMENT, m = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] : 1;
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) q[k * n + c] = dv[((a.byteOffset || 0) + k * st) / e + c] / m;
  return q;
};
const load = (node) => {
  const prim = j.meshes[node.mesh].primitives[0];
const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(read(prim.attributes.POSITION), 3)); g.setAttribute('normal', new THREE.BufferAttribute(read(prim.attributes.NORMAL), 3)); g.setAttribute('uv', new THREE.BufferAttribute(read(prim.attributes.TEXCOORD_0), 2)); g.setIndex([...read(prim.indices)]);
const mat = new THREE.Matrix4().compose(new THREE.Vector3(...(node.translation || [0, 0, 0])), new THREE.Quaternion(...(node.rotation || [0, 0, 0, 1])), new THREE.Vector3(...(node.scale || [1, 1, 1]))); g.applyMatrix4(mat);
const tt = prim.material !== undefined && j.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorTexture?.extensions?.KHR_texture_transform; if (tt) { const u = g.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * tt.scale[0] + tt.offset[0], u.getY(i) * tt.scale[1] + tt.offset[1]); }
  return g;
};
const g = load(node);
const src = fs.readFileSync(path.join(ROOT, 'src/world/cascades.js'), 'utf8').match(/function trimScan\(g\) \{[\s\S]*?\n\}\n/)[0], trim = new Function('THREE', src + 'return trimScan')(THREE), t = trim(g);
const P = t.attributes.position.array, U = t.attributes.uv.array, N = t.attributes.normal.array, attr = new Float32Array(P.length / 3 * 5); for (let i = 0; i < P.length / 3; i++) attr.set([N[i * 3], N[i * 3 + 1], N[i * 3 + 2], U[i * 2], U[i * 2 + 1]], i * 5);
// seen square on: where each point of the scan lands on a picture of it, and (for slab.py, from the finest scan) what that picture shows
const mean = [0, 0, 0]; for (let i = 0; i < N.length; i++) mean[i % 3] += N[i]; { const l = Math.hypot(...mean); for (let k = 0; k < 3; k++) mean[k] /= l; }
const nrm = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); }, cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], R = nrm(cr([0, 1, 0], mean)), Q = cr(mean, R), dt = (P, i, a) => P[i] * a[0] + P[i + 1] * a[1] + P[i + 2] * a[2];
let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i < P.length; i += 3) { const x = dt(P, i, R), y = dt(P, i, Q); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
for (let i = 0; i < P.length / 3; i++) { U[i * 2] = (dt(P, i * 3, R) - x0) / (x1 - x0); U[i * 2 + 1] = (y1 - dt(P, i * 3, Q)) / (y1 - y0); }
{
  const fine = load(j.nodes.find((n) => n.extras?.asset === 'namaqualand_cliff_02' && n.extras.lod === 0) || node), p = fine.attributes.position.array, n = fine.attributes.normal.array, u = fine.attributes.uv.array, I = fine.index.array, W = 768, H = 576, B = new Float32Array(W * H * 6).fill(-1e9);
  for (let q = 0; q < I.length; q += 3) {
    const v = [I[q], I[q + 1], I[q + 2]], X = v.map((i) => (dt(p, i * 3, R) - x0) / (x1 - x0) * W), Y = v.map((i) => (y1 - dt(p, i * 3, Q)) / (y1 - y0) * H), D = v.map((i) => dt(p, i * 3, mean)), ar = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]); if (!ar) continue;
    for (let y = Math.max(0, Math.floor(Math.min(...Y))); y <= Math.min(H - 1, Math.max(...Y)); y++) for (let x = Math.max(0, Math.floor(Math.min(...X))); x <= Math.min(W - 1, Math.max(...X)); x++) {
      const b = ((x + 0.5 - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (y + 0.5 - Y[0])) / ar, c = ((X[1] - X[0]) * (y + 0.5 - Y[0]) - (x + 0.5 - X[0]) * (Y[1] - Y[0])) / ar, a = 1 - b - c; if (a < -1e-3 || b < -1e-3 || c < -1e-3) continue;
      const d = a * D[0] + b * D[1] + c * D[2], o = (y * W + x) * 6; if (d <= B[o + 5]) continue; const f = (A, s, k) => a * A[v[0] * s + k] + b * A[v[1] * s + k] + c * A[v[2] * s + k], m = [f(n, 3, 0), f(n, 3, 1), f(n, 3, 2)];
      B.set([f(u, 2, 0), f(u, 2, 1), dt(m, 0, R), dt(m, 0, Q), dt(m, 0, mean), d], o);
    }
  }
  fs.writeFileSync(path.join(OUT, 'slab.raw'), Buffer.from(B.buffer));
}
const out = [];
for (const want of [560, 230, 90]) {
  const [ix] = M.simplifyWithAttributes(new Uint32Array(t.index.array), P, 3, attr, 5, [0.05, 0.05, 0.05, 0, 0], null, want * 3, 1, ['Permissive', 'Prune']), map = new Map(), o = { p: [], n: [], u: [], i: [] };
  for (const v of ix) { if (!map.has(v)) { map.set(v, map.size); for (let k = 0; k < 3; k++) { o.p.push(+P[v * 3 + k].toFixed(3)); o.n.push(+N[v * 3 + k].toFixed(2)); } o.u.push(+U[v * 2].toFixed(4), +U[v * 2 + 1].toFixed(4)); } o.i.push(map.get(v)); }
  out.push(o); console.log(t.index.count / 3, '->', o.i.length / 3, 'triangles', o.p.length / 3, 'points');
}
fs.writeFileSync(path.join(OUT, 'slab.json'), JSON.stringify({ size: node.extras.size, lods: out }));
