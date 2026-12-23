import * as THREE from 'three';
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
    this._buildNormals();
    this._buildTextures();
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
    const tex = new THREE.DataTexture(d, D, D, THREE.RedFormat, THREE.UnsignedByteType);
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    this.detailTex = tex;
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
    this.heightTex.image.data = this.heights; this.coverTex.image.data = this.cover; if (this.detailTex) this.detailTex.image.data = this.detail;
    this.shared = true;
  }

  /** What `normals` holds, straight from the heights. */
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

  _buildNormals(z0 = 0, z1 = this.res - 1, x0 = 0, x1 = this.res - 1) {
    if (this.shared) return;
    const R = this.res, h = this.heights, c = this.cell;
    const nrm = this.normals || (this.normals = new Uint8Array(R * R * 4));
    for (let z = z0; z <= z1; z++) {
      const zu = Math.max(z - 1, 0) * R, zd = Math.min(z + 1, R - 1) * R, zr = z * R;
      for (let x = x0; x <= x1; x++) {
        const xl = Math.max(x - 1, 0), xr = Math.min(x + 1, R - 1);
        const dx = (h[zr + xr] - h[zr + xl]) / (2 * c);
        const dz = (h[zd + x] - h[zu + x]) / (2 * c);
        const inv = 1 / Math.sqrt(dx * dx + 1 + dz * dz);
        const i = (zr + x) * 4;
        nrm[i] = (-dx * inv * 0.5 + 0.5) * 255;
        nrm[i + 1] = inv * 255;
        nrm[i + 2] = (-dz * inv * 0.5 + 0.5) * 255;
        nrm[i + 3] = this.flags[zr + x] & FLAG_GLACIER ? 255 : 0;
      }
    }
  }

  _buildTextures() {
    const R = this.res;
    const ht = new THREE.DataTexture(this.heights, R, R, THREE.RedFormat, THREE.FloatType);
    ht.minFilter = ht.magFilter = THREE.NearestFilter;
    ht.generateMipmaps = false;
    ht.needsUpdate = true;
    this.heightTex = ht;

    const ct = new THREE.DataTexture(this.cover, R, R, THREE.RGBAFormat);
    ct.minFilter = THREE.LinearMipmapLinearFilter;
    ct.magFilter = THREE.LinearFilter;
    ct.generateMipmaps = true;
    ct.anisotropy = 4;
    ct.needsUpdate = true;
    this.coverTex = ct;

    if (this.shared) return;
    const nt = new THREE.DataTexture(this.normals, R, R, THREE.RGBAFormat);
    nt.minFilter = THREE.LinearMipmapLinearFilter;
    nt.magFilter = THREE.LinearFilter;
    nt.generateMipmaps = true;
    nt.anisotropy = 4;
    nt.needsUpdate = true;
    this.normalTex = nt;
  }

  /**
   * Edit terrain inside a world-space box: fn(x, z, h) -> new height.
   * Updates the CPU copy, the GPU height texture and the normals.
   */
  carve(minX, minZ, maxX, maxZ, fn) {
    const R = this.res, c = this.cell;
    const i0 = clamp(Math.floor((minX + this.half) / c), 0, R - 1), i1 = clamp(Math.ceil((maxX + this.half) / c), 0, R - 1);
    const j0 = clamp(Math.floor((minZ + this.half) / c), 0, R - 1), j1 = clamp(Math.ceil((maxZ + this.half) / c), 0, R - 1);
    const D = this.dRes, k = D / R;
    let flat = false;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * c - this.half, z = (j + 0.5) * c - this.half;
        const h0 = this.heights[j * R + i], h1 = fn(x, z, h0);
        this.heights[j * R + i] = h1;
        // shaped ground (shores, gorges) keeps the shape it was given: no fine relief on top
        if (this.detail && Math.abs(h1 - h0) > 0.02) {
          flat = true;
          for (let dj = -1; dj <= k; dj++) for (let di = -1; di <= k; di++) {
            const y = clamp(j * k + dj, 0, D - 1), xx = clamp(i * k + di, 0, D - 1);
            this.detail[y * D + xx] = 128;
          }
        }
      }
    }
    if (flat) this.detailTex.needsUpdate = true;
    this._buildNormals(Math.max(0, j0 - 1), Math.min(R - 1, j1 + 1), Math.max(0, i0 - 1), Math.min(R - 1, i1 + 1));
    this.heightTex.needsUpdate = true;
    if (this.normalTex) this.normalTex.needsUpdate = true;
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
    if (this.shared) return this._normalFrom(x, z, out);
    const nx = this._bilinear(this.normals, 4, 0, x, z) * 2 - 1;
    const ny = this._bilinear(this.normals, 4, 1, x, z);
    const nz = this._bilinear(this.normals, 4, 2, x, z) * 2 - 1;
    return out.set(nx, ny, nz).normalize();
  }

  /** Slope from the analytic surface (0 = flat, 1 = vertical). */
  slopeAt(x, z) {
    const e = 2;
    const dx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const dz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return 1 - 1 / Math.sqrt(1 + dx * dx + dz * dz);
  }
}
