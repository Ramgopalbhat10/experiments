// Decimate the figures from folk.py, pack them with their rig and clips, and encode their atlases. usage: node folk_pack.mjs FOLK_WORK THINGS_WORK OUT NODE_MODULES
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url'
const [work, twork, out, nm] = process.argv.slice(2); const { MeshoptSimplifier: S } = await import(pathToFileURL(path.join(nm, 'meshoptimizer/index.js'))); await S.ready
const things = JSON.parse(fs.readFileSync(twork + '/things.json')); const rig = JSON.parse(fs.readFileSync(work + '/rig.json')), clips = JSON.parse(fs.readFileSync(work + '/clips.json')); const st = 12, NEAR = 11000, FAR = 1300
// thin foliage by dropping whole cards and growing the ones that stay
function thin(ix, pos, want, V) {
  const par = new Map(), key = (x) => `${pos[x * 3].toFixed(4)},${pos[x * 3 + 1].toFixed(4)},${pos[x * 3 + 2].toFixed(4)}`, id = new Map(), up = (a) => { while (par.get(a) !== a) { par.set(a, par.get(par.get(a))); a = par.get(a) } return a }
  const g = Array.from(ix, (x) => { const k = key(x); if (!id.has(k)) { id.set(k, id.size); par.set(id.get(k), id.get(k)) } return id.get(k) }); for (let i = 0; i < g.length; i += 3) { const a = up(g[i]); par.set(up(g[i + 1]), a); par.set(up(g[i + 2]), up(a)) }
  const cards = new Map(); for (let i = 0; i < g.length; i += 3) { const r = up(g[i]); if (!cards.has(r)) cards.set(r, []); cards.get(r).push(ix[i], ix[i + 1], ix[i + 2]) }
  const L = [...cards.values()], keep = want * 3 / ix.length; let acc = 0; const r = []; L.forEach((c, i) => { acc += keep; if (acc >= 1) { acc -= 1; const k = Math.min(2.2, Math.sqrt(1 / keep)), u = [...new Set(c)], m = [0, 0, 0]; for (const x of u) for (let a = 0; a < 3; a++) m[a] += pos[x * 3 + a] / u.length; const mp = new Map(); for (const x of u) { mp.set(x, extra.length + base); extra.push([x, m, k]) } r.push(...c.map((x) => mp.get(x))) } }); return Uint32Array.from(r) }
// hair keeps every lock: each card is simplified on its own, only as far as it keeps its curve round the head (`slack`, metres), and only the farthest model drops some
function locks(ix, pos, at, slack, share) {
  const par = new Map(), key = (x) => `${pos[x * 3].toFixed(4)},${pos[x * 3 + 1].toFixed(4)},${pos[x * 3 + 2].toFixed(4)},${at[x * 5 + 3].toFixed(3)}`, id = new Map(), up = (a) => { while (par.get(a) !== a) { par.set(a, par.get(par.get(a))); a = par.get(a) } return a }
  const g = Array.from(ix, (x) => { const k = key(x); if (!id.has(k)) { id.set(k, id.size); par.set(id.get(k), id.get(k)) } return id.get(k) }); for (let i = 0; i < g.length; i += 3) { const a = up(g[i]); par.set(up(g[i + 1]), a); par.set(up(g[i + 2]), up(a)) }
  const cards = new Map(); for (let i = 0; i < g.length; i += 3) { const r = up(g[i]); if (!cards.has(r)) cards.set(r, []); cards.get(r).push(ix[i], ix[i + 1], ix[i + 2]) }
  let acc = 0; const r = []; for (const c of cards.values()) { acc += share; if (acc < 1) continue; acc -= 1; const u = S.simplifyWithAttributes(Uint32Array.from(c), pos, 3, at, 5, [0, 0, 0, .002, .002], null, 6, slack, ['ErrorAbsolute'])[0]; r.push(...(u.length ? u : c)) }
  return [Uint32Array.from(r), cards.size] }
