import * as THREE from 'three';
import { pixels } from '../tex/squeeze.js';
import { clamp, smoothstep } from '../core/noise.js';

export const FLAG_LAKE = 1;
export const FLAG_RIVER = 2;
export const FLAG_ROAD = 4;
export const FLAG_GLACIER = 8;

/** A piece of the park, unpacked by a worker of its own (src/land). */
const piece = (m, tell) => new Promise((ok, no) => {
  const w = new Worker(new URL('../land/land-worker.js', import.meta.url), { type: 'module' }), end = (f, v) => { w.terminate(); f(v); };
  w.onmessage = ({ data: d }) => { if (d.out) end(ok, d.out); else if (d.error) end(no, new Error(d.error)); else tell?.(d.part); };
  w.onerror = (e) => end(no, new Error(e.message || 'land'));
  w.postMessage(m);
});

function crW(t, out) {
  const t2 = t * t, t3 = t2 * t;
  out[0] = -0.5 * t3 + t2 - 0.5 * t;
  out[1] = 1.5 * t3 - 2.5 * t2 + 1;
  out[2] = -1.5 * t3 + 2 * t2 + 0.5 * t;
  out[3] = 0.5 * t3 - 0.5 * t2;
}
const WX = new Float64Array(4), WZ = new Float64Array(4);

/**
 * CPU-side copy of the baked terrain, plus GPU textures derived from it.
 * World frame: x = east (m), z = south (m), origin at the centre of the bake.
 */
export class Heightfield {
  constructor(meta) {
    this.meta = meta;
    this.res = meta.res;
    this.cell = meta.cell;
    this.size = meta.size;
    this.half = meta.size / 2;
    // finely shaped areas that override the survey: { x0, z0, x1, z1, height(x, z, base) } (cascades.js)
    this.patches = [];
  }

  /** `lean`: whoever draws works normals out for itself (the no-GPU renderer), so none are kept. */
  async load(base, progress = () => {}, { detail = true, lean = false } = {}) {
    const n = this.res, at = (f) => new URL(`${base}/${f}`, location.href).href, wasm = new URL('../land/heights.wasm', import.meta.url).href;
    const [[heights], [cover, flags, riparian], relief] = await Promise.all([
      piece({ do: 'heights', url: at('heights.bin'), wasm, n }, (p) => progress(0, p)),
      piece({ do: 'cover', url: at('cover.webp'), flags: at('flags.webp'), n }, (p) => progress(1, p)),
      detail ? piece({ do: 'relief', url: at('relief.webp') }).catch(() => null) : null,
    ]);
    Object.assign(this, { heights, cover, flags, riparian });
    this.shared = lean;
    if (!lean) this._buildTextures();
    if (relief) this._buildDetail(relief[0]);
  }

