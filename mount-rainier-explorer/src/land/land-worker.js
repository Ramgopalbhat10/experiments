// Unpacks one piece of the park off the main thread: its heights or a grey picture of land cover, water flags or
// fine relief. The work itself is written in Blood (src/blood). Closed after use, so nothing it needed stays behind.
import { blood } from '../blood/park.js';
async function bytes(url, tell) {
  const r = await fetch(url); if (!r.ok) throw new Error(`Failed to load ${url}: ${r.status}`);
  if (!r.body) return new Uint8Array(await r.arrayBuffer());
  const total = +r.headers.get('content-length') || 0, parts = [], it = r.body.getReader(); let got = 0;
  for (;;) { const { done, value } = await it.read(); if (done) break; parts.push(value); got += value.length; if (total) tell(Math.min(1, got / total)); }
  const o = new Uint8Array(got); let p = 0; for (const a of parts) { o.set(a, p); p += a.length; }
  return o;
}
async function grey(url, tell) {
  const b = await createImageBitmap(new Blob([await bytes(url, tell)], { type: 'image/webp' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), { width: w, height: h } = b;
  const c = new OffscreenCanvas(w, 512), g = c.getContext('2d', { willReadFrequently: true }), o = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 512) { g.drawImage(b, 0, -y); const d = g.getImageData(0, 0, w, Math.min(512, h - y)).data; for (let i = 0, j = y * w; i < d.length; i += 4) o[j++] = d[i]; }   // in strips: the whole picture would need four times its size
  b.close(); return o;
}
const DO = {
  /** Sixteenths of a metre above 300 m, two bytes each. */
  async heights({ url, n }, tell) {
    const [data, B] = await Promise.all([bytes(url, tell), blood()]), h = new Uint16Array(n * n);
    B.call('park_heights', [data, B.out(h)], n); return [h];
  },
  /** Forest, meadow and snow one below the other, and what the flags say about water. `pack`: in the small form (cells.blood). */
  async cover({ url, flags, n, pack }, tell) {
    const [p, f, B] = await Promise.all([grey(url, tell), grey(flags, () => {}), blood()]), m = n * n, c = new Uint8Array(m * 4), banks = new Uint8Array(m / 4);
    B.call('park_cover', [p, B.both(f), B.out(c), B.out(banks)], n);
    if (!pack) return [c, f, banks];
    const o = new Uint8Array(m * 5 + n * n / 64 * 14 + 400), used = B.call('park_pack', [c, f, B.out(o)], n); if (!used) throw new Error('cover'); return [o.slice(0, used), banks];
  },
  /** Fine relief at n x n; given up where a lake lies (the page sees to that). */
  async relief({ url }, tell) { return [await grey(url, tell)]; },
};
onmessage = async ({ data: m }) => {
  try { const r = await DO[m.do](m, (p) => postMessage({ part: p })); postMessage({ out: r }, r.map((a) => a.buffer)); } catch (e) { postMessage({ error: String(e.message || e) }); }
};
