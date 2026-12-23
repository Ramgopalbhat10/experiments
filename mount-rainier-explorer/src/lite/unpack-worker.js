// Turns the no-GPU renderer's pictures into the arrays its engine reads. Runs only while the game loads:
// several at once, writing straight into the engine's memory where that is shared, and closed after,
// so that everything decoding leaves behind goes with them.
let mem = null;
const root = Uint8Array.from({ length: 256 }, (_, i) => { const c = i / 255; return Math.round(Math.sqrt(c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 255); });
async function pixels(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const b = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(b, 0, 0); b.close(); const o = g.getImageData(0, 0, c.width, c.height); c.width = c.height = 0; return o;
}
const GAIN = { near_grass: 1.13, mid_grass: 1.13, tuft: 1.13, near_heath: 1.06, mid_heath: 1.06 };
const out = (p, n) => (mem ? new Uint8Array(mem.buffer, p, n) : new Uint8Array(n));

/** Half as wide and high, for machines short of memory. */
function shrink(a, w, h, at) {
  const W = w >> 1, H = h >> 1, r = w * 4, o = out(at, W * H * 4);
  for (let y = 0, j = 0; y < H; y++) for (let x = 0; x < W; x++) for (let i = (y * w + x) * 8, e = i + 4; i < e; i++) o[j++] = (a[i] + a[i + 4] + a[i + r] + a[i + r + 4] + 2) >> 2;
  return o;
}

const DO = {
  /** The same channels, fewer of them. */
  async plain({ url, k, at }) {
    const d = (await pixels(url)).data, o = out(at, d.length / 4 * k);
    for (let i = 0, j = 0; i < d.length; i += 4) for (let c = 0; c < k; c++) o[j++] = d[i + c];
    return [o];
  },
  /** Satellite colour, square-rooted into 16 bits. */
  async sat({ url, at }) {
    const S = (await pixels(url)).data, n = S.length / 4, o = mem ? new Uint16Array(mem.buffer, at, n) : new Uint16Array(n);
    for (let i = 0, j = 0; i < S.length; i += 4, j++) o[j] = (root[S[i]] * 31 + 127) / 255 << 11 | (root[S[i + 1]] * 63 + 127) / 255 << 5 | (root[S[i + 2]] * 31 + 127) / 255;
    return [o];
  },
  async normals({ url, at }) {
    const G = (await pixels(url)).data, N = out(at, G.length);
    for (let i = 0; i < G.length; i += 4) { N[i] = G[i]; N[i + 1] = G[i + 1]; N[i + 2] = 255; N[i + 3] = G[i + 2]; }
    return [N];
  },
  /** Cut plants' views from a sheet: colour times coverage, as the engine wants it. */
  async sheet({ url, list, half }) {
    const [C, N] = await Promise.all([pixels(`${url}_c.webp`), pixels(`${url}_n.webp`)]), c = C.data, n = N.data, res = [];
    for (const { k, q, at } of list) {
      const w = q.cw * q.az, h = q.ch * 3, w2 = w >> 1, h2 = h >> 1, a = half ? new Uint8Array(w * h * 4) : out(at[0], w * h * 4), d = half ? new Uint8Array(w2 * h2 * 4) : out(at[1], w2 * h2 * 4), soft = /grass|heath|shrub|fern|bush|tuft|flower|herb|sorrel|sprig|leafy/.test(k), gain = GAIN[k] || 1;
      for (let y = 0; y < h; y++) {
        let i = ((q.y + y) * C.width + q.x) * 4, o = y * w * 4; const up = (q.ch - 1 - y % q.ch) / q.ch, low = soft && up < 0.3, reach = y < q.ch ? 0.16 : 0.2;
        for (let x = 0; x < w; x++, i += 4, o += 4) {
          let t = c[i + 3]; if (!t) { a[o] = a[o + 1] = a[o + 2] = a[o + 3] = 0; continue; }
          if (low) { const f = (up + 0.02 - 0.1 * Math.abs(Math.sin(x * 0.71 + Math.sin(x * 0.23) * 3))) / reach; if (f < 1) t = f <= 0 ? 0 : t * f; }   // no plant ends in a straight line: its foot thins out into the ground
          const G = t * gain / 255; a[o] = Math.min(t, c[i] * G + 0.5); a[o + 1] = Math.min(t, c[i + 1] * G + 0.5); a[o + 2] = Math.min(t, c[i + 2] * G + 0.5); a[o + 3] = t;
        }
      }
      // which way things face is kept at half the size: nobody can tell
      const r = C.width * 4; for (let y = 0, o = 0; y < h2; y++) { let i = ((q.y + y * 2) * C.width + q.x) * 4; for (let x = 0; x < w2; x++, i += 8, o += 4) { for (let e = 0; e < 3; e++) d[o + e] = (n[i + e] + n[i + e + 4] + n[i + e + r] + n[i + e + r + 4] + 2) >> 2; d[o + 3] = 255; } }
      if (half) res.push(shrink(a, w, h, at[0]), shrink(d, w2, h2, at[1])); else res.push(a, d);
    }
    return res;
  },
};
onmessage = async ({ data: m }) => {
  if (m.memory) { mem = m.memory; return; }
  try { const r = await DO[m.do](m); postMessage({ id: m.id, out: mem ? null : r }, mem ? [] : r.map((a) => a.buffer)); } catch (e) { postMessage({ id: m.id, error: String(e.stack || e) }); }
};
