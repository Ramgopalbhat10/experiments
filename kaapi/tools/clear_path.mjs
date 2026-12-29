// Run the bot and look for anything drawn that its eyes pass through: walls without a collider, bars, houses in the cable's way.
// usage: node clear_path.mjs [-v]   (exit code 1 if something is hit)
import fs from 'node:fs'; import { load, buildCity, makeGame } from '../web/blood.js';
const A = new URL('../assets/', import.meta.url), v = process.argv.includes('-v'), rd = (n) => { const x = fs.readFileSync(new URL(n, A)); return x.buffer.slice(x.byteOffset, x.byteOffset + x.length); };
const wasm = fs.readFileSync(new URL('../web/kaapi.wasm', import.meta.url)), fj = JSON.parse(fs.readFileSync(new URL('folk.json', A))), fb = rd('folk.bin');
const c = buildCity(await load(wasm), JSON.parse(fs.readFileSync(new URL('props.json', A))), rd('props.bin'), fj, fb);
const g = makeGame(await load(wasm), c.level); g.setFolk(fj, fb);
const seg = []; let was = null;
for (let f = 0; f < 60 * 120; f++) {
  g.tick({ auto: true, clock: true }, 1 / 60); const p = g.peek(), e = g.draw(new Proxy({}, { get: () => () => {} }), 1 / 60)?.eye; if (!e) throw new Error('no camera');
  if (was) seg.push([...was, ...e, f / 60]); was = e; if (p[6] === 7) break;
}
const V = new Float32Array(c.verts.buffer, c.verts.byteOffset, c.nv * 9), hits = [], names = ['solid', 'leafy', 'decal'];
const cell = new Map(); for (const s of seg) for (let k = Math.floor(Math.min(s[2], s[5]) - .1); k <= Math.floor(Math.max(s[2], s[5]) + .1); k++) (cell.get(k) ?? cell.set(k, []).get(k)).push(s);
const lo = [0, 1, 2].map((k) => Math.min(...seg.map((s) => Math.min(s[k], s[k + 3])))), hi = [0, 1, 2].map((k) => Math.max(...seg.map((s) => Math.max(s[k], s[k + 3]))));
for (const ch of c.chunks) {
  if (ch.list > 1 || [0, 1, 2].some((k) => ch.lo[k] > hi[k] || ch.hi[k] < lo[k])) continue; const I = c.index[ch.list];
  for (let t = ch.first; t < ch.first + ch.count; t += 3) {
    const a = I[t] * 9, b = I[t + 1] * 9, d = I[t + 2] * 9, z0 = Math.min(V[a + 2], V[b + 2], V[d + 2]), z1 = Math.max(V[a + 2], V[b + 2], V[d + 2]);
    if (z0 > hi[2] || z1 < lo[2] || Math.min(V[a], V[b], V[d]) > hi[0] || Math.max(V[a], V[b], V[d]) < lo[0] || Math.min(V[a + 1], V[b + 1], V[d + 1]) > hi[1] || Math.max(V[a + 1], V[b + 1], V[d + 1]) < lo[1]) continue;
    const seen = new Set();
    for (let k = Math.floor(z0); k <= Math.floor(z1); k++) for (const s of cell.get(k) ?? []) {
      if (seen.has(s)) continue; seen.add(s);
      // Moeller-Trumbore along the step from one picture to the next
      const dx = s[3] - s[0], dy = s[4] - s[1], dz = s[5] - s[2], e1 = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]], e2 = [V[d] - V[a], V[d + 1] - V[a + 1], V[d + 2] - V[a + 2]];
      const px = dy * e2[2] - dz * e2[1], py = dz * e2[0] - dx * e2[2], pz = dx * e2[1] - dy * e2[0], det = e1[0] * px + e1[1] * py + e1[2] * pz; if (Math.abs(det) < 1e-12) continue;
      const tx = s[0] - V[a], ty = s[1] - V[a + 1], tz = s[2] - V[a + 2], u = (tx * px + ty * py + tz * pz) / det; if (u < 0 || u > 1) continue;
      const qx = ty * e1[2] - tz * e1[1], qy = tz * e1[0] - tx * e1[2], qz = tx * e1[1] - ty * e1[0], w = (dx * qx + dy * qy + dz * qz) / det; if (w < 0 || u + w > 1) continue;
      const r = (e2[0] * qx + e2[1] * qy + e2[2] * qz) / det; if (r >= 0 && r <= 1) hits.push([s[6], s[0], s[1], s[2], names[ch.list]]);
    }
  }
}
hits.sort((a, b) => a[0] - b[0]); if (v) for (const h of hits) console.log(`${h[0].toFixed(2)}s  x ${h[1].toFixed(2)} y ${h[2].toFixed(2)} z ${h[3].toFixed(2)}  ${h[4]}`);
console.log(`${seg.length} steps, ${hits.length} things passed through`); process.exit(hits.length ? 1 : 0);
