import * as THREE from 'three';
import { mulberry32, smoothstep } from '../core/noise.js';

/*
 * The plant mosaic of Rainier's subalpine meadows: which plant grows where and
 * what colour it has turned. The terrain shader paints it on the ground and
 * meadow.js stands real shrubs and grass on it, so both must agree everywhere:
 * they read the same tiling noise texture (its mip chain also filters the
 * pattern with distance) through the twin functions below.
 *
 * Each channel is four octaves of value noise, rank-equalised so a threshold
 * at 0.6 always means "40 % of the ground".
 */
const N = 256;
let DATA = null;

function buildNoise() {
  const out = new Uint8Array(N * N * 4);
  const f = new Float32Array(N * N);
  for (let ch = 0; ch < 4; ch++) {
    f.fill(0);
    let amp = 1;
    for (let o = 0; o < 5; o++) {
      const P = 5 << o, r = mulberry32(911 + ch * 37 + o * 7);
      const g = Float32Array.from({ length: P * P }, () => r());
      for (let y = 0; y < N; y++) {
        const v = (y / N) * P, iy = Math.floor(v), fy = v - iy, uy = fy * fy * (3 - 2 * fy);
        for (let x = 0; x < N; x++) {
          const u = (x / N) * P, ix = Math.floor(u), fx = u - ix, ux = fx * fx * (3 - 2 * fx);
          const X = (ix + 1) % P, Y = (iy + 1) % P;
          const a = g[iy * P + ix], b = g[iy * P + X], c = g[Y * P + ix], d = g[Y * P + X];
          f[y * N + x] += amp * ((a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy);
        }
      }
      amp *= 0.55;
    }
    const order = Uint32Array.from(f.keys()).sort((a, b) => f[a] - f[b]);
    for (let i = 0; i < order.length; i++) out[order[i] * 4 + ch] = (i / order.length) * 255.99;
  }
  return out;
}

let tex = null;
export function mosaicTexture() {
  if (tex) return tex;
  DATA ||= buildNoise();
  tex = new THREE.DataTexture(DATA, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function samp(u, v, o) {
  DATA ||= buildNoise();
  const x = (u - Math.floor(u)) * N - 0.5, y = (v - Math.floor(v)) * N - 0.5;
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const x0 = (ix + N) % N, x1 = (ix + 1) % N, y0 = (iy + N) % N, y1 = (iy + 1) % N;
  for (let c = 0; c < 4; c++) {
    const a = DATA[(y0 * N + x0) * 4 + c], b = DATA[(y0 * N + x1) * 4 + c], d = DATA[(y1 * N + x0) * 4 + c], e = DATA[(y1 * N + x1) * 4 + c];
    o[c] = ((a + (b - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy) / 255;
  }
  return o;
}

// linear-light colours, from September photographs at Paradise
const C = {
  maroon: [0.072, 0.03, 0.021], crimson: [0.112, 0.036, 0.023], ash: [0.19, 0.086, 0.026],
  heath: [0.042, 0.06, 0.022], heathDry: [0.085, 0.074, 0.034],
  straw: [0.225, 0.155, 0.07], rust: [0.19, 0.11, 0.043], olive: [0.105, 0.118, 0.036],
  sBush: [0.045, 0.082, 0.024], sBush2: [0.082, 0.116, 0.036], sGrass: [0.12, 0.19, 0.04], sGrass2: [0.2, 0.23, 0.065],
};
const g3 = (k) => `vec3(${C[k].map((v) => v.toFixed(4)).join(', ')})`;

export const MOSAIC_GLSL = /* glsl */ `
uniform sampler2D uMosaic;
struct Mosaic { float huck, heath; vec3 col; };
Mosaic mosaicAt(vec2 p, float h, float season, float fw) {
  vec4 L = texture2D(uMosaic, p / 1130.0 + 0.37);
  vec4 a = texture2D(uMosaic, p / 131.0);
  vec4 b = texture2D(uMosaic, vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8) / 47.0 + 0.21);
  vec4 c = texture2D(uMosaic, vec2(p.x * 0.6 + p.y * 0.8, p.y * 0.6 - p.x * 0.8) / 12.7 + 0.63);
  float high = smoothstep(1800.0, 2020.0, h + (a.b - 0.5) * 160.0);
  float low = 1.0 - smoothstep(1230.0, 1400.0, h);
  // from afar a shrub border is a mix of single bushes, not a line
  float e = 0.025 + min(fw * 0.02 + max(fw - 0.3, 0.0) * 0.07, 0.2);
  Mosaic m;
  float t = 0.585 + (0.5 - L.r) * 0.16 + high * 0.12 + low * 0.1;
  m.huck = smoothstep(t - e, t + e, a.r * 0.42 + b.r * 0.36 + c.r * 0.22);
  float th = 0.63 - high * 0.13;
  m.heath = smoothstep(th - e, th + e, a.g * 0.4 + b.g * 0.36 + c.g * 0.24) * (1.0 - m.huck);
  vec3 bush, heath, grass;
  float tone = b.b * 0.55 + c.b * 0.45;
  if (season < 0.5) {
    bush = mix(${g3('sBush')}, ${g3('sBush2')}, tone);
    heath = ${g3('heath')};
    grass = mix(${g3('sGrass')}, ${g3('sGrass2')}, b.a);
  } else {
    bush = mix(${g3('maroon')}, ${g3('crimson')}, smoothstep(0.3, 0.85, tone + (L.g - 0.5) * 0.4));
    bush = mix(bush, ${g3('ash')}, smoothstep(0.66 - e, 0.7 + e, b.g * 0.6 + c.a * 0.4));
    heath = mix(${g3('heath')}, ${g3('heathDry')}, c.b * 0.6);
    float g = a.a * 0.45 + b.a * 0.55 + (L.b - 0.5) * 0.3;
    grass = mix(${g3('olive')}, ${g3('rust')}, smoothstep(0.28, 0.56, g));
    grass = mix(grass, ${g3('straw')}, max(smoothstep(0.58, 0.84, g), high * 0.7));
  }
  m.col = mix(mix(grass, heath, m.heath), bush, m.huck) * (0.82 + 0.36 * c.a);
  return m;
}
`;

const _L = [0, 0, 0, 0], _a = [0, 0, 0, 0], _b = [0, 0, 0, 0], _c = [0, 0, 0, 0];
const mix3 = (o, a, b, t) => { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; };
const _bush = [0, 0, 0], _heath = [0, 0, 0], _grass = [0, 0, 0];

/** JS twin of mosaicAt(). Fills out = { huck, heath, bush, heathCol, grass } (linear RGB). */
export function mosaicAt(x, z, h, summer, out = {}) {
  samp(x / 1130 + 0.37, z / 1130 + 0.37, _L);
  samp(x / 131, z / 131, _a);
  samp((x * 0.8 - z * 0.6) / 47 + 0.21, (x * 0.6 + z * 0.8) / 47 + 0.21, _b);
  samp((x * 0.6 + z * 0.8) / 12.7 + 0.63, (z * 0.6 - x * 0.8) / 12.7 + 0.63, _c);
  const L = _L, a = _a, b = _b, c = _c, e = 0.025;
  const high = smoothstep(1800, 2020, h + (a[2] - 0.5) * 160);
  const low = 1 - smoothstep(1230, 1400, h);
  const t = 0.585 + (0.5 - L[0]) * 0.16 + high * 0.12 + low * 0.1;
  out.huck = smoothstep(t - e, t + e, a[0] * 0.42 + b[0] * 0.36 + c[0] * 0.22);
  const th = 0.63 - high * 0.13;
  out.heath = smoothstep(th - e, th + e, a[1] * 0.4 + b[1] * 0.36 + c[1] * 0.24) * (1 - out.huck);
  const tone = b[2] * 0.55 + c[2] * 0.45;
  if (summer) {
    mix3(_bush, C.sBush, C.sBush2, tone);
    mix3(_heath, C.heath, C.heath, 0);
    mix3(_grass, C.sGrass, C.sGrass2, b[3]);
  } else {
    mix3(_bush, C.maroon, C.crimson, smoothstep(0.3, 0.85, tone + (L[1] - 0.5) * 0.4));
    mix3(_bush, _bush, C.ash, smoothstep(0.66 - e, 0.7 + e, b[1] * 0.6 + c[3] * 0.4));
    mix3(_heath, C.heath, C.heathDry, c[2] * 0.6);
    const g = a[3] * 0.45 + b[3] * 0.55 + (L[2] - 0.5) * 0.3;
    mix3(_grass, C.olive, C.rust, smoothstep(0.28, 0.56, g));
    mix3(_grass, _grass, C.straw, Math.max(smoothstep(0.58, 0.84, g), high * 0.7));
  }
  const k = 0.82 + 0.36 * c[3];
  for (let i = 0; i < 3; i++) { _bush[i] *= k; _heath[i] *= k; _grass[i] *= k; }
  out.bush = _bush; out.heathCol = _heath; out.grass = _grass;
  return out;
}
