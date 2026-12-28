// Four models of everybody from people.py and everything from things.py, garage.py, loose.py and goods.py, packed with the rig and its clips. usage: node folk_pack.mjs RIG_WORK PEOPLE THINGS_WORK GARAGE_WORK LOOSE_WORK MOTION OUT NODE_MODULES
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL, fileURLToPath } from 'node:url'; import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'; import os from 'node:os'
const [work, pwork, twork, gwork, lwork, mwork, out, nm] = isMainThread ? process.argv.slice(2) : workerData; const { MeshoptSimplifier: S } = await import(pathToFileURL(path.join(nm, 'meshoptimizer/index.js'))); await S.ready
const rig = JSON.parse(fs.readFileSync(fileURLToPath(new URL('rest.json', import.meta.url)))), clips = JSON.parse(fs.readFileSync(mwork + '/clips.json')), fix = JSON.parse(fs.readFileSync(mwork + '/fix.json')), NB = rig.bones.length; const st = 12, NEAR = 11000, FAR = 1300, TINY = 420
// in the order src/folk.blood numbers them: these, the things, the runner, then the rest of the crowd
const GARAGE = new Set(['bike', 'scooter', 'auto', 'nano', 'cycle', 'wagonr', 'pulsar', 'panipuri', 'goods'])
const things = ['bike', 'scooter', 'auto', 'nano', 'zebu', 'cycle', 'fruit', 'foodcart', 'epole', 'charpai', 'postbox', 'sack', 'sack2', 'trash', 'tarp', 'tank', 'barricade', 'bat', 'palm', 'banyan', 'sand', 'rubble', 'wagonr', 'pulsar', 'panipuri', 'goods']
const CAST = ['m_shirt', 'm_polo', 'm_tee', 'm_kurta', 'm_old', 'w_sari', 'w_sari2', 'w_kameez', 'w_kameez2', 'w_abaya', 'b_tee', 'b_shirt', 'g_frock'], MORE = ['m_old2', 'w_granny', 'm_cap', 'm_track', 'm_police', 'g_tee', 'w_jeans']
// what can be kicked about, in the order src/phys.blood numbers it
const LOOSE = ['l_chair', 'l_crate', 'l_pot', 'l_brass', 'l_jerry', 'l_tyre', 'l_box', 'l_basket', 'l_football', 'l_tin', 'l_gallon', 'l_stool', 'l_jug', 'l_can', 'l_lime', 'l_onion', 'l_apple', 'l_bag', 'l_bucket', 'l_water', 'l_cone', 'l_mug', 'l_coco', 'l_thali']
const SHELF = ['s_pack1', 's_pack2', 's_jar1', 's_jar2', 's_bottle', 's_attar', 's_string', 's_steel', 's_cloth', 's_bangle', 's_kite', 's_reel', 's_pearl', 's_litter1', 's_litter2']   // what the shops sell, from goods.py
// thin foliage by dropping whole cards and growing the ones that stay
function thin(ix, pos, want, V) {
  const par = new Map(), key = (x) => `${pos[x * 3].toFixed(4)},${pos[x * 3 + 1].toFixed(4)},${pos[x * 3 + 2].toFixed(4)}`, id = new Map(), up = (a) => { while (par.get(a) !== a) { par.set(a, par.get(par.get(a))); a = par.get(a) } return a }
  const g = Array.from(ix, (x) => { const k = key(x); if (!id.has(k)) { id.set(k, id.size); par.set(id.get(k), id.get(k)) } return id.get(k) }); for (let i = 0; i < g.length; i += 3) { const a = up(g[i]); par.set(up(g[i + 1]), a); par.set(up(g[i + 2]), up(a)) }
  const cards = new Map(); for (let i = 0; i < g.length; i += 3) { const r = up(g[i]); if (!cards.has(r)) cards.set(r, []); cards.get(r).push(ix[i], ix[i + 1], ix[i + 2]) }
  const L = [...cards.values()], keep = want * 3 / ix.length; let acc = 0; const r = []; L.forEach((c, i) => { acc += keep; if (acc >= 1) { acc -= 1; const k = Math.min(2.2, Math.sqrt(1 / keep)), u = [...new Set(c)], m = [0, 0, 0]; for (const x of u) for (let a = 0; a < 3; a++) m[a] += pos[x * 3 + a] / u.length; const mp = new Map(); for (const x of u) { mp.set(x, extra.length + base); extra.push([x, m, k]) } r.push(...c.map((x) => mp.get(x))) } }); return Uint32Array.from(r) }
