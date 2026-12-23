/*
 * Runs the game on WebGL and on WebGPU, takes the same pictures and compares every pixel. Needs no graphics card:
 * both run on Chromium's software renderer, so times say nothing about real speed.
 *
 *   npm install && node compare.mjs [--q medium] [--size 640x360] [--out out] [name=place,hour,yaw,pitch,height,season ...]
 *
 * --against webgl compares WebGL with itself: what differs then is chance, not the renderer.
 * Set CHROMIUM to use a Chromium other than Playwright's own. yaw is in degrees from the view on arrival, height in metres above eye level. Writes <out>/<name>-webgl.png, -webgpu.png and -diff.png
 * (differences times 8). The two round differently, which moves single pixels of anything random, so a view
 * fails when any 16-pixel square differs on average by more than 1.5 of 255, or more than 2% of all pixels do.
 */
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..');
const opt = { q: 'medium', size: '640x360', out: 'out' };
let views = [];
for (let a = process.argv.slice(2); a.length;) { const x = a.shift(); if (x.startsWith('--')) opt[x.slice(2)] = a.shift(); else views.push(x); }
if (!views.length) views = ['falls=myrtle,14', 'lake=reflection,9', 'night=reflection,23.5', 'forest=longmire,10', 'winter=paradise,15,0,2,0,winter', 'air=paradise,8,0,-12,900,autumn'];
const [width, height] = opt.size.split('x').map(Number);
fs.mkdirSync(opt.out, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(file, (e, data) => { res.writeHead(e ? 404 : 200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(data); });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

// --use-vulkan=swiftshader matters: without it headless Chromium dies on the first draw to a WebGPU canvas
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let bad = 0;
async function draw(mode) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(180000);
  const complain = (t) => { if (!/GPU stall/.test(t)) { bad++; console.log(`${mode ? 'WebGPU' : 'WebGL'}: ${t.slice(0, 1200)}`); } };
  page.on('pageerror', (e) => complain(e.stack || e.message));
  page.on('console', (m) => /error|warn/.test(m.type()) && complain(m.text()));
  const three = fs.existsSync(path.join(here, 'node_modules/three')) && path.join(here, 'node_modules/three');
  if (three) await page.route('**/npm/three@0.186.0/**', (r) => r.fulfill({ path: path.join(three, new URL(r.request().url()).pathname.replace(/.*three@0\.186\.0\//, '')), contentType: 'text/javascript' }));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html?cine&scale=1&at=paradise&t=13&webgpu=${mode}&q=${opt.q}`);
  await page.waitForFunction(() => window.__cine || /wrong/.test(document.getElementById('load-label')?.textContent || ''));
  const pictures = {};
  for (const v of views) {
    const [name, spec] = v.split('='), t0 = Date.now();
    const url = await page.evaluate(async ([at, hour, yaw = 0, pitch = 2, up = 0, season]) => {
      const R = window.__rainier, C = window.__cine, rad = Math.PI / 180, V = new C.THREE.Vector3();
      if (!C) throw new Error(document.getElementById('load-label').textContent);
      if (season && R.atmo.season !== season) for (const o of [R.atmo, R.vegetation, R.meadow]) o.setSeason(season);
      R.atmo.hours = +hour;
      C.cam = null;
      await R.travel(R.PLACES.find((p) => p.id === at), true);
      C.step(1 / 60);
      R.camera.getWorldDirection(V);
      const a = Math.atan2(V.x, V.z) - yaw * rad, p = pitch * rad, { x, z } = R.controller.pos, y = Math.max(R.hf.heightAt(x, z), R.lakes.levelAt(x, z) ?? -1e9) + 1.7 + +up;
      C.cam = { pos: [x, y, z], look: [x + Math.sin(a) * Math.cos(p) * 100, y + Math.sin(p) * 100, z + Math.cos(a) * Math.cos(p) * 100], fov: 60 };
      for (let i = 0; i < 4; i++) R.paths.update(R.controller.pos, 2);
      for (let i = 0; i < 7; i++) { R.shadows?.touch(); C.step(1 / 60); }   // some work is spread over frames
      return document.getElementById('scene').toDataURL('image/png');   // in the same task as the draw, or the canvas is already cleared
    }, spec.split(','));
    const png = Buffer.from(url.split(',')[1], 'base64');
    fs.writeFileSync(path.join(opt.out, `${name}-${mode ? 'webgpu' : 'webgl'}.png`), png);
    pictures[name] = PNG.sync.read(png);
    console.log(`${mode ? 'WebGPU' : 'WebGL'} ${name} ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  await page.close();
  return pictures;
}
const gl = await draw(0), gpu = await draw(opt.against === 'webgl' ? 0 : 1);
for (const [name, A] of Object.entries(gl)) {
  const B = gpu[name], D = new PNG({ width: A.width, height: A.height });
  let sum = 0, max = 0, off = 0;
  const wide = Math.ceil(A.width / 16), blocks = new Float64Array(wide * Math.ceil(A.height / 16) * 3);
  for (let i = 0; i < A.data.length; i += 4) {
    let worst = 0;
    for (let c = 0; c < 3; c++) { const s = A.data[i + c] - B.data[i + c], d = Math.abs(s), k = i / 4; blocks[((k / A.width >> 4) * wide + (k % A.width >> 4)) * 3 + c] += s / 256; sum += d; worst = Math.max(worst, d); D.data[i + c] = Math.min(255, d * 8); }
    D.data[i + 3] = 255;
    max = Math.max(max, worst);
    if (worst > 2) off++;
  }
  const n = A.width * A.height, share = (100 * off) / n, block = blocks.reduce((m, v) => Math.max(m, Math.abs(v)), 0), fail = share > 2 || block > 1.5;
  if (fail) bad++;
  fs.writeFileSync(path.join(opt.out, `${name}-diff.png`), PNG.sync.write(D));
  console.log(`${fail ? 'DIFFERS ' : 'matches '} ${name}: mean ${(sum / n / 3).toFixed(3)} of 255, largest ${max}, worst square ${block.toFixed(2)}, ${share.toFixed(3)}% of pixels off by more than 2`);
}
await browser.close();
server.close();
process.exit(bad ? 1 : 0);
