// Turn the MIT-licensed WebXR generic hand into the game's own frame. usage: node hand.mjs NODE_MODULES OUT
// Frame: x towards the thumb, y out of the palm, z along the fingers, origin at the wrist. Fingers index..pinky are 0..3, thumb 4.
import fs from 'node:fs'; import path from 'node:path';
const [nm, out] = process.argv.slice(2); const b = fs.readFileSync(path.join(nm, '@webxr-input-profiles/assets/dist/profiles/generic-hand/left.glb'));
const jl = b.readUInt32LE(12), g = JSON.parse(b.slice(20, 20 + jl)), bin = b.slice(28 + jl); const N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }, C = { 5126: ['readFloatLE', 4], 5123: ['readUInt16LE', 2], 5121: ['readUInt8', 1] };
const acc = (i) => { const a = g.accessors[i], v = g.bufferViews[a.bufferView], [f, s] = C[a.componentType], n = N[a.type], st = v.byteStride || n * s, r = []; for (let j = 0; j < a.count; j++) for (let k = 0; k < n; k++) r.push(bin[f]((v.byteOffset || 0) + (a.byteOffset || 0) + j * st + k * s)); return r; };
const p = g.meshes[0].primitives[0], P = acc(p.attributes.POSITION), Nn = acc(p.attributes.NORMAL), J = acc(p.attributes.JOINTS_0), W = acc(p.attributes.WEIGHTS_0), I = acc(p.indices);
const node = (n) => g.nodes.find((x) => x.name === n), w = node('wrist').translation, can = (v) => [-v[2], v[0], -v[1]], at = (v) => can(v.map((x, i) => x - w[i]));
const F = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger', 'thumb'], K = ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal'];
const bones = [], id = {}; F.forEach((f) => K.forEach((k) => { let n = f + '-' + k; if (f === 'thumb' && k === 'phalanx-intermediate') n = 'thumb-phalanx-distal'; if (f === 'thumb' && k === 'phalanx-distal') n = 'thumb-tip'; id[n] ??= bones.length; bones.push(at(node(n).translation)); }));
const jm = g.skins[0].joints.map((j) => { const n = g.nodes[j].name; if (n === 'wrist') return 20; if (n in id) return id[n]; return id[n.replace('-tip', '-phalanx-distal')]; });
const v = []; for (let i = 0; i < P.length / 3; i++) { v.push(...at(P.slice(i * 3, i * 3 + 3)), ...can(Nn.slice(i * 3, i * 3 + 3))); for (let k = 0; k < 4; k++) v.push(jm[J[i * 4 + k]]); v.push(...W.slice(i * 4, i * 4 + 4)); }
// weld is kept as authored; header: verts, indices, then 20 bone pivots
fs.writeFileSync(out + '/hand.bin', Buffer.concat([Buffer.from(new Uint32Array([P.length / 3, I.length]).buffer), Buffer.from(new Float32Array(bones.flat()).buffer), Buffer.from(new Float32Array(v).buffer), Buffer.from(new Uint32Array(I).buffer)]));
const mn = [9, 9, 9], mx = [-9, -9, -9]; for (let i = 0; i < v.length; i += 14) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[i + k]); mx[k] = Math.max(mx[k], v[i + k]); }
console.log('verts', P.length / 3, 'bounds', mn.map((x) => x.toFixed(3)), mx.map((x) => x.toFixed(3))); bones.forEach((q, i) => console.log(F[i >> 2], K[i & 3], q.map((x) => x.toFixed(3)).join(' ')));
