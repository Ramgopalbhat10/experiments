// Prepares the data the no-GPU renderer starts from, by letting the real game build its world once
// and writing out what it made: heights with lakes and gorges carved in, land cover, tree views.
//   node tools/lite/bake.cjs <out dir> [three package dir]
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..'), OUT = path.resolve(process.argv[2]), THREE_DIR = process.argv[3];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };
fs.mkdirSync(OUT, { recursive: true });
const srv = http.createServer((q, s) => {
  if (q.method === 'POST') {
    const c = []; q.on('data', (d) => c.push(d));
    q.on('end', () => { const f = path.join(OUT, path.basename(q.url)); fs.writeFileSync(f, Buffer.concat(c)); console.log(path.basename(f), fs.statSync(f).size); s.end('ok'); });
    return;
  }
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(f, (e, d) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); s.end(d); });
}).listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 320, height: 180 } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message)); p.on('console', (m) => { if (/^BAKE/.test(m.text()) || m.type() === 'error') console.log(m.text().slice(0, 1500)); });
  if (THREE_DIR) await p.route('**/npm/three@0.186.0/**', (r) => r.fulfill({ path: path.join(THREE_DIR, new URL(r.request().url()).pathname.replace('/npm/three@0.186.0/', '')), contentType: 'text/javascript' }));
  p.setDefaultTimeout(170000);
  await p.goto(`http://127.0.0.1:${srv.address().port}/?cine&q=medium&at=paradise&t=13&scale=1`);
  await p.waitForFunction(() => window.__cine);
  await p.addScriptTag({ path: path.join(__dirname, 'bake-page.js') });
  await p.evaluate((only) => window.__bake(only), process.argv[4] || '');
  await b.close(); process.exit(0);
});
