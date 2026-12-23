import * as THREE from 'three';
import { lite, sprite, plain } from '../lite/stand.js';
import { lambert } from './materials.js';
import { hash2, mulberry32, smoothstep, fbm } from '../core/noise.js';
import { mosaicAt } from './mosaic.js';
import { TileSet, reachGLSL } from './tiles.js';

/*
 * The wildflowers of the subalpine meadows, modelled petal by petal: broadleaf
 * lupine, magenta paintbrush, American bistort, Cascade aster, and pearly
 * everlasting, the one that lasts into autumn. They grow in drifts among the
 * grass, each kind keeping to its own patches. Every flower is real geometry
 * near the hiker and a handful of coloured flecks farther off.
 */
const CELL = 7;

/** Collects coloured triangles; `t` is how far up the plant a vertex sits, for the sway. */
class Builder {
  constructor() { this.p = []; this.c = []; this.n = []; }
  tri(a, b, c, col, nrm) {
    for (const v of [a, b, c]) { this.p.push(...v); this.c.push(...col); this.n.push(...nrm); }
  }
  /** A petal or leaf: a thin kite from `o` along `d`, `w` wide, facing `up`. */
  petal(o, d, len, w, col, tip = col, up = [0, 1, 0]) {
    let s = [d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]];
    const l = Math.hypot(...s) || 1; s = s.map((v) => v / l);
    const at = (t, k) => [o[0] + d[0] * len * t + s[0] * w * k, o[1] + d[1] * len * t + s[1] * w * k - (t > 0.9 ? len * 0.06 : 0), o[2] + d[2] * len * t + s[2] * w * k];
    const n = [d[0] * 0.3 + up[0] * 0.7, d[1] * 0.3 + up[1] * 0.7 + 0.2, d[2] * 0.3 + up[2] * 0.7];
    this.tri(o, at(0.55, 0.5), at(1, 0), col, n); this.tri(o, at(1, 0), at(0.55, -0.5), tip, n);
  }
  stem(a, b, r, col) {
    for (let k = 0; k < 3; k++) {
      const u = k / 3 * 6.283, v = (k + 1) / 3 * 6.283, P = (q, w, e) => [q[0] + Math.cos(w) * e, q[1], q[2] + Math.sin(w) * e], n = [Math.cos(u), 0.4, Math.sin(u)];
      this.tri(P(a, u, r), P(a, v, r), P(b, u, r * 0.7), col, n); this.tri(P(a, v, r), P(b, v, r * 0.7), P(b, u, r * 0.7), col, n);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    return g;
  }
}
const GREEN = [0.05, 0.1, 0.025], PALE = [0.09, 0.15, 0.045];
const vary = (c, r, k) => { const f = 1 + (r() - 0.5) * k; return [c[0] * f, c[1] * f, c[2] * f]; };
const dir = (a, el) => [Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)];

function stems(b, r, n, h, spread, f) {
  for (let i = 0; i < n; i++) {
    const a = r() * 6.283, d = spread * Math.sqrt(r()), hh = h * (0.72 + r() * 0.4), foot = [Math.cos(a) * d * 0.5, 0, Math.sin(a) * d * 0.5], top = [Math.cos(a) * d * 1.3, hh, Math.sin(a) * d * 1.3];
    f(foot, top, hh, (t) => [foot[0] + (top[0] - foot[0]) * t, top[1] * t, foot[2] + (top[2] - foot[2]) * t]);
  }
}