let extra = [], base = 0
const f32 = [], idx = [], meta = { bones: rig.bones, parent: rig.parent, figures: [], clips: [] }; let nf = 0, ni = 0
const corners = new Set(), putV = (a) => { const o = putF(a); corners.add(f32.at(-1)); return o }; const putF = (a) => { const o = nf; f32.push(Float32Array.from(a)); nf += a.length; return o }, putI = (a) => { const o = ni; idx.push(Uint32Array.from(a)); ni += a.length; return o }
const low = (V, F, p) => { let y = 9; for (let i = p.f0 * 3; i < (p.f0 + p.nf) * 3; i++) y = Math.min(y, V[F[i] * st + 1]); return y }
// trousers must not show through the shirt that hangs over them: what lies well above the hem goes, what is left near it is drawn in a little
function tucked(j, V, F) {
  const shirt = j.parts.find((p) => p.kind === 'cloth' && p.tint === 1), legs = j.parts.find((p) => p.kind === 'cloth' && p !== shirt && low(V, F, p) < .55 && p.nf > 3000); if (!shirt || !legs) return
  const hem = low(V, F, shirt), a = legs.f0 * 3, b = (legs.f0 + legs.nf) * 3; if (hem < .6) return
  const key = (x) => `${V[x * st].toFixed(3)},${V[x * st + 1].toFixed(3)},${V[x * st + 2].toFixed(3)}`, sum = new Map(), seen = new Set(F.subarray(a, b)); for (const x of seen) { const k = key(x), s = sum.get(k) || [0, 0, 0]; for (let c = 0; c < 3; c++) s[c] += V[x * st + 3 + c]; sum.set(k, s) }
  const by = [...seen].map((x) => [x, sum.get(key(x))]); for (const [x, s] of by) { const t = Math.min(1, Math.max(0, (V[x * st + 1] - hem + .11) / .12)), q = .020 * t * t * (3 - 2 * t), l = Math.hypot(...s) || 1; for (let c = 0; c < 3; c++) V[x * st + c] -= s[c] / l * q }
  let w = a; for (let i = a; i < b; i += 3) { if (Math.min(V[F[i] * st + 1], V[F[i + 1] * st + 1], V[F[i + 2] * st + 1]) > hem + .07) continue; const t = [F[i], F[i + 1], F[i + 2]]; F.set(t, w); w += 3 }
  console.log(j.name || '', 'trousers', legs.nf, '->', (w - a) / 3, 'hem', hem.toFixed(2)); legs.nf = (w - a) / 3
}
function pack(dir, name) { // -> its four models, each { v, a (solid triangles), b (cut-out triangles) }
  extra = []
  const j = JSON.parse(fs.readFileSync(`${dir}/${name}.json`)), rd = (e, T) => { const b = fs.readFileSync(`${dir}/${name}.${e}`); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }; const V = rd('v', Float32Array), F = rd('f', Uint32Array), nv = V.length / st
  if (dir === work) tucked(j, V, F)
  if (dir === pwork) { const n = j.parts.reduce((s, p) => s + (p.kind === 'lock' ? 0 : p.nf), 0); Object.assign(j, { near: n, mid: Math.round(n * (n > 10000 ? .32 : .46)), far: 1500 }) } // people come light enough to be shown whole up close
  base = nv; const pos = new Float32Array(nv * 3), at = new Float32Array(nv * 5); for (let i = 0; i < nv; i++) { pos.set(V.subarray(i * st, i * st + 3), i * 3); at.set(V.subarray(i * st + 3, i * st + 8), i * 5) }
  const lods = [];  for (const goal of [j.near || NEAR, j.mid || (j.near || NEAR) * .30 | 0, j.far || FAR, j.tiny || TINY]) {
    const tiny = goal === (j.tiny || TINY), far = tiny || goal === (j.far || FAR), small = (p) => far && p.kind === 'trinket' || p.kind === 'lock', _ = (extra = []), tot = j.parts.reduce((s, p) => s + (small(p) ? 0 : Math.sqrt(p.nf) * p.imp), 0), sol = [], cut = []
    for (const p of j.parts) { if (p.kind === 'lock' && !far) cut.push(...F.slice(p.f0 * 3, (p.f0 + Math.round(p.nf * (goal === j.near ? 1 : .42))) * 3)); /* ribbons of hair: fewer of them further off, then none */ if (small(p)) continue; const want = goal === j.near && dir === pwork ? p.nf : Math.max(12, Math.round(goal * Math.sqrt(p.nf) * p.imp / tot)); let ix = F.slice(p.f0 * 3, (p.f0 + p.nf) * 3)
      if (p.kind === 'leaf' && p.nf > want) { ix = thin(ix, pos, want, V) } else if (p.nf > want) { let r = S.simplifyWithAttributes(ix, pos, 3, at, 5, [.25, .25, .25, .6, .6], null, want * 3, far ? .2 : goal < (j.near || NEAR) ? .09 : .04, j.scan ? ['Prune'] : p.alpha ? ['Permissive'] : ['Permissive', 'Prune'])[0]; if (r.length > want * 3 * 1.35 && !(j.scan && !far)) { const q = S.simplifySloppy(ix, pos, 3, null, want * 3, far ? .3 : .02)[0]; if (q.length > want * 3 * .3) r = q } ix = r }
      (p.alpha ? cut : sol).push(...ix) }
    const map = new Map(), v = [], re = (a) => a.map((x) => { let k = map.get(x); if (k === undefined) { k = map.size; map.set(x, k); if (x >= nv) { const [y, m, gk] = extra[x - nv]; for (let c = 0; c < st; c++) v.push(c < 3 ? m[c] + (V[y * st + c] - m[c]) * gk : V[y * st + c]) } else for (let c = 0; c < st; c++) v.push(V[x * st + c]) } return k }); const a = re(sol), b = re(cut)
    lods.push({ v: Float32Array.from(v), ix: Uint32Array.from([...a, ...b]), ni: a.length, na: b.length })
  }
  // joints at rest, what turns the shared stance into this one's own, and the trunk as a tube
  const g = j.joints.flat(), h = fix[name] || { q: Array.from({ length: NB }, () => [0, 0, 0, 1]).flat(), tube: Array(28).fill(0) }; while (g.length < NB * 3) g.push(0); return { name, pages: j.pages || 1, sheet: j.sheet, prop: j.prop, lods, joints: [...g, ...h.q, ...h.tube] }
}
if (!isMainThread) { parentPort.on('message', ([dir, name]) => parentPort.postMessage(pack(dir, name))) } else {
const jobs = [...CAST.map((n) => [pwork, n]), ...things.map((n) => [GARAGE.has(n) ? gwork : twork, n]), [work, 'me'], ...MORE.map((n) => [pwork, n]), ...[...LOOSE, ...SHELF].map((n) => [lwork, n])], done = []; let next = 0
await Promise.all(Array.from({ length: Math.min(os.cpus().length, 6) }, () => new Promise((ok, no) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: [work, pwork, twork, gwork, lwork, mwork, out, nm] }); let k; const go = () => { k = next++; if (k < jobs.length) w.postMessage(jobs[k]); else { w.terminate(); ok() } }; w.on('message', (m) => { done[k] = m; go() }); w.on('error', no); go() })))
for (const { name, pages, sheet, prop, lods, joints } of done) {
  meta.figures.push({ name, pages, sheet, prop, layer: 0, lods: lods.map((l) => ({ v: putV(l.v), nv: l.v.length / st, i: putI(l.ix), ni: l.ni, na: l.na })), joints: putF(joints) }); console.log(name, lods.map((l) => `${l.v.length / st}v ${l.ni / 3}+${l.na / 3}t`).join('  '))
}
const more = meta.figures.splice(CAST.length + things.length + 1), own = meta.figures.pop() // the runner's body, from runner_body.py
meta.figures.push(own, ...more)
// texture layers after the scanned props: one a thing or two, one for the runner, two for the runner's arms, then two for each person — clothes, head
let layer = 0; const folk = new Set([...CAST, ...MORE]), sheets = {}; for (const f of meta.figures) if (!folk.has(f.name)) { if (f.prop !== undefined) f.layer = f.prop - 15 /* a scanned prop's own picture */; else if (f.sheet) f.layer = sheets[f.sheet] ??= layer++; else { f.layer = layer; layer += f.pages } } meta.arms = layer; layer += 2; for (const f of meta.figures) if (folk.has(f.name)) { f.layer = layer; layer += 2 } meta.layers = layer
const raw = (n, T) => { const b = fs.readFileSync(`${mwork}/${n}`); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }, r0 = putF(raw('roots.bin', Float32Array)), c0 = putI(raw('clips.bin', Uint32Array)); for (const c of clips) meta.clips.push({ name: c.name, f: c0 + c.f, r: r0 + c.r, n: c.n, dur: c.dur, how: c.loop | c.native << 1, speed: c.speed })
meta.nf = nf; meta.ni = ni; const bin = [], pad = (a) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); bin.push(b); if (b.length & 3) bin.push(Buffer.alloc(4 - (b.length & 3))) }; meta.runs = []; meta.iruns = [] // on disk a corner takes 25 bytes instead of 48; giveFolk in web/blood.js opens it out again
for (const a of f32) if (corners.has(a)) { const n = a.length / st, uv = new Float32Array(n * 2), id = new Uint32Array(n), p = new Int16Array(n * 3), w = new Uint16Array(n * 2), q = new Int8Array(n * 3); for (let i = 0; i < n; i++) { const o = i * st; for (let c = 0; c < 3; c++) { p[i * 3 + c] = Math.round(a[o + c] * 2730); q[i * 3 + c] = Math.round(a[o + 3 + c] * 127) } uv[i * 2] = a[o + 6]; uv[i * 2 + 1] = a[o + 7]; id[i] = a[o + 9]; w[i * 2] = Math.round(a[o + 10] * 20000); w[i * 2 + 1] = Math.round(a[o + 11] * 20000) } for (const x of [uv, id, p, w, q]) pad(x); meta.runs.push([1, n]) } else { pad(a); meta.runs.push([0, a.length]) }
for (const a of idx) { let hi = 0; for (const x of a) if (x > hi) hi = x; pad(hi < 65536 ? Uint16Array.from(a) : a); meta.iruns.push([hi < 65536 ? 2 : 4, a.length]) } fs.writeFileSync(out + '/folk.bin', Buffer.concat(bin)); fs.writeFileSync(out + '/folk.json', JSON.stringify(meta)); console.log('folk.bin', (fs.statSync(out + '/folk.bin').size / 1e6).toFixed(2), 'MB,', meta.layers, 'layers, arms at', meta.arms, 'people from', meta.arms + 2)
}
