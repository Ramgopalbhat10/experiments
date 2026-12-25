// Thin one welded mesh for people.py. usage: node simplify.mjs FILE NODE_MODULES WANT  (FILE.v: 8 floats a vertex — position, normal, two attributes; FILE.f in and out)
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url'
const [file, nm, want] = process.argv.slice(2); const { MeshoptSimplifier: S } = await import(pathToFileURL(path.join(nm, 'meshoptimizer/index.js'))); await S.ready
const rd = (e, T) => { const b = fs.readFileSync(`${file}.${e}`); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }; const V = rd('v', Float32Array), F = rd('f', Uint32Array), n = V.length / 8, pos = new Float32Array(n * 3), at = new Float32Array(n * 5)
for (let i = 0; i < n; i++) { pos.set(V.subarray(i * 8, i * 8 + 3), i * 3); at.set(V.subarray(i * 8 + 3, i * 8 + 8), i * 5) }
const [ix, err] = S.simplifyWithAttributes(F, pos, 3, at, 5, [.35, .35, .35, .5, .5], null, want * 3, .05, ['Prune']); fs.writeFileSync(`${file}.f`, Buffer.from(ix.buffer, ix.byteOffset, ix.byteLength)); console.log('   thinned', F.length / 3, '->', ix.length / 3, 'error', err.toFixed(4))
