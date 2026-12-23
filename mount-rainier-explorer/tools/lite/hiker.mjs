// The hiker's garments, sculpted as the game does and thinned out for the no-GPU renderer, which poses them on the CPU.
//   node tools/lite/hiker.mjs <node_modules with three and meshoptimizer> <out dir>
import fs from 'fs'; import path from 'path'; import { pathToFileURL } from 'url'; import { registerHooks } from 'module';
const ROOT = path.resolve(import.meta.dirname, '../..'), [, , NM, OUT] = process.argv, at = (p) => pathToFileURL(path.resolve(NM, p)).href;
registerHooks({ resolve(s, c, next) {
  if (s === 'three') return { url: at('three/build/three.module.js'), shortCircuit: true, format: 'module' };
  if (s.endsWith('/materials.js')) return { url: 'data:text/javascript,export const lambert=()=>({})', shortCircuit: true, format: 'module' };
  return next(s, c);
}, load(u, c, next) { return next(u, u.startsWith('file:') && u.includes('/src/') ? { ...c, format: 'module' } : c); } });
const THREE = await import('three'), { MeshoptSimplifier: M } = await import(at('meshoptimizer/meshopt_simplifier.js')); await M.ready;
const { Character } = await import(pathToFileURL(path.join(ROOT, 'src/player/character.js')).href), h = new Character(null), bits = [];
const S = 20000; let tris = 0, all = 0; const count = h.root.children.filter((o) => o.isSkinnedMesh); bits.push(new Uint32Array([count.length]));
for (const m of count) {
  const g = m.geometry; if (!g.attributes.normal) g.computeVertexNormals(); const P = g.attributes.position.array, N = g.attributes.normal.array, ix = g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: P.length / 3 }, (_, i) => i);
  const scale = M.getScale(P, 3), [out] = M.simplifyWithAttributes(ix, P, 3, N, 3, [0.004 / scale, 0.004 / scale, 0.004 / scale], null, 60 * 3, 0.0028 / scale, ['Permissive', 'Prune']), map = new Map(), p = [], n = [], q = [];
  for (const v of out) { if (!map.has(v)) { map.set(v, map.size); for (let k = 0; k < 3; k++) { p.push(Math.round(P[v * 3 + k] * S / 2)); n.push(Math.round(N[v * 3 + k] * 127)); } } q.push(map.get(v)); }
  tris += q.length / 3; all += ix.length / 3; if (n.length & 1) n.push(0); while (n.length & 3) n.push(0); if (p.length & 1) p.push(0); if (q.length & 1) q.push(0);
  bits.push(new Uint32Array([map.size, out.length]), new Int16Array(p), new Int8Array(n), new Uint16Array(q));
}
fs.writeFileSync(path.join(OUT, 'hiker.bin'), Buffer.concat(bits.map((b) => Buffer.from(b.buffer, b.byteOffset, b.byteLength))));
console.log(count.length, 'parts', all, '->', tris, 'triangles', fs.statSync(path.join(OUT, 'hiker.bin')).size, 'bytes');
