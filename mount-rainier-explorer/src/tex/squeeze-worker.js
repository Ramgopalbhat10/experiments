// Fetches a picture (or takes pixels) and turns it into a graphics card's own format, all mip levels (src/blood/squeeze.blood).
import { blood } from '../blood/park.js';
let gl; const up = blood();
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
let chain = up;
onmessage = ({ data: m }) => {
  if (m.end) { gl?.getExtension('WEBGL_lose_context')?.loseContext(); close(); return; }
  chain = chain.then(async () => {
    const { px, w, h } = m.px ? m : await read(m), { x } = await up, ch = m.ch || 4, room = w * h * ch, most = Math.ceil(w * h * 1.4) + 4096, base = x.blood_alloc(room, 16) >>> 0, out = x.blood_alloc(most, 16) >>> 0;
    if (!base || !out) throw new Error('out of memory');
    const M = new Uint8Array(x.memory.buffer, base, room); if (m.flip) for (let y = 0, r = w * ch; y < h; y++) M.set(px.subarray(y * r, y * r + r), (h - 1 - y) * r); else M.set(px);
    const n = x.park_squeeze(base, room, w, h, ch, m.format, m.srgb ? 1 : 0, out, most) >>> 0, o = new Uint8Array(x.memory.buffer, out, n).slice();
    let seen = null; if (m.back) { x.park_unpack(out, n, base, room, w, h); seen = new Uint8Array(x.memory.buffer, base, w * h).slice(); }
    x.blood_free(base, room); x.blood_free(out, most);
    postMessage({ id: m.id, out: o, w, h, seen }, seen ? [o.buffer, seen.buffer] : [o.buffer]);
  }).catch((e) => postMessage({ id: m.id, error: String(e.message || e) }));
};