const SPECIES = {
  lupine(r) {
    const b = new Builder();
    stems(b, r, 3, 0.46, 0.1, (f, t, h, at) => {
      b.stem(f, t, 0.0035, GREEN);
      const rows = 11;
      for (let j = 0; j < rows; j++) {
        const u = j / (rows - 1), o = at(0.5 + 0.5 * u), n = j > rows - 3 ? 3 : 6, s = 0.026 * (1 - u * 0.62);
        // open blooms low on the spike, tight buds at the tip; old ones redden
        const col = u > 0.86 ? [0.13, 0.14, 0.22] : u < 0.16 ? [0.2, 0.07, 0.3] : [0.085, 0.045, 0.36];
        for (let k = 0; k < n; k++) {
          const a = k / n * 6.283 + j * 1.9, d = dir(a, 0.35 + u * 0.7);
          b.petal(o, d, s * 1.15, s * 0.85, vary(col, r, 0.5), vary(k % 2 ? [0.2, 0.15, 0.5] : col, r, 0.4), dir(a, 1.4));
        }
      }
      for (let k = 0; k < 3; k++) palmate(b, r, at(0.12 + k * 0.13), 0.085);
    });
    for (let k = 0; k < 4; k++) { const a = r() * 6.283; palmate(b, r, [Math.cos(a) * 0.1, 0.1 + r() * 0.1, Math.sin(a) * 0.1], 0.1); }
    return b.build();
  },
  paintbrush(r) {
    const b = new Builder(), hot = [0.42, 0.035, 0.12];
    stems(b, r, 4, 0.34, 0.09, (f, t, h, at) => {
      b.stem(f, t, 0.003, [0.09, 0.07, 0.035]);
      for (let k = 0; k < 7; k++) { const a = k * 2.4; b.petal(at(0.15 + k * 0.09), dir(a, 0.7), 0.055, 0.011, vary(GREEN, r, 0.4)); }
      for (let k = 0; k < 19; k++) { const u = k / 18, a = k * 2.4; b.petal(at(0.72 + 0.26 * u), dir(a, 0.55 + 0.75 * u), 0.036 - 0.012 * u, 0.012, vary(hot, r, 0.6), vary([0.5, 0.07, 0.17], r, 0.5), dir(a, 1.45)); }
    });
    return b.build();
  },
  bistort(r) {
    const b = new Builder();
    stems(b, r, 4, 0.5, 0.13, (f, t, h, at) => {
      b.stem(f, t, 0.0025, PALE);
      for (let k = 0; k < 26; k++) {
        const u = k / 25, a = k * 2.4, w = Math.sin((0.12 + 0.8 * u) * Math.PI);
        b.petal(at(0.9 + 0.1 * u), dir(a, -0.2 + u * 1.3), 0.011 + 0.008 * w, 0.013, vary([0.62, 0.6, 0.55], r, 0.35), vary([0.7, 0.66, 0.62], r, 0.3), dir(a, 1.3));
      }
    });
    for (let k = 0; k < 4; k++) b.petal([0, 0, 0], dir(k * 1.7, 0.9), 0.17, 0.022, vary(PALE, r, 0.4));
    return b.build();
  },
  aster(r) {
    const b = new Builder();
    stems(b, r, 5, 0.3, 0.13, (f, t, h, at) => {
      b.stem(f, t, 0.0025, GREEN);
      for (let k = 0; k < 4; k++) b.petal(at(0.2 + k * 0.17), dir(k * 2.4, 0.5), 0.06, 0.013, vary(GREEN, r, 0.4));
      const lean = r() * 6.283, up = dir(lean, 1.15);
      for (let k = 0; k < 13; k++) { const d = dir(k / 13 * 6.283, 0.1 + 0.3 * Math.cos(k / 13 * 6.283 - lean) * -1); b.petal(t, d, 0.021, 0.0062, vary([0.29, 0.21, 0.46], r, 0.35), vary([0.36, 0.28, 0.52], r, 0.3), up); }
      for (let k = 0; k < 6; k++) b.petal([t[0], t[1] + 0.003, t[2]], dir(k * 1.05, 0.5), 0.007, 0.008, vary([0.5, 0.3, 0.03], r, 0.4));
    });
    return b.build();
  },
  everlasting(r) {
    const b = new Builder();
    stems(b, r, 4, 0.34, 0.1, (f, t, h, at) => {
      b.stem(f, t, 0.003, [0.13, 0.14, 0.09]);
      for (let k = 0; k < 9; k++) b.petal(at(0.12 + k * 0.09), dir(k * 2.4, 0.6), 0.06, 0.009, vary([0.11, 0.13, 0.08], r, 0.4));
      for (let k = 0; k < 9; k++) {
        const a = k * 2.4, d = 0.03 * Math.sqrt(k / 9), o = [t[0] + Math.cos(a) * d, t[1] + 0.012 - d * 0.35, t[2] + Math.sin(a) * d];
        for (let q = 0; q < 5; q++) b.petal(o, dir(q * 1.26, 0.7), 0.0085, 0.008, vary([0.56, 0.54, 0.47], r, 0.3));
        b.petal([o[0], o[1] + 0.005, o[2]], [0, 1, 0], 0.003, 0.005, [0.28, 0.19, 0.06], undefined, [1, 0, 0]);
      }
    });
    return b.build();
  },
};
function palmate(b, r, o, len) {
  const rot = r() * 6.283, col = vary([0.06, 0.115, 0.04], r, 0.4);
  for (let k = 0; k < 7; k++) b.petal(o, dir(rot + k / 7 * 6.283, 0.25), len * 0.62, 0.014, vary(col, r, 0.25));
}
/** A few flecks of the right colour at the right height, for beyond ~25 m. */
function flecks(r, col, h, tall, n, w) {
  const b = new Builder();
  for (let i = 0; i < n; i++) {
    const a = i / n * 3.14 + r(), x = (r() - 0.5) * 0.22, z = (r() - 0.5) * 0.22, y = h * (0.75 + r() * 0.35);
    const c = [Math.cos(a) * w, Math.sin(a) * w], cc = vary(col, r, 0.4), nn = [0, 0.9, 0.3];
    b.tri([x - c[0], y - tall, z - c[1]], [x + c[0], y - tall, z + c[1]], [x, y, z], cc, nn);
    b.tri([x - c[1], y - tall, z + c[0]], [x + c[1], y - tall, z - c[0]], [x, y, z], cc, nn);
  }
  return b.build();
}
const FAR = {
  lupine: [[0.11, 0.07, 0.36], 0.46, 0.2, 5, 0.02], paintbrush: [[0.42, 0.045, 0.13], 0.34, 0.09, 5, 0.024], bistort: [[0.62, 0.6, 0.56], 0.5, 0.05, 5, 0.018],
  aster: [[0.3, 0.23, 0.44], 0.3, 0.02, 6, 0.022], everlasting: [[0.5, 0.48, 0.42], 0.34, 0.025, 6, 0.032],
};
const KINDS = Object.keys(SPECIES);

