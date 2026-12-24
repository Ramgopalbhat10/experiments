// node run_tests.mjs tests.wasm < names
import fs from 'node:fs'
const names = fs.readFileSync(0, 'utf8').trim().split('\n').map(l => l.split('\t')).filter(l => l.length === 2)
const env = new Proxy({}, { get: () => () => 0 })
let bad = 0
for (const [i, n] of names) {
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(process.argv[2]), { env })
  try { instance.exports['test_' + i](); console.log('ok  ', n) } catch (e) { bad++; const c = instance.exports.blood_last_trap_code(); console.log('FAIL', n, `file ${Math.floor(c / 1e5)} line ${c % 1e5}`, e.message) }
}
process.exit(bad ? 1 : 0)
