// Decimate the figures from folk.py, pack them with their rig and clips, and encode their atlases. usage: node folk_pack.mjs FOLK_WORK THINGS_WORK OUT NODE_MODULES
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL, fileURLToPath } from 'node:url'; import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'; import os from 'node:os'
const [work, twork, out, nm] = isMainThread ? process.argv.slice(2) : workerData; const { MeshoptSimplifier: S } = await import(pathToFileURL(path.join(nm, 'meshoptimizer/index.js'))); await S.ready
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
const low = (V, F, p) => { let y = 9; for (let i = p.f0 * 3; i < (p.f0 + p.nf) * 3; i++) y = Math.min(y, V[F[i] * st + 1]); return y }
// trousers must not show through the shirt that hangs over them: what lies well above the hem goes, what is left near it is drawn in a little
function tucked(j, V, F) {
  const shirt = j.parts.find((p) => p.kind === 'cloth' && p.tint === 1), legs = j.parts.find((p) => p.kind === 'cloth' && p !== shirt && low(V, F, p) < .55 && p.nf > 3000 && (p.tint === 2 || j.name === 'me')); if (!shirt || !legs) return
  const hem = low(V, F, shirt), a = legs.f0 * 3, b = (legs.f0 + legs.nf) * 3; if (hem < .6 || !/^(m_shirt|m_polo|m_tee|me)$/.test(j.name)) return // not where there are bare legs inside
  const key = (x) => `${V[x * st].toFixed(3)},${V[x * st + 1].toFixed(3)},${V[x * st + 2].toFixed(3)}`, sum = new Map(), seen = new Set(F.subarray(a, b)); for (const x of seen) { const k = key(x), s = sum.get(k) || [0, 0, 0]; for (let c = 0; c < 3; c++) s[c] += V[x * st + 3 + c]; sum.set(k, s) }
  const by = [...seen].map((x) => [x, sum.get(key(x))]); for (const [x, s] of by) { const t = Math.min(1, Math.max(0, (V[x * st + 1] - hem + .11) / .12)), q = .020 * t * t * (3 - 2 * t), l = Math.hypot(...s) || 1; for (let c = 0; c < 3; c++) V[x * st + c] -= s[c] / l * q }
  let w = a; for (let i = a; i < b; i += 3) { if (Math.min(V[F[i] * st + 1], V[F[i + 1] * st + 1], V[F[i + 2] * st + 1]) > hem + .07) continue; const t = [F[i], F[i + 1], F[i + 2]]; F.set(t, w); w += 3 }
  console.log(j.name || '', 'trousers', legs.nf, '->', (w - a) / 3, 'hem', hem.toFixed(2)); legs.nf = (w - a) / 3
}
function pack(dir, name) { // -> its three models, each { v, a (solid triangles), b (cut-out triangles) }
  extra = []
  const j = JSON.parse(fs.readFileSync(`${dir}/${name}.json`)), rd = (e, T) => { const b = fs.readFileSync(`${dir}/${name}.${e}`); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }; const V = rd('v', Float32Array), F = rd('f', Uint32Array), nv = V.length / st
  if (dir === work) tucked(j, V, F)
  if (name === 'm_polo') j.parts = j.parts.filter((p) => !(p.kind === 'leaf' && low(V, F, p) < 1.575)) // his beard is close cropped: the skin carries it, cards of hair only made a strap of it
  base = nv; const pos = new Float32Array(nv * 3), at = new Float32Array(nv * 5); for (let i = 0; i < nv; i++) { pos.set(V.subarray(i * st, i * st + 3), i * 3); at.set(V.subarray(i * st + 3, i * st + 8), i * 5) }
  const lods = [];  for (const goal of [j.near || NEAR, (j.near || NEAR) * .30 | 0, j.far || FAR]) {
    const far = goal === (j.far || FAR), _ = (extra = []), tot = j.parts.reduce((s, p) => s + (far && p.kind === 'hair' && p.nf < 500 ? 0 : Math.sqrt(p.nf) * p.imp), 0), sol = [], cut = []
    for (const p of j.parts) { if (far && ((p.kind === 'hair' && p.nf < 500) || p.kind === 'eye')) continue; const want = Math.max(12, Math.round(goal * Math.sqrt(p.nf) * p.imp / tot)); let ix = F.slice(p.f0 * 3, (p.f0 + p.nf) * 3)
      if (p.kind === 'leaf' && dir === work) { const [r, n] = locks(ix, pos, at, far ? .008 : goal === (j.near || NEAR) ? .0012 : .0035, far ? .4 : goal === (j.near || NEAR) || p.nf > 4000 ? 1 : .6); if (process.env.V) console.log(name, goal, p.nf, 'tris', n, 'cards ->', r.length / 3); ix = r }
      else if (p.kind === 'leaf' && p.nf > want) { ix = thin(ix, pos, want, V) } else if (p.nf > want) { let r = S.simplifyWithAttributes(ix, pos, 3, at, 5, [.25, .25, .25, .6, .6], null, want * 3, far ? .2 : goal < (j.near || NEAR) ? .09 : .04, j.scan ? ['Prune'] : p.alpha ? ['Permissive'] : ['Permissive', 'Prune'])[0]; if (r.length > want * 3 * 1.35 && !(j.scan && !far)) { const q = S.simplifySloppy(ix, pos, 3, null, want * 3, far ? .3 : .02)[0]; if (q.length > want * 3 * .3) r = q } ix = r }
      (p.alpha ? cut : sol).push(...ix) }
    const map = new Map(), v = [], re = (a) => a.map((x) => { let k = map.get(x); if (k === undefined) { k = map.size; map.set(x, k); if (x >= nv) { const [y, m, gk] = extra[x - nv]; for (let c = 0; c < st; c++) v.push(c < 3 ? m[c] + (V[y * st + c] - m[c]) * gk : V[y * st + c]) } else for (let c = 0; c < st; c++) v.push(V[x * st + c]) } return k }); const a = re(sol), b = re(cut)
    lods.push({ v: Float32Array.from(v), ix: Uint32Array.from([...a, ...b]), ni: a.length, na: b.length })
  }
  return { name, lods, joints: j.joints.flat() }
}
if (!isMainThread) { parentPort.on('message', ([dir, name]) => parentPort.postMessage(pack(dir, name))) } else {
const jobs = [...rig.figures.map((n) => [work, n]), ...things.map((n) => [twork, n]), [work, 'me']], done = []; let next = 0
await Promise.all(Array.from({ length: Math.min(os.cpus().length, 6) }, () => new Promise((ok, no) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: [work, twork, out, nm] }); let k; const go = () => { k = next++; if (k < jobs.length) w.postMessage(jobs[k]); else { w.terminate(); ok() } }; w.on('message', (m) => { done[k] = m; go() }); w.on('error', no); go() })))
for (const { name, lods, joints } of done) {
  meta.figures.push({ name, layer: meta.figures.length, lods: lods.map((l) => ({ v: putF(l.v), nv: l.v.length / st, i: putI(l.ix), ni: l.ni, na: l.na })), joints: putF(joints) }); console.log(name, lods.map((l) => `${l.v.length / st}v ${l.ni / 3}+${l.na / 3}t`).join('  '))
}
const own = meta.figures.pop() // the runner's body, from runner_body.py
for (const [name, of] of [['bike_red', 'bike'], ['bike_black', 'bike'], ['scooter_grey', 'scooter'], ['car_white', 'ambassador']]) meta.figures.push({ ...meta.figures.find((f) => f.name === of), name, layer: meta.figures.length })
meta.figures.push({ ...own, layer: meta.figures.length })
for (const c of clips) meta.clips.push({ name: c.name, dur: c.dur, n: c.keys.length, loop: c.loop ? 1 : 0, f: putF(c.keys.flat()) })
meta.nf = nf; meta.ni = ni; fs.writeFileSync(out + '/folk.bin', Buffer.concat([...f32, ...idx].map((a) => Buffer.from(a.buffer)))); fs.writeFileSync(out + '/folk.json', JSON.stringify(meta)); console.log('folk.bin', ((nf + ni) * 4 / 1e6).toFixed(2), 'MB')
}
