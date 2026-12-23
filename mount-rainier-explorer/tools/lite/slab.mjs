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
const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(read(prim.attributes.POSITION), 3)); g.setAttribute('normal', new THREE.BufferAttribute(read(prim.attributes.NORMAL), 3)); g.setAttribute('uv', new THREE.BufferAttribute(read(prim.attributes.TEXCOORD_0), 2)); g.setIndex([...read(prim.indices)]);
const mat = new THREE.Matrix4().compose(new THREE.Vector3(...(node.translation || [0, 0, 0])), new THREE.Quaternion(...(node.rotation || [0, 0, 0, 1])), new THREE.Vector3(...(node.scale || [1, 1, 1]))); g.applyMatrix4(mat);
const tt = prim.material !== undefined && j.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorTexture?.extensions?.KHR_texture_transform; if (tt) { const u = g.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * tt.scale[0] + tt.offset[0], u.getY(i) * tt.scale[1] + tt.offset[1]); }
const src = fs.readFileSync(path.join(ROOT, 'src/world/cascades.js'), 'utf8').match(/function trimScan\(g\) \{[\s\S]*?\n\}\n/)[0], trim = new Function('THREE', src + 'return trimScan')(THREE), t = trim(g);
const P = t.attributes.position.array, U = t.attributes.uv.array, N = t.attributes.normal.array, attr = new Float32Array(P.length / 3 * 5); for (let i = 0; i < P.length / 3; i++) attr.set([N[i * 3], N[i * 3 + 1], N[i * 3 + 2], U[i * 2], U[i * 2 + 1]], i * 5);
const out = [];
for (const want of [560, 230, 90]) {
  const [ix] = M.simplifyWithAttributes(new Uint32Array(t.index.array), P, 3, attr, 5, [0.02, 0.02, 0.02, 0.1, 0.1], null, want * 3, 1, ['Permissive', 'Prune']), map = new Map(), o = { p: [], n: [], u: [], i: [] };
  for (const v of ix) { if (!map.has(v)) { map.set(v, map.size); for (let k = 0; k < 3; k++) { o.p.push(+P[v * 3 + k].toFixed(3)); o.n.push(+N[v * 3 + k].toFixed(2)); } o.u.push(+U[v * 2].toFixed(4), +U[v * 2 + 1].toFixed(4)); } o.i.push(map.get(v)); }
  out.push(o); console.log(t.index.count / 3, '->', o.i.length / 3, 'triangles', o.p.length / 3, 'points');
}
fs.writeFileSync(path.join(OUT, 'slab.json'), JSON.stringify({ size: node.extras.size, lods: out }));