export class Wildflowers {
  constructor(hf, paths, atmo, meadow, quality) {
    this.hf = hf; this.paths = paths; this.atmo = atmo; this.meadow = meadow;
    this.group = new THREE.Group();
    this.group.name = 'flowers';
    // modelled flowers close by, flecks of their colour beyond
    this.reachN = { value: new THREE.Vector3() };
    this.reachF = { value: new THREE.Vector3() };
    if (lite.on) {
      this.near = this._tiles(2, KINDS.map((k, i) => ({ geo: sprite(`flower${i}`), mat: plain })));
      this.far = this._tiles(7, KINDS.map((k, i) => ({ geo: sprite(`fleck${i}`), mat: plain })));
      this.near.span = this.reachN; this.far.span = this.reachF;
      this.setQuality(quality);
      return;
    }
    const material = (reach) => lambert(atmo, { vertexColors: true, side: THREE.DoubleSide }, {
      key: 'wildflower', rough: 0.6, sheen: 0.7, leaf: true,
      uniforms: { uReach: reach },
      vertexPars: 'varying float vUp; uniform vec3 uReach, uFocus;',
      vertexBegin: /* glsl */ `
        vUp = position.y;
        {
          vec2 ip = instanceMatrix[3].xz;
          float gust = sin(uTime * 0.9 - dot(ip, vec2(0.11, 0.07)) + 2.0 * vnoise(ip * 0.05 + uTime * 0.12));
          float nod = sin(uTime * 2.3 + ip.x * 3.1 + ip.y * 2.7);
          transformed.xz += vec2(gust * 0.7 + nod * 0.3 + 0.4, gust * 0.35 - nod * 0.3) * position.y * position.y * 0.22;
          transformed += plantPush(transformed, 0.5);
        }${reachGLSL}`,
      fragmentPars: 'varying float vUp; uniform vec3 uLightColor;',
      colorFragment: 'diffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.02, 0.25, vUp));',
      // petals are thin: the sun behind them lights them through
      lightsEnd: /* glsl */ `{
        float back = pow(max(dot(normalize(vWorldPos - cameraPosition), uSunDir), 0.0), 2.0);
        float got_ = dot(reflectedLight.directDiffuse, vec3(1.0)), full_ = dot(diffuseColor.rgb * uLightColor, vec3(1.0)), sun_ = clamp(got_ / max(full_ * 0.1, 1e-5), 0.0, 1.0);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * uLightColor * sun_ * (0.05 + 0.34 * back);
      }`,
    });
    const matN = material(this.reachN), matF = material(this.reachF);
    this.near = this._tiles(2, KINDS.map((k, i) => ({ geo: SPECIES[k](mulberry32(71 + i)), mat: matN })));
    this.far = this._tiles(7, KINDS.map((k, i) => ({ geo: flecks(mulberry32(91 + i), ...FAR[k]), mat: matF })));
    this.setQuality(quality);
  }

