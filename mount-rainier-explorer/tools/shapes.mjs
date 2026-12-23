// Bakes what the game would otherwise sculpt at every start: the hiker's garments and the first-person hands.
//   node tools/shapes.mjs <node_modules with three>        writes assets/hiker.pack and assets/hands.pack
import fs from 'fs'; import path from 'path'; import zlib from 'zlib'; import { pathToFileURL } from 'url'; import { registerHooks } from 'module';
const ROOT = path.resolve(import.meta.dirname, '..'), at = (p) => pathToFileURL(path.resolve(process.argv[2], p)).href, src = (p) => pathToFileURL(path.join(ROOT, p)).href;
registerHooks({
  resolve(s, c, next) {
    if (s === 'three') return { url: at('three/build/three.module.js'), shortCircuit: true, format: 'module' };
    if (s.endsWith('/materials.js')) return { url: 'data:text/javascript,export const lambert=()=>({})', shortCircuit: true, format: 'module' };
    return next(s, c);
  },
  load(u, c, next) { return next(u, u.startsWith('file:') && !u.includes('/node_modules/') && u.endsWith('.js') ? { ...c, format: 'module' } : c); },
});
const pad = (a) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); return Buffer.concat([b, Buffer.alloc(-b.length & 3)]); };
function pack(name, geos) {
  const out = [pad(new Uint32Array([geos.length]))]; let nv = 0;
  for (const g of geos) {
    const P = g.attributes.position.array, N = g.attributes.normal.array, C = g.attributes.color?.array, I = g.index.array, n = P.length / 3; if (n > 65535) throw new Error('too many vertices'); nv += n;
    // vertices in the order the triangles use them, so that steps stay small
    const map = new Int32Array(n).fill(-1), order = []; for (const i of I) if (map[i] < 0) { map[i] = order.length; order.push(i); }
    const scale = Math.floor(Math.min(20000, 32000 / Math.max(...P.map(Math.abs)) / 2)), p = new Int16Array(order.length * 3), nr = new Int8Array(p.length), col = new Uint8Array(p.length), ix = new Int16Array(I.length), last = [0, 0, 0];
    order.forEach((v, i) => { for (let k = 0; k < 3; k++) { const q = Math.round(P[v * 3 + k] * scale); p[i * 3 + k] = q - last[k]; last[k] = q; nr[i * 3 + k] = Math.round(N[v * 3 + k] * 127); if (C) col[i * 3 + k] = Math.round(Math.min(1, C[v * 3 + k]) * 255); } });
    let l = 0; I.forEach((v, i) => { ix[i] = map[v] - l; l = map[v]; });
    out.push(pad(new Uint32Array([order.length, I.length, scale, C ? 1 : 0])), pad(p), pad(ix), pad(nr)); if (C) out.push(pad(col));
  }
  const z = zlib.gzipSync(Buffer.concat(out), { level: 9 }); fs.writeFileSync(path.join(ROOT, 'assets', name), z); console.log(name, geos.length, 'shapes', nv, 'vertices', (z.length / 1e3).toFixed(0), 'kB');
}
const { Character } = await import(src('src/player/character.js')), { hand } = await import(src('tools/hands.js'));
pack('hiker.pack', new Character(null).root.children.filter((o) => o.isSkinnedMesh).map((m) => m.geometry));
pack('hands.pack', [...hand(1), ...hand(-1)]);
