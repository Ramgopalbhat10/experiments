import * as THREE from 'three';
import { clamp, smoothstep } from '../core/noise.js';

export const FLAG_LAKE = 1;
export const FLAG_RIVER = 2;
export const FLAG_ROAD = 4;
export const FLAG_GLACIER = 8;

async function decodePNG(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  const total = +res.headers.get('content-length') || 0;
  let blob;
  if (res.body && total && onProgress) {
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress(got / total);
    }
    blob = new Blob(chunks, { type: 'image/png' });
  } else {
    blob = await res.blob();
  }
  let bmp;
  try {
    bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch {
    bmp = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = URL.createObjectURL(blob);
    });
  }
  const w = bmp.width, h = bmp.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  return { w, h, data: ctx.getImageData(0, 0, w, h).data };
}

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

  async load(base, progress = () => {}, { detail = true } = {}) {
    const [t, lc, dt] = await Promise.all([
      decodePNG(`${base}/terrain.png`, (p) => progress(0, p)),
      decodePNG(`${base}/landcover.png`, (p) => progress(1, p)),
      detail ? decodePNG(`${base}/detail.webp`).catch(() => null) : null,
    ]);
    const n = this.res * this.res;
    const heights = (this.heights = new Float32Array(n));
    const flags = (this.flags = new Uint8Array(n));
    const cover = (this.cover = new Uint8Array(n * 4));
    for (let i = 0; i < n; i++) {
      heights[i] = (t.data[i * 4] * 256 + t.data[i * 4 + 1]) / 10;
      flags[i] = t.data[i * 4 + 2];
      cover[i * 4] = lc.data[i * 4];
      cover[i * 4 + 1] = lc.data[i * 4 + 1];
      cover[i * 4 + 2] = lc.data[i * 4 + 2];
      cover[i * 4 + 3] = flags[i] & FLAG_RIVER ? 255 : flags[i] & FLAG_LAKE ? 110 : 0;
    }
    this._buildNormals();
    this._buildRiparian();
    this._healMeadow();
    this._buildTextures();
    if (dt) this._buildDetail(dt);
  }

  /**
   * Fine relief: USGS 3DEP at ~10 m minus our 20 m surface (tools/build_detail.py),
   * added to every height on the CPU and in the terrain shader. None under lakes.
   */
  _buildDetail(img) {
    const D = (this.dRes = img.w), n = D * D;
    this.dCell = this.size / D;
    const d = (this.detail = new Uint8Array(n));
    const R = this.res, k = R / D;
    for (let j = 0; j < D; j++) {
      for (let i = 0; i < D; i++) {
        const lake = this.flags[Math.floor(j * k) * R + Math.floor(i * k)] & FLAG_LAKE;
        d[j * D + i] = lake ? 128 : img.data[(j * D + i) * 4];
      }
    }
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
    this.normalTex.image.data = this.normals = null; this.shared = true;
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

  _buildRiparian() {
    // Box-blurred river mask: where alders & cottonwoods line the valley floors.
    const R = this.res, r = 3;
    const src = new Float32Array(R * R);
    for (let i = 0; i < R * R; i++) src[i] = this.flags[i] & FLAG_RIVER ? 1 : 0;
    const tmp = new Float32Array(R * R);
    for (let z = 0; z < R; z++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += src[z * R + clamp(x, 0, R - 1)];
      for (let x = 0; x < R; x++) {
        tmp[z * R + x] = acc / (2 * r + 1);
        acc += src[z * R + Math.min(x + r + 1, R - 1)] - src[z * R + Math.max(x - r, 0)];
      }
    }
    const out = (this.riparian = new Uint8Array(R * R));
    for (let x = 0; x < R; x++) {
      let acc = 0;
      for (let z = -r; z <= r; z++) acc += tmp[clamp(z, 0, R - 1) * R + x];
      for (let z = 0; z < R; z++) {
        out[z * R + x] = Math.min(255, (acc / (2 * r + 1)) * 600);
        acc += tmp[Math.min(z + r + 1, R - 1) * R + x] - tmp[Math.max(z - r, 0) * R + x];
      }
    }
  }

  /**
   * Land cover comes from 10 m imagery that reads lodge roofs, car parks and
   * worn lawns as bare rock. In the subalpine band, small bare gaps on gentle
   * ground that sits in the middle of vegetation become meadow again; big bare
   * areas (moraines, river bars, talus) keep their own surroundings and stay.
   */
  _healMeadow() {
    const R = this.res, c = this.cover, r = 7, W = 2 * r + 1;
    const veg = new Float32Array(R * R), tmp = new Float32Array(R * R);
    // (a lake counts as whatever vegetation surrounds it, so its shores grow in)
    for (let i = 0; i < R * R; i++) veg[i] = this.flags[i] & FLAG_LAKE ? 150 : Math.min(255, c[i * 4] + c[i * 4 + 1]);
    for (let z = 0; z < R; z++) {
      let a = 0;
      for (let x = -r; x <= r; x++) a += veg[z * R + clamp(x, 0, R - 1)];
      for (let x = 0; x < R; x++) { tmp[z * R + x] = a / W; a += veg[z * R + Math.min(x + r + 1, R - 1)] - veg[z * R + Math.max(x - r, 0)]; }
    }
    for (let x = 0; x < R; x++) {
      let a = 0;
      for (let z = -r; z <= r; z++) a += tmp[clamp(z, 0, R - 1) * R + x];
      for (let z = 0; z < R; z++) {
        const i = z * R + x, h = this.heights[i], around = a / W;
        a += tmp[Math.min(z + r + 1, R - 1) * R + x] - tmp[Math.max(z - r, 0) * R + x];
        if (h < 1150 || h > 1950 || around < 95 || this.flags[i] & FLAG_RIVER) continue;
        const flat = smoothstep(0.86, 0.95, this.normals[i * 4 + 1] / 255);
        const want = 215 * smoothstep(95, 150, around) * flat * (1 - this.riparian[i] / 255) - c[i * 4];
        if (want > c[i * 4 + 1]) c[i * 4 + 1] = want;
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
    this.normalTex.needsUpdate = true;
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