let extra = [], base = 0
const f32 = [], idx = [], meta = { bones: rig.bones, parent: rig.parent, figures: [], clips: [] }; let nf = 0, ni = 0
const putF = (a) => { const o = nf; f32.push(Float32Array.from(a)); nf += a.length; return o }, putI = (a) => { const o = ni; idx.push(Uint32Array.from(a)); ni += a.length; return o }
for (const [dir, name] of [...rig.figures.map((n) => [work, n]), ...things.map((n) => [twork, n])]) {
  const j = JSON.parse(fs.readFileSync(`${dir}/${name}.json`)), rd = (e, T) => { const b = fs.readFileSync(`${dir}/${name}.${e}`); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }; const V = rd('v', Float32Array), F = rd('f', Uint32Array), nv = V.length / st
  base = nv; const pos = new Float32Array(nv * 3), at = new Float32Array(nv * 5); for (let i = 0; i < nv; i++) { pos.set(V.subarray(i * st, i * st + 3), i * 3); at.set(V.subarray(i * st + 3, i * st + 8), i * 5) }
  const lods = [];  for (const goal of [j.near || NEAR, (j.near || NEAR) * .30 | 0, j.far || FAR]) {
    const far = goal === (j.far || FAR), _ = (extra = []), tot = j.parts.reduce((s, p) => s + (far && p.kind === 'hair' && p.nf < 500 ? 0 : Math.sqrt(p.nf) * p.imp), 0), sol = [], cut = []
    for (const p of j.parts) { if (far && ((p.kind === 'hair' && p.nf < 500) || p.kind === 'eye')) continue; const want = Math.max(12, Math.round(goal * Math.sqrt(p.nf) * p.imp / tot)); let ix = F.slice(p.f0 * 3, (p.f0 + p.nf) * 3)
      if (p.kind === 'leaf' && dir === work) { const [r, n] = locks(ix, pos, at, far ? .008 : goal === (j.near || NEAR) ? .0012 : .0035, far ? .4 : goal === (j.near || NEAR) || p.nf > 4000 ? 1 : .6); if (process.env.V) console.log(name, goal, p.nf, 'tris', n, 'cards ->', r.length / 3); ix = r }
      else if (p.kind === 'leaf' && p.nf > want) { ix = thin(ix, pos, want, V) } else if (p.nf > want) { let r = S.simplifyWithAttributes(ix, pos, 3, at, 5, [.25, .25, .25, .6, .6], null, want * 3, far ? .2 : goal < (j.near || NEAR) ? .09 : .04, p.alpha ? ['Permissive'] : ['Permissive', 'Prune'])[0]; if (r.length > want * 3 * 1.35) { const q = S.simplifySloppy(ix, pos, 3, null, want * 3, far ? .3 : .02)[0]; if (q.length > want * 3 * .3) r = q } ix = r }
      (p.alpha ? cut : sol).push(...ix) }
    const map = new Map(), v = [], re = (a) => a.map((x) => { let k = map.get(x); if (k === undefined) { k = map.size; map.set(x, k); if (x >= nv) { const [y, m, gk] = extra[x - nv]; for (let c = 0; c < st; c++) v.push(c < 3 ? m[c] + (V[y * st + c] - m[c]) * gk : V[y * st + c]) } else for (let c = 0; c < st; c++) v.push(V[x * st + c]) } return k }); const a = re(sol), b = re(cut)
    lods.push({ v: putF(v), nv: v.length / st, i: putI([...a, ...b]), ni: a.length, na: b.length })
  }
  meta.figures.push({ name, layer: meta.figures.length, lods, joints: putF(j.joints.flat()) }); console.log(name, lods.map((l) => `${l.nv}v ${l.ni / 3}+${l.na / 3}t`).join('  '))
}
for (const [name, of] of [['bike_red', 'bike'], ['bike_black', 'bike'], ['scooter_grey', 'scooter'], ['car_white', 'ambassador']]) meta.figures.push({ ...meta.figures.find((f) => f.name === of), name, layer: meta.figures.length })
for (const c of clips) meta.clips.push({ name: c.name, dur: c.dur, n: c.keys.length, loop: c.loop ? 1 : 0, f: putF(c.keys.flat()) })
meta.nf = nf; meta.ni = ni; fs.writeFileSync(out + '/folk.bin', Buffer.concat([...f32, ...idx].map((a) => Buffer.from(a.buffer)))); fs.writeFileSync(out + '/folk.json', JSON.stringify(meta)); console.log('folk.bin', ((nf + ni) * 4 / 1e6).toFixed(2), 'MB')
