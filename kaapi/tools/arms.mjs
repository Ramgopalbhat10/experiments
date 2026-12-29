// Watch the runner's arms over the whole run, step by step. A joint in view may not change its speed by more than a body could, and a hand that takes hold of an edge has to get there; in a roll the floor slides by under it, so there it may be further out.
// And the legs: pulling up over an edge, no thigh, shin or foot may go through the wall or the course along its top.
import fs from 'node:fs'; import { load, buildCity, makeGame } from '../web/blood.js';
const A = new URL('../assets/', import.meta.url), wasm = fs.readFileSync(new URL('../web/kaapi.wasm', import.meta.url)), pb = fs.readFileSync(new URL('props.bin', A)), hb = fs.readFileSync(new URL('hand.bin', A));
const fj = JSON.parse(fs.readFileSync(new URL('folk.json', A))), fb = new Uint8Array(fs.readFileSync(new URL('folk.bin', A))).buffer;
const c = buildCity(await load(wasm), JSON.parse(fs.readFileSync(new URL('props.json', A))), pb.buffer.slice(pb.byteOffset, pb.byteOffset + pb.length), fj, fb);
const b = await load(wasm), g = makeGame(b, c.level); g.setFolk(fj, fb); g.setHand(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.length));
const at = b.alloc(33 * 4), N = ['run', 'air', 'slide', 'climb', 'wall', 'zip', 'down', 'won'], far = (u, v) => Math.hypot(...u.map((x, i) => x - v[i])), hold = [null, null]; let one, two, bad = 0, worst = 0, grips = 0, climb = null, deepest = 0;
const seen = (v) => { let k = 0; for (const [q, r] of [[0, 3], [3, 6]]) for (let t = 0; t <= 1.001; t += .05) { const z = -(v[q + 2] * (1 - t) + v[r + 2] * t); if (z > .03 && Math.abs(v[q + 1] * (1 - t) + v[r + 1] * t) < z * .62 + .05 && Math.abs(v[q] * (1 - t) + v[r] * t) < z * 1.1 + .05) k++; } return k; };
for (let i = 0; i < 7200; i++) {
  g.tick({ auto: true, clock: true }, 1 / 120); b.x.kaapi_game_arms(g.h, at, 26); const o = [...b.f32(at, 26)], arms = [o.slice(0, 13), o.slice(13)], what = N[g.peek()[6]];
  arms.forEach((v, h) => {
    if (two) { const u = one[h], w = two[h], jerk = Math.max(...[0, 3, 6].map((k) => Math.hypot(...[0, 1, 2].map((a) => v[k + a] - 2 * u[k + a] + w[k + a])))); if (seen(v) + seen(u)) { worst = Math.max(worst, jerk); if (jerk > .075) { bad++; console.log(`${i} ${what}: ${h ? 'right' : 'left'} arm jumps, ${(jerk * 100).toFixed(1)} cm`); } } }
    const on = v[12] > .5; if (on) hold[h] = { from: hold[h]?.from ?? i, best: Math.min(hold[h]?.best ?? 9, far(v.slice(6, 9), v.slice(9, 12))) }; else if (hold[h]) { grips++; if (hold[h].best > (what === 'run' ? .14 : .09)) { bad++; console.log(`${hold[h].from}-${i} ${what}: ${h ? 'right' : 'left'} hand stays ${(hold[h].best * 100).toFixed(0)} cm short of its hold`); } hold[h] = null; }
  });
  two = one; one = arms;
  b.x.kaapi_game_legs(g.h, at, 33); const l = [...b.f32(at, 33)], [ex, ey, ez, dx, , dz, brow, kind, q] = l.slice(24), side = Math.abs(dz) > Math.abs(dx);
  if (kind < 3 && climb) { deepest = Math.max(deepest, climb.d); if (climb.d > .10) { bad++; console.log(`${climb.i} climb: ${climb.h ? 'right' : 'left'} leg ${(climb.d * 100).toFixed(0)} cm into the wall`); } climb = null; }
  if (kind >= 3) { climb ??= { d: 0, from: i }; if (i - climb.from > 12 && q > .1) for (const h of [0, 1]) for (let k = 0; k < 3; k++) for (let t = 0; t <= 1; t += .1) { const [x, y, z] = [0, 1, 2].map((a) => l[h * 12 + k * 3 + a] * (1 - t) + l[h * 12 + k * 3 + 3 + a] * t), r = [.07, .06, .045, .03][k] * (1 - t) + [.07, .06, .045, .03][k + 1] * t, up = y - ey, into = side ? (z - ez) * Math.sign(dz) : (x - ex) * Math.sign(dx), d = Math.max(Math.min(r - up, into + r), brow > 0 ? Math.min(r - up - .02, into + brow + r, up + .28 + r) : 0); if (d > climb.d) Object.assign(climb, { d, i, h }); } }
}
console.log(`${grips} grips, largest jump ${(worst * 100).toFixed(1)} cm, deepest leg in a wall ${(deepest * 100).toFixed(0)} cm, ${bad} faults`); process.exit(bad ? 1 : 0);
