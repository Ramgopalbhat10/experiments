// Unpacks one piece of the park off the main thread: heights (see heights.cpp) or a grey picture of
// land cover, water flags or fine relief. Closed after use, so nothing decoding needed stays behind.
const N = { FLAG_LAKE: 1, FLAG_RIVER: 2, FLAG_GLACIER: 8 };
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
  async heights({ url, wasm, n }, tell) {
    const [data, { instance }] = await Promise.all([bytes(url, tell), fetch(wasm).then((r) => r.arrayBuffer()).then((b) => WebAssembly.instantiate(b))]);
    const X = instance.exports, base = X.room() + 15 & ~15, out = base + data.length + 15 & ~15, mem = X.memory;
    const more = out + n * n * 2 - mem.buffer.byteLength; if (more > 0) mem.grow(Math.ceil(more / 65536));
    new Uint8Array(mem.buffer, base).set(data); X.unpack(base, out, n);
    const q = new Uint16Array(mem.buffer, out, n * n), h = new Float32Array(n * n); for (let i = 0; i < h.length; i++) h[i] = q[i] / 10;
    return [h];
  },
  /** Forest, meadow and snow one below the other, and what the flags say about water. */
  async cover({ url, flags, n }, tell) {
    const [p, f] = await Promise.all([grey(url, tell), grey(flags, () => {})]), m = n * n, c = new Uint8Array(m * 4), river = new Float32Array(m), tmp = new Float32Array(m), rip = new Uint8Array(m), r = 3, at = (v) => (v < 0 ? 0 : v >= n ? n - 1 : v);
    for (let i = 0, j = 0; i < m; i++, j += 4) {
      const w = (f[i] = f[i] / 16 + 0.5 | 0); c[j] = p[i]; c[j + 1] = p[i + m]; c[j + 2] = p[i + 2 * m]; c[j + 3] = w & N.FLAG_RIVER ? 255 : w & N.FLAG_LAKE ? 110 : 0; river[i] = w & N.FLAG_RIVER ? 1 : 0;
    }
    // where alders and cottonwoods line the valley floors: the rivers, blurred
    for (let z = 0; z < n; z++) { let a = 0; for (let x = -r; x <= r; x++) a += river[z * n + at(x)]; for (let x = 0; x < n; x++) { tmp[z * n + x] = a / (2 * r + 1); a += river[z * n + at(x + r + 1)] - river[z * n + at(x - r)]; } }
    const sum = new Float32Array(n); for (let z = -r; z <= r; z++) for (let x = 0; x < n; x++) sum[x] += tmp[at(z) * n + x];
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { rip[z * n + x] = Math.max(0, Math.min(255, sum[x] / (2 * r + 1) * 600)); sum[x] += tmp[at(z + r + 1) * n + x] - tmp[at(z - r) * n + x]; }
    return [c, f, rip];
  },
  /** Fine relief at n x n; given up where a lake lies (the page sees to that). */
  async relief({ url }, tell) { return [await grey(url, tell)]; },
};
onmessage = async ({ data: m }) => {
  try { const r = await DO[m.do](m, (p) => postMessage({ part: p })); postMessage({ out: r }, r.map((a) => a.buffer)); } catch (e) { postMessage({ error: String(e.message || e) }); }
};