  setQuality(q) {
    const P = { lite: [12, 42, 0.42], low: [12, 45, 0.45], medium: [20, 80, 0.8], high: [27, 120, 1] }[q] || [20, 80, 0.8];
    [this.rNear, this.rFar, this.density] = P;
    this.reachN.value.set(0, this.rNear, 0.94);
    this.reachF.value.set(this.rNear * 0.94, this.rFar, 0.75);
    this.near.reach = this.rNear + 1;
    this.far.reach = this.rFar;
    this.setSeason();
  }

  setSeason() { this.near.clear(); this.far.clear(); }

  _tiles(n, kinds) {
    const self = this;
    return new TileSet(this.group, {
      size: CELL * n, reach: 1, kinds, height: 1,
      * build(tx, tz) {
        const recs = [], count = kinds.map(() => 0);
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const d = self._cell(tx * n + i, tz * n + j);
          for (let o = 0; o < d.length; o += 6) count[d[o]]++;
          if (d.length) recs.push(d);
          yield;
        }
        const out = count.map((c) => (c ? { m: new Float32Array(c * 16), c: null, n: 0 } : null));
        for (const d of recs) for (let o = 0; o < d.length; o += 6) {
          const p = out[d[o]], a = p.m, q = p.n++ * 16, s = d[o + 4], c = Math.cos(d[o + 5]) * s, sn = Math.sin(d[o + 5]) * s;
          a[q] = c; a[q + 2] = -sn; a[q + 5] = s; a[q + 8] = sn; a[q + 10] = c;
          a[q + 12] = d[o + 1]; a[q + 13] = d[o + 2]; a[q + 14] = d[o + 3]; a[q + 15] = 1;
        }
        return out;
      },
    });
  }

  _cell(cx, cz) {
    const out = [], rnd = mulberry32(hash2(cx * 7 + 3, cz * 13 + 1)), n = new THREE.Vector3(), mo = {}, hf = this.hf, summer = this.atmo.season === 'summer', D = 14;
    for (let i = 0; i < D; i++) for (let j = 0; j < D; j++) {
      const x = (cx + (i + rnd()) / D) * CELL, z = (cz + (j + rnd()) / D) * CELL, r1 = rnd(), r2 = rnd(), r3 = rnd();
      if (r1 > this.density || !hf.inside(x, z, 60)) continue;
      // drifts: each kind has its own patches, thick in the middle and scattered at the edge
      let kind = -1, best = 0;
      if (summer) for (let q = 0; q < 4; q++) {
        const v = fbm(x * 0.045 + q * 17.3, z * 0.045 - q * 9.1, 3) + (r2 - 0.5) * 0.16;
        if (v > best) { best = v; kind = q; }
      } else { best = fbm(x * 0.05 + 3, z * 0.05, 3); kind = r2 < 0.7 ? 4 : 3; }
      if (r3 > (summer ? smoothstep(0.46, 0.68, best) * 0.8 + 0.03 : smoothstep(0.55, 0.75, best) * 0.22)) continue;
      const y = hf.heightAt(x, z);
      if (r1 * 0.9 > this.meadow._cover(x, z, n, y)) continue;
      mosaicAt(x, z, y, summer, mo);
      if (mo.huck > 0.4 || Math.min(this.paths.trailDist(x, z, 3), this.paths.clearance(x, z)) < 0.15) continue;
      out.push(kind, x, y - 0.015, z, (1.05 + rnd() * 0.55) * (y > 1950 ? 0.7 : 1), rnd() * 6.283);
    }
    return Float32Array.from(out);
  }

  update(focus) {
    const winter = this.atmo.season === 'winter';
    if (this.season !== this.atmo.season) { this.season = this.atmo.season; this.setSeason(); }
    this.group.visible = !winter;
    if (winter) return;
    this.near.update(focus);
    this.far.update(focus);
  }
}
