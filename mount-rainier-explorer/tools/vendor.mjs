// three.js as the game loads it: its core, WebGL and WebGPU parts minified and split so that both renderers share one
// core, and the few add-ons in use. Also lists the game's modules in index.html, so the browser fetches them all at
// once instead of finding them one import at a time.
//   node tools/vendor.mjs <node_modules with three@0.186.0 and esbuild>    (without an argument: only the list)
import fs from 'fs'; import path from 'path'; import { pathToFileURL } from 'url';
const ROOT = path.resolve(import.meta.dirname, '..'), OUT = path.join(ROOT, 'vendor/three'), NM = process.argv[2] && path.resolve(process.argv[2]);
if (NM) {
  const { build } = await import(pathToFileURL(path.join(NM, 'esbuild/lib/main.js')).href), T = path.join(NM, 'three');
  const js = '/* three.js r186, MIT licence, Copyright 2010-2026 Three.js Authors (threejs.org), minified by tools/vendor.mjs */', o = { format: 'esm', minify: true, legalComments: 'none', banner: { js } };
  fs.rmSync(OUT, { recursive: true, force: true });
  await build({ ...o, bundle: true, splitting: true, external: ['three/webgpu'], outdir: OUT, chunkNames: 'three.core', entryPoints: ['module', 'webgpu', 'tsl'].map((n) => `${T}/build/three.${n}.js`) });
  const addons = ['geometries/RoundedBoxGeometry', 'loaders/GLTFLoader', 'utils/BufferGeometryUtils', 'utils/SkeletonUtils', 'libs/meshopt_decoder.module'];
  await build({ ...o, outdir: `${OUT}/addons`, outbase: `${T}/examples/jsm`, entryPoints: addons.map((n) => `${T}/examples/jsm/${n}.js`) });
  fs.copyFileSync(`${T}/LICENSE`, `${OUT}/LICENSE`);
}
const html = path.join(ROOT, 'index.html'), seen = new Set(), map = { three: 'vendor/three/three.module.js' };
(function walk(f) {
  if (seen.has(f)) return; seen.add(f);
  for (const m of fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/(?:^|[;}*/\s])(?:import|export)\b(?:[^'"();]*?\bfrom)?\s*["']([^"']+)["']/g)) {
    const n = m[1].startsWith('.') ? path.posix.join(path.posix.dirname(f), m[1]) : map[m[1]] || m[1].replace('three/addons/', 'vendor/three/addons/');
    if (fs.existsSync(path.join(ROOT, n))) walk(n); else if (!n.startsWith('three')) throw new Error(`${f} imports ${m[1]}?`);
  }
})('src/main.js');
const list = [...seen].map((f) => `  <link rel="modulepreload" href="./${f}" />`).join('\n'), a = '<!-- modules: tools/vendor.mjs -->', b = '<!-- /modules -->', s = fs.readFileSync(html, 'utf8'), i = s.indexOf(a), j = s.indexOf(b);
if (i < 0 || j < 0) throw new Error('index.html has no place for the list');
fs.writeFileSync(html, `${s.slice(0, i + a.length)}\n${list}\n  ${s.slice(j)}`); console.log(seen.size, 'modules listed');
