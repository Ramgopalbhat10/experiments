// Fetches a picture (or takes pixels) and turns it into a graphics card's own format, all mip levels (squeeze.cpp).
let X, mem, gl;
const up = async (wasm) => { X = (await WebAssembly.instantiate(await (await fetch(wasm)).arrayBuffer())).instance.exports; mem = X.memory; };
/** Exact pixels: a 2D canvas multiplies colour by alpha and back, which rounds normals off and loses the colour beyond a leaf's edge. */
function exact(b) {
  if (gl === undefined) gl = new OffscreenCanvas(4, 4).getContext('webgl2');
  if (!gl) return null;
  const { width: w, height: h } = b, t = gl.createTexture(), f = gl.createFramebuffer(), px = new Uint8Array(w * h * 4);
  gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, b);
  gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; if (ok) gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.deleteFramebuffer(f); gl.deleteTexture(t); return ok && !gl.getError() ? px : null;
}
async function read({ url, max, shrink = 1, alpha }) {
  const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const blob = await r.blob(), o = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }; let b = await createImageBitmap(blob, o);
  const k = Math.min(1 / shrink, (max || 1e5) / Math.max(b.width, b.height)); if (k < 1) { const w = b.width * k, h = b.height * k; b.close(); b = await createImageBitmap(blob, { ...o, resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }); }
  const { width: w, height: h } = b; let px = alpha ? exact(b) : null;
  if (!px) { const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(b, 0, 0); px = g.getImageData(0, 0, w, h).data; }
  b.close(); return { px, w, h };
}
let chain = Promise.resolve();
onmessage = ({ data: m }) => {
  if (m.wasm) { chain = up(m.wasm); return; }
  if (m.end) { gl?.getExtension('WEBGL_lose_context')?.loseContext(); close(); return; }
  chain = chain.then(async () => {
    const { px, w, h } = m.px ? m : await read(m), ch = m.ch || 4, base = X.room() + 63 & ~63, room = w * h * ch, out = base + room + 63 & ~63, most = Math.ceil(w * h * 1.4) + 4096, more = out + most - mem.buffer.byteLength;
    if (more > 0) mem.grow(Math.ceil(more / 65536));
    const M = new Uint8Array(mem.buffer, base, room); if (m.flip) for (let y = 0, r = w * ch; y < h; y++) M.set(px.subarray(y * r, y * r + r), (h - 1 - y) * r); else M.set(px);
    const n = X.squeeze(base, w, h, ch, m.format, m.srgb ? 1 : 0, 0, out), o = new Uint8Array(mem.buffer, out, n).slice();
    let seen = null; if (m.back) { X.unpack4(out, w, h, base); seen = new Uint8Array(mem.buffer, base, w * h).slice(); }
    postMessage({ id: m.id, out: o, w, h, seen }, seen ? [o.buffer, seen.buffer] : [o.buffer]);
  }).catch((e) => postMessage({ id: m.id, error: String(e.message || e) }));
};