  /**
   * Fine relief: USGS 3DEP at ~10 m minus our 20 m surface (tools/build_detail.py),
   * added to every height on the CPU and in the terrain shader. None under lakes.
   */
  _buildDetail(d) {
    const D = (this.dRes = Math.sqrt(d.length));
    this.dCell = this.size / D;
    this.detail = d;
    const R = this.res, k = D / R, flags = this.flags;
    for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) if (flags[j * R + i] & FLAG_LAKE) for (let y = j * k; y < (j + 1) * k; y++) d.fill(128, y * D + i * k, y * D + (i + 1) * k);
    // (the card reads it packed: the page then stands on exactly what the card shows)
    if (!this.shared) this.detailTex = pixels(this._shaped.then(() => this.detail), D, D, { use: 'one', ch: 1, back: (seen) => { this.detail = seen; } });
  }

  /** Fine-relief offset (m) at a world point, bilinear like the GPU's filtering. */
  detailAt(x, z) {
    const d = this.detail;
    if (!d) return 0;
    const D = this.dRes;
    const gx = clamp((x + this.half) / this.dCell - 0.5, 0, D - 1.001);
    const gz = clamp((z + this.half) / this.dCell - 0.5, 0, D - 1.001);
    const ix = Math.floor(gx), iz = Math.floor(gz);
    const fx = gx - ix, fz = gz - iz;
    const i00 = iz * D + ix;
    const a = d[i00], b = d[i00 + 1], c = d[i00 + D], e = d[i00 + D + 1];
    return (((a + (b - a) * fx) * (1 - fz) + (c + (e - c) * fx) * fz) - 128) * 0.1;
  }

  /** Read the park from memory shared with the no-GPU renderer; the copies here can go. */
  share(buffer, at) {
    for (const k in at) { const a = this[k]; this[k] = new a.constructor(buffer, at[k], a.length); }
  }

  /** The slope of the surveyed surface, eased between its 20 m cells as the card does it. */
  _normalFrom(x, z, out) {
    const R = this.res, h = this.heights, gx = clamp((x + this.half) / this.cell - 0.5, 0, R - 1.001), gz = clamp((z + this.half) / this.cell - 0.5, 0, R - 1.001);
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
    out.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const a = i + (k & 1), b = j + (k >> 1), w = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fz : 1 - fz), c = b * R;
      const dx = (h[c + Math.min(a + 1, R - 1)] - h[c + Math.max(a - 1, 0)]) / (2 * this.cell), dz = (h[Math.min(b + 1, R - 1) * R + a] - h[Math.max(b - 1, 0) * R + a]) / (2 * this.cell), q = w / Math.sqrt(dx * dx + 1 + dz * dz);
      out.x -= dx * q; out.y += q; out.z -= dz * q;
    }
    return out.normalize();
  }

  /**
   * What the graphics card gets. Heights in steps of 1/16 m, two bytes each; and one texture of three layers with
   * everything else per 20 m: forest and meadow; snow, water (up from the middle) or glacier (down from it); slope.
   */
  _buildTextures() {
    const R = this.res, P = (this.packed = new Uint8Array(R * R * 2));
    this._packHeights(0, R - 1, 0, R - 1);
    const ht = this.heightTex = new THREE.DataTexture(P, R, R, THREE.RGFormat, THREE.UnsignedByteType);
    ht.needsUpdate = true;
    ht.onUpdate = () => { ht.image.data = this.packed = ht.onUpdate = null; };   // (once on the card)
    this._shaped = new Promise((ok) => { this._seal = ok; });
    this.coverTex = pixels([0, 1, 2].map((k) => this._shaped.then(() => this._layer(k))), R, R, { use: 'two', ch: 2, sharp: 4 });
  }

  /** Call once the ground has its final shape (`carve`): packs its textures. */
  async seal() {
    if (this.shared) return;
    this._seal();
    await this.detailTex?.userData.ready;
  }

  _packHeights(j0, j1, i0, i1) {
    const R = this.res, h = this.heights, P = this.packed;
    for (let j = j0; j <= j1; j++) for (let i = i0, k = j * R + i0; i <= i1; i++, k++) {
      const v = Math.max(0, Math.min(65535, Math.round((h[k] - 300) * 16)));
      P[k * 2] = v >> 8; P[k * 2 + 1] = v & 255; h[k] = v / 16 + 300;
    }
  }

  _layer(k) {
    const R = this.res, n = R * R, o = new Uint8Array(n * 2), c = this.cover, f = this.flags, h = this.heights;
    if (k === 0) for (let i = 0; i < n; i++) { o[i * 2] = c[i * 4]; o[i * 2 + 1] = c[i * 4 + 1]; }
    else if (k === 1) for (let i = 0; i < n; i++) { o[i * 2] = c[i * 4 + 2]; o[i * 2 + 1] = f[i] & FLAG_GLACIER ? 0 : 127.5 + c[i * 4 + 3] / 2; }
    else for (let z = 0; z < R; z++) {
      const u = Math.max(z - 1, 0) * R, d = Math.min(z + 1, R - 1) * R, r = z * R;
      for (let x = 0; x < R; x++) {
        const dx = (h[r + Math.min(x + 1, R - 1)] - h[r + Math.max(x - 1, 0)]) / (2 * this.cell), dz = (h[d + x] - h[u + x]) / (2 * this.cell), q = 127.5 / Math.sqrt(dx * dx + 1 + dz * dz), i = (r + x) * 2;
        o[i] = 128 - dx * q; o[i + 1] = 128 - dz * q;
      }
    }
    return o;
  }

  /**
   * Edit terrain inside a world-space box: fn(x, z, h) -> new height.
   * Updates the page's copy and what the card is given at `seal()`.
   */
  carve(minX, minZ, maxX, maxZ, fn) {
    const R = this.res, c = this.cell;
    const i0 = clamp(Math.floor((minX + this.half) / c), 0, R - 1), i1 = clamp(Math.ceil((maxX + this.half) / c), 0, R - 1);
    const j0 = clamp(Math.floor((minZ + this.half) / c), 0, R - 1), j1 = clamp(Math.ceil((maxZ + this.half) / c), 0, R - 1);
    const D = this.dRes, k = D / R;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * c - this.half, z = (j + 0.5) * c - this.half;
        const h0 = this.heights[j * R + i], h1 = fn(x, z, h0);
        this.heights[j * R + i] = h1;
        // shaped ground (shores, gorges) keeps the shape it was given: no fine relief on top
        if (this.detail && Math.abs(h1 - h0) > 0.02) {
          for (let dj = -1; dj <= k; dj++) for (let di = -1; di <= k; di++) {
            const y = clamp(j * k + dj, 0, D - 1), xx = clamp(i * k + di, 0, D - 1);
            this.detail[y * D + xx] = 128;
          }
        }
      }
    }
    if (this.packed) this._packHeights(j0, j1, i0, i1);
  }

  inside(x, z, margin = 0) {
    return Math.abs(x) < this.half - margin && Math.abs(z) < this.half - margin;
  }

  _texel(ix, iz) {
    const R = this.res;
    ix = ix < 0 ? 0 : ix >= R ? R - 1 : ix;
    iz = iz < 0 ? 0 : iz >= R ? R - 1 : iz;
    return this.heights[iz * R + ix];
  }

  /** Bicubic (Catmull-Rom) height plus fine relief; identical to the terrain shader. */
  heightAt(x, z) {
    const h = this.baseHeightAt(x, z), L = this.patches;
    let y = h, hit = false;
    // two falls on one creek carve into the same ground: whichever cuts deeper has it
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      if (x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1) { const q = p.height(x, z, h); y = hit ? Math.min(y, q) : q; hit = true; }
    }
    return y;
  }

  /** The surveyed surface alone, without the waterfall gorges cut into it. */
  baseHeightAt(x, z) {
    const gx = (x + this.half) / this.cell - 0.5;
    const gz = (z + this.half) / this.cell - 0.5;
    const ix = Math.floor(gx), iz = Math.floor(gz);
    crW(gx - ix, WX);
    crW(gz - iz, WZ);
    let h = 0;
    for (let j = 0; j < 4; j++) {
      const zz = iz - 1 + j;
      h += WZ[j] * (this._texel(ix - 1, zz) * WX[0] + this._texel(ix, zz) * WX[1] +
        this._texel(ix + 1, zz) * WX[2] + this._texel(ix + 2, zz) * WX[3]);
    }
    return h + this.detailAt(x, z);
  }

  _idx(x, z) {
    const R = this.res;
    const ix = clamp(Math.floor((x + this.half) / this.cell), 0, R - 1);
    const iz = clamp(Math.floor((z + this.half) / this.cell), 0, R - 1);
    return iz * R + ix;
  }

  flagsAt(x, z) {
    return this.flags[this._idx(x, z)];
  }

  /** Bilinear sample of a byte channel (0..1). */
  _bilinear(arr, stride, off, x, z) {
    const R = this.res;
    const gx = clamp((x + this.half) / this.cell - 0.5, 0, R - 1.001);
    const gz = clamp((z + this.half) / this.cell - 0.5, 0, R - 1.001);
    const ix = Math.floor(gx), iz = Math.floor(gz);
    const fx = gx - ix, fz = gz - iz;
    const i00 = (iz * R + ix) * stride + off;
    const a = arr[i00], b = arr[i00 + stride];
    const c = arr[i00 + R * stride], d = arr[i00 + R * stride + stride];
    return ((a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz) / 255;
  }

  forestAt(x, z) { return this._bilinear(this.cover, 4, 0, x, z); }
  meadowAt(x, z) { return this._bilinear(this.cover, 4, 1, x, z); }
  snowAt(x, z) { return this._bilinear(this.cover, 4, 2, x, z); }
  waterAt(x, z) { return this._bilinear(this.cover, 4, 3, x, z); }
  riparianAt(x, z) { return this._bilinear(this.riparian, 1, 0, x, z); }

  normalAt(x, z, out = new THREE.Vector3()) {
    for (const p of this.patches) {
      if (x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1) {
        const e = 0.8;
        return out.set(this.heightAt(x - e, z) - this.heightAt(x + e, z), 2 * e, this.heightAt(x, z - e) - this.heightAt(x, z + e)).normalize();
      }
    }
    return this._normalFrom(x, z, out);
  }

  /** Slope from the analytic surface (0 = flat, 1 = vertical). */
  slopeAt(x, z) {
    const e = 2;
    const dx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const dz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return 1 - 1 / Math.sqrt(1 + dx * dx + dz * dz);
  }
}
