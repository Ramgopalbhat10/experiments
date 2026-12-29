// Fetch CC0 scanned props from Poly Haven, flatten + decimate them, pack textures. usage: node props.mjs CACHE OUT NODE_MODULES
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { pathToFileURL } from 'node:url'
const [cache, out, nm] = process.argv.slice(2)
const { MeshoptSimplifier } = await import(pathToFileURL(path.join(nm, 'meshoptimizer/index.js')))
await MeshoptSimplifier.ready
const LIST = [['plastic_monobloc_chair_01', 2400], ['exterior_aircon_unit', 1500], ['cement_bag', 700], ['small_lpg_tank', 1600], ['plastic_crate_01', 1800], ['planter_pot_clay', 700], ['brass_pot_01', 900], ['plastic_jerrycan', 1100], ['old_tyre', 900], ['wooden_bucket_01', 900], ['wooden_ladder', 1200], ['utility_box_01', 900], ['cardboard_box_01', 700], ['wicker_basket_01', 1600], ['vintage_day_bed', 1600]]
const curl = (u, f) => { const p = path.join(cache, f); if (!fs.existsSync(p) || !fs.statSync(p).size) execFileSync('curl', ['-sSLf', '--retry', '3', '-m', '180', '-o', p, u]); return p }
const N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }
const mul = (a, b) => { const r = Array(16).fill(0); for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) r[c * 4 + i] += a[k * 4 + i] * b[c * 4 + k]; return r }
const trs = n => { if (n.matrix) return n.matrix; const [x, y, z, w] = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0]
  return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0, 2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, ...t, 1] }
const chunks = [], meta = [], far = [[], []]; let off = 0
for (const [name, target] of LIST) {
  const g = JSON.parse(fs.readFileSync(curl('https://api.polyhaven.com/files/' + name, name + '.files.json'))).gltf['1k'].gltf
  const gl = JSON.parse(fs.readFileSync(curl(g.url, name + '.gltf')))
  const inc = Object.entries(g.include); const bufs = gl.buffers.map(b => fs.readFileSync(curl(inc.find(([k]) => k.endsWith(b.uri.split('/').pop()))[1].url, name + '_' + b.uri.split('/').pop())))
  for (const [k, v] of inc) if (/diff|nor_gl|arm|rough/.test(k)) curl(v.url, name + '_' + (/diff/.test(k) ? 'diff' : /nor/.test(k) ? 'nor' : 'arm') + path.extname(k))
  const acc = i => { const a = gl.accessors[i], bv = gl.bufferViews[a.bufferView], T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType], n = N[a.type], st = bv.byteStride || n * T.BYTES_PER_ELEMENT, r = new T(a.count * n), b = bufs[bv.buffer]
    for (let j = 0; j < a.count; j++) { const o = (bv.byteOffset || 0) + (a.byteOffset || 0) + j * st; r.set(new T(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + n * T.BYTES_PER_ELEMENT)), j * n) } return r }
  let P = [], Nn = [], U = [], I = []
  const visit = (ni, m) => { const n = gl.nodes[ni], M = mul(m, trs(n)); if (n.mesh !== undefined) for (const pr of gl.meshes[n.mesh].primitives) { const p = acc(pr.attributes.POSITION), q = acc(pr.attributes.NORMAL), u = acc(pr.attributes.TEXCOORD_0), ix = pr.indices === undefined ? null : acc(pr.indices), base = P.length / 3
      for (let j = 0; j < p.length; j += 3) { const v = [p[j], p[j + 1], p[j + 2]], w = [q[j], q[j + 1], q[j + 2]]; for (let r = 0; r < 3; r++) P.push(M[r] * v[0] + M[4 + r] * v[1] + M[8 + r] * v[2] + M[12 + r]); const a = [0, 1, 2].map(r => M[r] * w[0] + M[4 + r] * w[1] + M[8 + r] * w[2]), l = Math.hypot(...a) || 1; Nn.push(a[0] / l, a[1] / l, a[2] / l) }
      U.push(...u); if (ix) for (const x of ix) I.push(x + base); else for (let j = 0; j < p.length / 3; j++) I.push(j + base) }
    for (const c of n.children || []) visit(c, M) }
  for (const r of gl.scenes[gl.scene || 0].nodes) visit(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  // recentre: x/z centred, y from the floor
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let j = 0; j < P.length; j++) { mn[j % 3] = Math.min(mn[j % 3], P[j]); mx[j % 3] = Math.max(mx[j % 3], P[j]) }
  for (let j = 0; j < P.length; j += 3) { P[j] -= (mn[0] + mx[0]) / 2; P[j + 1] -= mn[1]; P[j + 2] -= (mn[2] + mx[2]) / 2 }
  const pf = new Float32Array(P); let idx = new Uint32Array(I); const at = new Float32Array(P.length / 3 * 5); for (let j = 0; j < P.length / 3; j++) at.set([Nn[j * 3], Nn[j * 3 + 1], Nn[j * 3 + 2], U[j * 2], U[j * 2 + 1]], j * 5)
  const src = idx
  for (const [suffix, goal] of [['', target], ['_far', Math.max(90, target * .16 | 0)]]) {
    let err = 0; idx = src
    if (idx.length / 3 > goal) { [idx, err] = MeshoptSimplifier.simplifyWithAttributes(src, pf, 3, at, 5, [.4, .4, .4, .6, .6], null, goal * 3, suffix ? .12 : .06, []); if (idx.length / 3 > goal * 1.4) [idx, err] = MeshoptSimplifier.simplifySloppy(src, pf, 3, null, goal * 3, suffix ? .15 : .05) }
    const map = new Map(), v = [], ii = []; for (const x of idx) { let k = map.get(x); if (k === undefined) { k = map.size; map.set(x, k); v.push(P[x * 3], P[x * 3 + 1], P[x * 3 + 2], Nn[x * 3], Nn[x * 3 + 1], Nn[x * 3 + 2], U[x * 2], U[x * 2 + 1]) } ii.push(k) }
    const fv = Buffer.from(new Float32Array(v).buffer), fi = Buffer.from(new Uint32Array(ii).buffer); far[+!!suffix].push([{ name: name + suffix, nv: v.length / 8, ni: ii.length, size: mx.map((a, j) => +(a - mn[j]).toFixed(3)) }, fv, fi])
    console.log(name + suffix, I.length / 3, '->', ii.length / 3, 'verts', v.length / 8, 'err', err)
  }
}
for (const [m, fv, fi] of far.flat()) { meta.push({ name: m.name, v: off, nv: m.nv, i: off + fv.length, ni: m.ni, size: m.size }); chunks.push(fv, fi); off += fv.length + fi.length }
fs.writeFileSync(out + '/props.bin', Buffer.concat(chunks)); fs.writeFileSync(out + '/props.json', JSON.stringify(meta))
