/*
 * Do the translated shaders give the same picture? Draws noise, rock and terrain height with the game's
 * GLSL on WebGL and with translate.mjs's output on WebGPU, and compares them pixel by pixel.
 *
 *   npm install && node compare.mjs      (needs Playwright with Chromium; software rendering will do)
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from './translate.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = import.meta.dirname, root = path.join(here, '..', '..'), tsl = build();
const server = http.createServer(async (q, r) => {
  const u = path.normalize(q.url.split('?')[0]);
  const f = u === '/' ? path.join(here, 'compare.html') : u.startsWith('/node_modules/') ? path.join(here, u) : path.join(root, u);
  try { const d = u === '/common.tsl.js' ? tsl : await readFile(f); r.writeHead(200, { 'content-type': u === '/' ? 'text/html' : 'text/javascript' }); r.end(d); } catch { r.writeHead(404); r.end(); }
}).listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto(`http://127.0.0.1:${server.address().port}/`);
  await p.waitForFunction('window.ready', null, { timeout: 20000 });
  const o = await p.evaluate(() => window.run()); console.log(o);
  const bad = o.backend !== 'WebGPUBackend' || Object.values(o).some((v) => v.over1pct > 0);
  await b.close(); server.close(); console.log(bad ? 'DIFFERENT' : 'identical'); process.exit(bad ? 1 : 0);
});
