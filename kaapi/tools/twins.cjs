// node tools/twins.cjs [seconds,seconds,...] [folder] : the same moments of the bot's run through the WebGL2 and the WebGPU renderer, and how far apart the pictures are.
// Without a graphics card this draws on the processor, and takes about a minute for three moments. CHROME names another browser to use. With a folder, the pictures are kept there.
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), R = path.join(__dirname, '..');
const at = (process.argv[2] || '2,21.6').split(',').map(Number), keep = process.argv[3], W = 640, H = 360, kind = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm', json: 'application/json', webp: 'image/webp' };
const flags = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--use-vulkan=swiftshader', '--disable-vulkan-surface', '--enable-unsafe-swiftshader'];
const srv = http.createServer((q, s) => fs.readFile(path.join(R, path.normalize(decodeURIComponent(q.url.split('?')[0]))), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': kind[q.url.split('?')[0].split('.').pop()] || 'application/octet-stream' }); s.end(b); })).listen(0, '127.0.0.1', async () => {
  const pics = {}; let bad = 0;
  for (const api of ['webgl', 'webgpu']) {
    const br = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: flags }), pg = await br.newPage({ viewport: { width: W, height: H } }); pg.on('pageerror', (e) => console.log(e.message)); pg.on('console', (m) => { if (m.type() === 'error') console.log(m.text().slice(0, 300)); });
    await pg.goto(`http://127.0.0.1:${srv.address().port}/index.html?shots&gpu=${api}`); await pg.evaluate(() => window.booted);
    const r = await pg.evaluate(async ({ at, W, H }) => {
      const c = document.getElementById('c'), g = G.gfx, draw = g.render, out = []; c.width = W; c.height = H; G.setMode('watch'); g.q.static = true; g.q.grain = 0; let t = 0; const step = () => { G.frame(1 / 60); t++; };
      for (const s of at) { g.render = () => {}; while (t < Math.round(s * 60) - 4) step(); g.render = draw; for (let i = 0; i < 3; i++) step(); await g.finish(); step(); const k = document.createElement('canvas'); k.width = W; k.height = H; const x = k.getContext('2d'); x.drawImage(c, 0, 0); out.push([k.toDataURL('image/png'), Array.from(x.getImageData(0, 0, W, H).data)]); }
      return { api: g.api, errors: g.errors || 0, out };
    }, { at, W, H });
    if (r.api.replace(/\W/g, '').toLowerCase().startsWith(api) === false) { console.log(`asked for ${api}, got ${r.api}`); bad++; } bad += r.errors; pics[api] = r.out; await br.close();
  }
  at.forEach((s, i) => {
    const a = pics.webgl[i][1], b = pics.webgpu[i][1]; let sum = 0, far = 0; for (let p = 0; p < a.length; p += 4) { const d = [0, 1, 2].map((k) => Math.abs(a[p + k] - b[p + k])); sum += d[0] + d[1] + d[2]; if (Math.max(...d) > 32) far++; }
    const mean = sum / (W * H * 3), share = far / (W * H) * 100, ok = mean < .5 && share < .2; if (!ok) bad++; console.log(`${s} s: ${mean.toFixed(3)} of 255 apart on average, ${share.toFixed(3)} % of pixels clearly different: ${ok ? 'same picture' : 'NOT THE SAME'}`);
    if (keep) for (const api of ['webgl', 'webgpu']) { fs.mkdirSync(keep, { recursive: true }); fs.writeFileSync(path.join(keep, `${api}_${s}.png`), Buffer.from(pics[api][i][0].split(',')[1], 'base64')); }
  });
  srv.close(); process.exit(bad ? 1 : 0);
});
