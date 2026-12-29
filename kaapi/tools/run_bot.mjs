// Drive the bot over the route with the real physics and print what happened. usage: node run_bot.mjs [-v] [fps]
import fs from 'node:fs'; import { load, buildCity, makeGame } from '../web/blood.js';
const A = new URL('../assets/', import.meta.url), v = process.argv.includes('-v'), fps = +(process.argv.find((x) => /^\d+$/.test(x)) || 60);
const wasm = fs.readFileSync(new URL('../web/kaapi.wasm', import.meta.url)), pb = fs.readFileSync(new URL('props.bin', A));
const fj = JSON.parse(fs.readFileSync(new URL('folk.json', A))), fb = new Uint8Array(fs.readFileSync(new URL('folk.bin', A))).buffer;
const b = await load(wasm); const c = buildCity(b, JSON.parse(fs.readFileSync(new URL('props.json', A))), pb.buffer.slice(pb.byteOffset, pb.byteOffset + pb.length), fj, fb);
const g = makeGame(await load(wasm), c.level); g.setFolk(fj, fb); const N = ['run', 'air', 'slide', 'climb', 'wall', 'zip', 'down', 'won']; let last = -1, ls = -1, f = 0, best = 99, since = 0;
for (; f < fps * 120; f++) {
  g.tick({ auto: true, clock: true }, 1 / fps); const p = g.peek();
  if (p[6] !== last || p[7] !== ls) { if (v) console.log(`${p[11].toFixed(2)}s stage ${p[7]} ${N[p[6]].padEnd(5)} x ${p[0].toFixed(2)} y ${p[1].toFixed(2)} z ${p[2].toFixed(2)} v ${p[10].toFixed(1)} vy ${p[4].toFixed(1)}`); last = p[6]; ls = p[7]; }
  if (p[2] < best - .5) { best = p[2]; since = f } if (p[6] === 7 || p[9] > 3 || f - since > fps * 14) break;
}
const p = g.peek(); console.log(`time ${p[8].toFixed(2)} stage ${p[7]} deaths ${p[9]} z ${p[2].toFixed(1)} | jumps ${p[18]} slides ${p[14]} climbs ${p[15]} rolls ${p[12]} hard ${p[13]} bounces ${p[16]} cables ${p[17]}`);
process.exit(p[6] === 7 && p[9] === 0 ? 0 : 1);
