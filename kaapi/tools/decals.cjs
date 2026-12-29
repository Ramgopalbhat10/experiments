const { chromium } = require('playwright'); const fs = require('fs'), path = require('path')
;(async () => { const [nm, out] = process.argv.slice(2); const h = path.join(nm, '..', 'decals.tmp.html'); fs.writeFileSync(h, fs.readFileSync(path.join(__dirname, 'decals.html'), 'utf8').replaceAll('NM/', 'node_modules/'))
  const b = await chromium.launch(), p = await b.newPage(); await p.goto('file://' + path.resolve(h)); await p.waitForFunction(() => document.title == 'ok')
  const d = await p.evaluate(() => document.getElementById('c').toDataURL('image/png')); fs.writeFileSync(out, Buffer.from(d.split(',')[1], 'base64')); await b.close() })()
