import * as THREE from 'three';
import { lite, sprite, plain } from '../lite/stand.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lambert } from './materials.js';
import { hash2, mulberry32, smoothstep, fbm } from '../core/noise.js';
import { FLAG_LAKE, FLAG_ROAD } from './heightfield.js';
import { TileSet, reachGLSL } from './tiles.js';

/*
 * The lowland old-growth forest: Grove of the Patriarchs, Ohanapecosh, Carter
 * and Longmire. Trunks a couple of metres through that flare and flute into
 * their roots, moss climbing them, and a floor with no bare ground on it:
 * sword fern to the waist, sorrel and broad-leaved herbs between, moss under
 * everything. Leaves, moss and bark are cut from Poly Haven scans (CC0) by
 * tools/assets/build_forest.py.
 */

/** 0..1: how much this spot is damp low forest. */
export const woodsAt = (hf, x, z, y) => smoothstep(0.07, 0.3, hf.forestAt(x, z)) * (1 - smoothstep(1180, 1480, y));

export async function loadForest(assets, { anisotropy = 4 } = {}) {
  const loader = new THREE.TextureLoader(), base = `${assets}/tex/`;
  const tex = async (name, srgb, wrap = true) => {
    const t = await loader.loadAsync(`${base}${name}.webp`);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    return t;
  };
  const [rects, herbs, moss, fir, firN, cedar, cedarN] = await Promise.all([
    fetch(`${base}herbs.json`).then((r) => r.json()), tex('herbs_c', true, false), tex('moss_c', true),
    tex('firbark_c', true), tex('firbark_n', false), tex('cedarbark_c', true), tex('cedarbark_n', false)]);
  return { herbs, moss, by: (p) => rects.filter((r) => r.card.startsWith(p)), bark: { fir: [fir, firN], cedar: [cedar, cedarN] } };
}

/* ---- trunks --------------------------------------------------------------- */

/**
 * A trunk of unit height for a tree about `tall` metres high. `lobes` root
 * buttresses run up from the ground; `flute` ribs carry on up a cedar's bole.
 */
export function trunkGeometry({ r, tall, crownBase, seg = 28, fine = true, lobes = 6, flare = 0.55, butt = 0.75, flute = 0, tile = 1.4, tall2 = 1, seed = 1, color = [0.1, 0.08, 0.06] }) {
  const rnd = mulberry32(seed), ph = [0, 1, 2, 3].map(() => rnd() * 6.283);
  const ys = (fine ? [-0.5, 0.1, 0.35, 0.6, 0.9, 1.25, 1.7, 2.3, 3.1, 4.3, 6, 9, 14, 22, 32, tall * 0.985] : [-0.5, 0.3, 0.9, 1.8, 3.6, 8, 18, tall * 0.985]).filter((y, i, l) => i === l.length - 1 || y < tall * 0.85);
  const P = [], U = [], C = [], I = [], n = Math.max(1, Math.round(6.283 * r * tall * 1.15 / tile));
  // roots are not evenly spaced: warp the angle
  const root = (a) => { const w = a + 0.35 * Math.sin(a + ph[0]) + 0.2 * Math.sin(2 * a + ph[1]); return Math.pow(0.5 + 0.5 * Math.cos(w * lobes + ph[2]), 1.8); };
  for (const y of ys) {
    const t = Math.max(0, y / tall), h = Math.max(0, y - 0.35);
    const lean = 0.35 * Math.sin(t * 3 + ph[3]) * t * r;
    for (let i = 0; i <= seg; i++) {
      const a = (i % seg) / seg * Math.PI * 2, twist = a + h * 0.02;
      let R = r * Math.pow(1 - t * 0.965, 0.85);
      R *= 1 + flare * Math.exp(-h / 0.75) * 0.6 + flare * Math.exp(-h / 3.2) * 0.32 + butt * (root(twist) - 0.35) * Math.exp(-h / 1.15);
      R *= 1 + flute * (Math.abs(Math.sin(twist * lobes * 0.75 + ph[1])) - 0.5) * Math.exp(-h / 14) + 0.035 * Math.sin(3 * a + y * 0.5 + ph[0]);
      R *= 1 + 0.05 * Math.exp(-h / 2.5) * (Math.sin(7 * a + y * 3.1 + ph[2]) + 0.7 * Math.sin(11 * a - y * 4.7 + ph[3]));   // knuckles
      P.push(Math.cos(a) * R + lean, y / tall, Math.sin(a) * R);
      U.push(i / seg * n, y / (tile * tall2));
      // inside the crown the trunk stands in the boughs' shade
      const s = 1 - 0.7 * Math.min(1, Math.max(0, (t - crownBase) / 0.14 + 0.35));
      C.push(color[0] * s, color[1] * s, color[2] * s);
    }
  }
  const w = seg + 1;
  for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < seg; i++) { const a = j * w + i; I.push(a, a + w, a + 1, a + 1, a + w, a + w + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  // true proportions for the normals: the unit tree is stretched `tall` times upward
  const q = g.clone().scale(tall, tall, tall);
  q.computeVertexNormals();
  const N = q.attributes.normal;
  for (let j = 0; j < ys.length; j++) {   // close the seam
    const a = j * w, b = a + seg, x = N.getX(a) + N.getX(b), y = N.getY(a) + N.getY(b), z = N.getZ(a) + N.getZ(b), l = Math.hypot(x, y, z) || 1;
    N.setXYZ(a, x / l, y / l, z / l); N.setXYZ(b, x / l, y / l, z / l);
  }
  g.setAttribute('normal', N);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('aFoliage', new THREE.Float32BufferAttribute(new Float32Array(P.length / 3), 1));
  return g.toNonIndexed();
}

/** A great tree that came down long ago: along x, radius about 1, its root plate at the -x end. */
export function nurseLogGeometry({ long = 24, seg = 18, rows = 22, seed = 5, color = [0.115, 0.088, 0.07] }) {
  const rnd = mulberry32(seed), ph = [0, 1, 2, 3, 4].map(() => rnd() * 6.283), P = [], U = [], I = [], w = seg + 1;
  const ring = (x, q, k, cap = k < 1) => {
    for (let i = 0; i <= seg; i++) {
      const a = (i % seg) / seg * 6.2832, root = Math.exp(-q * long / 1.7);
      let R = (1 - 0.38 * q) * (1 + 0.05 * Math.sin(2 * a + ph[0] + q * 5) + 0.035 * Math.sin(5 * a + q * 21 + ph[1]) + 0.03 * Math.sin(q * 47 + ph[2]));
      R *= 1 + root * (0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.cos(a * 5 + ph[3] + 0.5 * Math.sin(a + ph[4])), 2));
      R *= k;
      // it has settled: flatter underneath, sagging a little between
      P.push(x + (k < 1 ? 0.35 * Math.sin(3 * a + ph[2]) * k : 0.12 * Math.sin(4 * a + ph[1]) * (q > 0.98 ? 1 : 0)), Math.sin(a) * R * (Math.sin(a) < 0 ? 0.8 : 1) - 0.12 * Math.sin(q * 3.14), Math.cos(a) * R + 0.25 * Math.sin(q * 4 + ph[0]));
      if (cap) U.push(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5); else U.push(i / seg * 4, q * long / 1.7);
    }
  };
  ring(-long / 2 - 0.25, 0, 0.02); ring(-long / 2 - 0.1, 0, 0.45); ring(-long / 2 + 0.12, 0, 0.8); ring(-long / 2, 0, 0.99);
  for (let j = 0; j < rows; j++) { const q = Math.pow(j / (rows - 1), 1.35); ring((q - 0.5) * long, q, 1); }
  ring(long / 2, 1, 0.99); ring(long / 2 + 0.1, 1, 0.65); ring(long / 2 - 0.2, 1, 0.02);
  for (let j = 0; j < rows + 6; j++) for (let i = 0; i < seg; i++) { const a = j * w + i; I.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
  const g = new THREE.BufferGeometry(), n = P.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  const N = g.attributes.normal;
  for (let j = 0; j < rows + 7; j++) for (const k of [0, 1, 2]) { const a = j * w * 3 + k, b = a + seg * 3; N.array[a] = N.array[b] = (N.array[a] + N.array[b]) / 2; }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(P.map((_, i) => color[i % 3]), 3));
  g.setAttribute('aFoliage', new THREE.Float32BufferAttribute(new Float32Array(n), 1));
  return g;
}

/** Swap the plain pole in a bough conifer (group 0) for a real trunk; the dead stubs stay. */
export function withTrunk(tree, trunk, stubsFrom) {
  const [a, b] = tree.groups, cut = (from, count) => {
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv', 'color', 'aFoliage']) { const s = tree.attributes[k]; g.setAttribute(k, new THREE.BufferAttribute(s.array.slice(from * s.itemSize, (from + count) * s.itemSize), s.itemSize)); }
    return g;
  };
  const wood = [trunk];
  if (a.count > stubsFrom) wood.push(cut(stubsFrom, a.count - stubsFrom));
  return mergeGeometries([mergeGeometries(wood), cut(b.start, b.count)], true);
}

/** Moss laid over whatever faces up in damp forest: call mossOver(p, amount) from a colour hook. */
export const MOSS_GLSL = /* glsl */ `
  uniform sampler2D uMossC;
  float dampAt(vec3 p) { return smoothstep(0.1, 0.4, texture2D(uSkyCover, p.xz / (2.0 * uSkyInfo.x) + 0.5).r) * (1.0 - smoothstep(1150.0, 1500.0, p.y)); }
  vec3 mossCol(vec3 p, vec3 n) {
    vec3 w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z;
    vec3 c = texture2D(uMossC, p.zy * 1.25).rgb * w.x + texture2D(uMossC, p.xz * 1.25).rgb * w.y + texture2D(uMossC, p.xy * 1.25).rgb * w.z;
    // cushions, some of them gone brown
    float v = vnoise(p.xz * 1.3 + p.y * 0.9);
    return c * (0.45 + 4.2 * dot(c, vec3(0.3, 0.6, 0.1))) * mix(vec3(0.2, 0.3, 0.45), vec3(0.4, 0.42, 0.55), v);
  }`;

export function barkMaterial(atmo, [map, normalMap], key, tint, ref, { moss = 1, keep = 0.8, rot = 0 } = {}) {
  return lambert(atmo, { map, normalMap, normalScale: new THREE.Vector2(1.5, 1.5), vertexColors: true }, {
    key: `trunk-${key}`,
    vertexPars: 'attribute float aFoliage; varying float vUpT;',
    colorVertex: /* glsl */ `
      vColor.rgb = color.rgb / vec3(${ref.map((v) => v.toFixed(3)).join(', ')});
      #ifdef USE_INSTANCING_COLOR
        vColor.rgb *= clamp(dot(instanceColor.rgb, vec3(0.3, 0.59, 0.11)), 0.75, 1.15);
      #endif`,
    vertexEnd: `vUpT = 0.0;
      #ifdef USE_INSTANCING
        vUpT = vWorldPos.y - instanceMatrix[3].y - 0.4;
      #endif`,
    fragmentPars: `varying float vUpT; ${MOSS_GLSL} float gMossT = 0.0, gMossH = 0.0;`,
    colorFragment: /* glsl */ `{
      float lb_ = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
      diffuseColor.rgb = mix(vec3(lb_), diffuseColor.rgb, ${keep.toFixed(2)}) * vec3(${tint.map((v) => v.toFixed(3)).join(', ')});
      // older, darker and wetter toward the ground
      diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.0, 3.5, vUpT));
      vec3 wn_ = normalize((vec4(normalize(vNormal), 0.0) * viewMatrix).xyz);
      float n_ = vnoise(vec2(atan(wn_.x, wn_.z) * 2.2 + vWorldPos.x * 0.1, vWorldPos.y * 0.42)) * 0.6 + vnoise(vWorldPos.xz * 2.7 + vWorldPos.y * 1.9) * 0.4;
      // it keeps to the shaded north side, the root tops and the lowest few metres
      float want_ = 0.72 * exp(-max(vUpT, 0.0) / 1.8) + 0.42 * exp(-max(vUpT, 0.0) / 14.0) + 0.3 * max(wn_.y, 0.0) + 0.12 * -wn_.z;
      // it creeps along the furrows and ends sprig by sprig, not in a soft line
      float k_ = n_ * 0.8 + want_ * 0.42 + (0.09 - lb_) * 2.2 - ${(0.82 - rot * 0.3).toFixed(2)}, wet_ = dampAt(vWorldPos) * ${moss.toFixed(2)};
      if (k_ > -0.2 && wet_ > 0.0) {
      vec3 mc_ = mossCol(vWorldPos, wn_);
      gMossH = dot(mc_, vec3(0.3, 0.6, 0.1));
      gMossT = smoothstep(0.0, 0.13, k_ + min(gMossH, 0.12) * 1.6) * wet_;
      diffuseColor.rgb = mix(diffuseColor.rgb, mc_ * vec3(0.78, 0.86, 0.8), gMossT * 0.94);
      }
    }`,
    normalFragment: /* glsl */ `
      gRough = mix(gRough, 0.9, gMossT);
      normal = normalize(mix(normal, normalize(vNormal), gMossT * 0.7));
      if (gMossT > 0.02) {   // the pile of the moss
        vec3 sx_ = dFdx(-vViewPosition), sy_ = dFdy(-vViewPosition), r1_ = cross(sy_, normal), r2_ = cross(normal, sx_);
        float dt_ = dot(sx_, r1_);
        vec3 g_ = sign(dt_) * (dFdx(gMossH) * r1_ + dFdy(gMossH) * r2_) * 0.35 * gMossT;
        normal = normalize(abs(dt_) * normal - g_);
      }`,
  });
}

/* ---- the floor ------------------------------------------------------------ */

function builder() {
  const P = [], N = [], U = [], H = [], I = [];
  return {
    v(p, n, u, h) { P.push(...p); N.push(...n); U.push(...u); H.push(...h); return P.length / 3 - 1; },
    tri(...i) { I.push(...i); },
    done() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
      g.setAttribute('aHerb', new THREE.Float32BufferAttribute(H, 3));
      g.setIndex(I);
      return g;
    },
  };
}
const unit = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

/**
 * One leaf: a strip bent along its length, creased down the midrib. aHerb =
 * (light reaching it, how far it moves in the wind, own random).
 */
function leaf(B, rect, { at = [0, 0, 0], turn, rise, bend, len, wide = 1, segs = 3, crease = 0.18, roll = 0, dark = 0.25, lit = 1, own, dome = 0.5 }) {
  const [u0, v0, uw, vh] = rect.uv, W = len * rect.size[0] / rect.size[1] * wide * 0.5;
  const dx = Math.cos(turn), dz = Math.sin(turn), sx = -dz * Math.cos(roll), sz = dx * Math.cos(roll), sy = Math.sin(roll);
  let x = at[0], y = at[1], z = at[2], prev = null;
  for (let k = 0; k <= segs; k++) {
    const q = k / segs, e = rise - bend * q, up = [-dx * Math.sin(e), Math.cos(e), -dz * Math.sin(e)];
    const n = unit(up[0] * (1 - dome) + dx * dome * (0.3 + 0.7 * q), up[1] * (1 - dome) + dome * 0.8, up[2] * (1 - dome) + dz * dome * (0.3 + 0.7 * q));
    const L = dark + (lit - dark) * Math.pow(q, 0.8), h = [L, q, own], vv = v0 + vh * q;
    const row = [-1, 0, 1].map((s) => B.v([x + sx * W * s, y + sy * W * s - Math.abs(s) * W * crease, z + sz * W * s], unit(n[0] + sx * s * 0.35, n[1], n[2] + sz * s * 0.35), [u0 + uw * (0.5 + 0.5 * s), vv], h));
    if (prev) { B.tri(prev[0], row[0], prev[1], prev[1], row[0], row[1], prev[1], row[1], prev[2], prev[2], row[1], row[2]); }
    prev = row;
    const em = rise - bend * (q + 0.5 / segs);
    x += dx * Math.cos(em) * len / segs; y += Math.sin(em) * len / segs; z += dz * Math.cos(em) * len / segs;
  }
}

/** Sword fern: a vase of arching fronds, about a metre across at unit scale. */
export function fernGeometry(F, { fronds = 22, segs = 6, seed = 1, wide = 1 }) {
  const B = builder(), r = mulberry32(seed), R = F.by('frond');
  for (let i = 0; i < fronds; i++) {
    const q = (i + 0.5) / fronds, own = r();
    // the young fronds stand in the middle, last year's lie on the ground
    leaf(B, R[Math.floor(r() * (q > 0.35 ? 3 : 5))], {
      at: [0, 0.02, 0], turn: i * 2.39996 + (r() - 0.5) * 0.5, rise: 1.42 - q * 0.75 + (r() - 0.5) * 0.2, bend: 1.05 + q * 0.75 + r() * 0.35,
      len: (0.5 + 0.3 * Math.sin(q * 2.6)) * (0.85 + 0.3 * r()), wide: 1.12 * wide, segs, crease: 0.24, roll: (r() - 0.5) * 0.5, dark: 0.1, lit: 0.8 + 0.35 * r() - q * 0.2, own, dome: 0.4,
    });
  }
  return B.done();
}

/** Wood sorrel: a low quilt of three-part leaves. */
export function sorrelGeometry(F, { leaves = 60, seed = 2, big = 1 }) {
  const B = builder(), r = mulberry32(seed), R = F.by('sorrel');
  for (let i = 0; i < leaves; i++) {
    const a = i * 2.39996, d = 0.56 * Math.sqrt((i + 0.5) / leaves) * (0.9 + 0.2 * r()), y = (0.05 + 0.1 * r()) * (1.1 - d * 0.8), s = (0.05 + 0.05 * r()) * big;
    leaf(B, R[Math.floor(r() * R.length)], { at: [Math.cos(a) * d, y, Math.sin(a) * d], turn: r() * 6.283, rise: (r() - 0.35) * 0.7, bend: 0.25, len: s, segs: 1, crease: -0.12, roll: (r() - 0.5) * 0.7, dark: 0.35 + y * 4, lit: 0.4 + y * 5, own: r(), dome: 0.35 });
  }
  return B.done();
}

/** Broad-leaved herbs (foamflower, vanilla-leaf, bunchberry): loose rosettes. */
export function herbGeometry(F, { plants = 5, leaves = 6, seed = 3, segs = 2 }) {
  const B = builder(), r = mulberry32(seed), R = F.by('leaf');
  for (let p = 0; p < plants; p++) {
    const a = p * 2.39996 + r(), d = p ? 0.18 + 0.26 * r() : 0, x = Math.cos(a) * d, z = Math.sin(a) * d, k = 0.75 + 0.5 * r();
    for (let i = 0; i < leaves; i++) leaf(B, R[Math.floor(Math.pow(r(), 0.8) * 4.15)], { at: [x, 0.03 + 0.05 * r(), z], turn: i * 2.39996 + r(), rise: 1.05 - 0.55 * r(), bend: 1.0, len: (0.13 + 0.1 * r()) * k, segs, crease: 0.12, roll: (r() - 0.5) * 0.4, dark: 0.3, lit: 0.85 + 0.3 * r(), own: r(), dome: 0.4 });
  }
  return B.done();
}

/** Moss sprigs standing out of the carpet right at one's feet. */
export function sprigGeometry(F, { sprigs = 46, seed = 4 }) {
  const B = builder(), r = mulberry32(seed), R = F.by('moss');
  for (let i = 0; i < sprigs; i++) {
    const a = r() * 6.283, d = 0.42 * Math.sqrt(r());
    leaf(B, R[Math.floor(r() * R.length)], { at: [Math.cos(a) * d, -0.022, Math.sin(a) * d], turn: r() * 6.283, rise: 1.45 - r() * 0.8, bend: 0.5, len: 0.055 + 0.04 * r(), segs: 1, crease: 0, dark: 0.3, lit: 1, own: r(), dome: 0.6 });
  }
  return B.done();
}

/** A stone the river has rolled: a lopsided, rounded pebble about a metre across at unit scale. */
function cobbleGeometry(seed, detail) {
  const r = mulberry32(seed), g = new THREE.IcosahedronGeometry(0.5, detail), p = g.attributes.position, v = new THREE.Vector3();
  const cuts = Array.from({ length: 5 }, () => [new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), 0.33 + 0.12 * r()]);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (const [n, d] of cuts) { const o = v.dot(n) - d; if (o > 0) v.addScaledVector(n, -o * 0.75); }   // worn flats
    p.setXYZ(i, v.x * 1.15, v.y * 0.66, v.z * 0.92);
  }
  // smooth: every copy of a corner shares the normal of the rounded form
  const n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); v.set(v.x / 1.32, v.y / 0.44, v.z / 0.85).normalize(); n.setXYZ(i, v.x, v.y, v.z); }
  g.deleteAttribute('uv');
  return g;
}

function cobbleMaterial(atmo, reach, key) {
  return lambert(atmo, {}, {
    key: `cobble-${key}`, uniforms: { uReach: reach },
    vertexPars: 'uniform vec3 uReach, uFocus; varying vec3 vStone; varying vec3 vIn;',
    colorVertex: 'vColor.rgb = vec3(1.0);',
    vertexBegin: `vStone = instanceColor; vIn = position; ${reachGLSL}`,
    fragmentPars: `varying vec3 vStone; varying vec3 vIn; float gWetS = 0.0; ${MOSS_GLSL}`,
    colorFragment: /* glsl */ `{
      // tone and dampness come with the stone; grain, a vein, silt in the lee, a dark waterline
      float id = fract(vStone.r * 91.7);
      vec3 q = vIn * 9.0 + id * 40.0;
      float g = vnoise3(q * 2.3), f = vnoise3(q * 7.0);
      vec3 c = mix(vec3(0.19, 0.18, 0.165), id < 0.25 ? vec3(0.23, 0.17, 0.14) : id < 0.45 ? vec3(0.1, 0.1, 0.105) : id < 0.6 ? vec3(0.3, 0.29, 0.265) : vec3(0.17, 0.175, 0.17), 0.85);
      float s = vnoise3(vWorldPos * 55.0);
      c *= (0.55 + 0.4 * g + 0.35 * f + 0.35 * (s - 0.5)) * vStone.r;
      c = mix(c, c * 1.7, smoothstep(0.035, 0.0, abs(vnoise3(q * 0.45) - 0.5)) * step(0.7, fract(id * 7.0)));
      gWetS = clamp(vStone.b + 0.95 * smoothstep(0.0, -0.16, vIn.y), 0.0, 1.0);   // dark where it sits in the grit
      c *= mix(0.95, 0.3, gWetS) * (0.5 + 0.7 * smoothstep(-0.12, 0.3, vIn.y));
      vec3 wn_ = normalize((vec4(normalize(vNormal), 0.0) * viewMatrix).xyz);
      float mo_ = smoothstep(0.55, 0.8, wn_.y * 0.6 + f * 0.35 + g * 0.25) * vStone.g * dampAt(vWorldPos);
      if (mo_ > 0.01) c = mix(c, mossCol(vWorldPos, wn_), mo_);
      diffuseColor.rgb = c;
      gRough = mix(mix(0.78, 0.2, gWetS), 0.9, mo_);
    }`,
  });
}

function herbMaterial(atmo, F, key, { gain, sway, reach, turn = 0 }) {
  const S = F.herbs.image.width, H = F.herbs.image.height;
  const m = lambert(atmo, { map: F.herbs, alphaTest: 0.4, side: THREE.DoubleSide }, {
    key: `herb-${key}`, uniforms: { uReach: reach }, rough: 0.48, sheen: 0.6, leaf: true,
    vertexPars: 'attribute vec3 aHerb; varying vec3 vHerb; varying vec3 vTint; uniform vec3 uReach, uFocus;',
    colorVertex: 'vColor.rgb = vec3(1.0);',
    vertexBegin: /* glsl */ `
      vHerb = aHerb; vTint = instanceColor;
      {
        vec2 ip = instanceMatrix[3].xz;
        float gust = sin(uTime * 0.8 - dot(ip, vec2(0.11, 0.07)) + 2.0 * vnoise(ip * 0.05 + uTime * 0.1));
        float own = sin(uTime * (1.3 + aHerb.z) + aHerb.z * 40.0 + ip.x * 3.1);
        transformed += vec3(0.6 * gust + 0.4 * own, 0.7 * own, 0.4 * gust) * aHerb.y * aHerb.y * ${sway.toFixed(3)};
        transformed += plantPush(transformed, 0.5);
      }${reachGLSL}`,
    fragmentPars: 'varying vec3 vHerb; varying vec3 vTint; uniform vec3 uLightColor;',
    colorFragment: /* glsl */ `{
      vec2 dx = dFdx(vMapUv * vec2(${S}.0, ${H}.0)), dy = dFdy(vMapUv * vec2(${S}.0, ${H}.0));
      float mip = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
      diffuseColor.a *= 1.0 + mip * 0.3;
      gHide = 1.0 - smoothstep(0.3, 1.0, vHerb.x);
      diffuseColor.rgb *= vTint * vHerb.x * ${gain.toFixed(2)} * mix(vec3(0.82, 0.92, 0.95), vec3(1.2, 1.1, 0.85), fract(vHerb.z * 7.3));
      ${turn ? `// here and there a leaf has gone to straw or rust
      diffuseColor.rgb = mix(diffuseColor.rgb, dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)) * vec3(2.1, 1.15, 0.4), step(${(1 - turn).toFixed(2)}, fract(vHerb.z * 13.7)) * 0.75);` : ''}
    }`,
    normalFragment: 'normal = normalize(vNormal);',
    lightsEnd: /* glsl */ `{
      vec3 V_ = normalize(cameraPosition - vWorldPos);
      // full sun would bleach it: waxy leaves turn a good part of it away
      reflectedLight.directDiffuse *= vec3(0.5, 0.6, 0.5);
      // sun through the blade when it stands behind it
      float back = pow(max(dot(-V_, uSunDir), 0.0), 2.0), sun_ = min(sunSeen, 1.0) * terrainShadowAt(vWorldPos);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.1, 1.05, 0.5) * uLightColor * sun_ * (0.02 + 0.2 * back);
    }`,
  });
  return m;
}

const Q = {
  lite: { fern: 36, herb: 8, dens: 0.55, near: 4, mid: 11, far: 22 },
  low: { fern: 40, herb: 8, dens: 0.55, near: 4, mid: 11, far: 22 },
  medium: { fern: 66, herb: 12, dens: 0.8, near: 6, mid: 16, far: 32 },
  high: { fern: 96, herb: 17, dens: 1, near: 8, mid: 22, far: 44 },
};
const STONES = { lite: [9, 30, 0.5], low: [9, 30, 0.5], medium: [15, 50, 0.8], high: [21, 75, 1] };   // reach of small and large stones, density
const REC = 9;

export class Understory {
  constructor(hf, paths, atmo, quality, F) {
    Object.assign(this, { hf, paths, atmo, F });
    this.group = new THREE.Group();
    this.group.name = 'understory';
    this.reachF = { value: new THREE.Vector3(0, 50, 0.8) };
    this.reachH = { value: new THREE.Vector3(0, 12, 0.7) };
    if (lite.on) { this._liteSets(quality); return; }
    const q = Q[quality] || Q.medium;
    const fern = herbMaterial(atmo, F, 'fern', { gain: 1.2, sway: 0.03, reach: this.reachF, turn: 0.035 });
    const low = herbMaterial(atmo, F, 'low', { gain: 0.95, sway: 0.008, reach: this.reachH, turn: 0.02 });
    const FG = (seed) => ({ geo: fernGeometry(F, { fronds: 24, segs: 6, seed }), mat: fern, lods: [
      { at: q.near, geo: fernGeometry(F, { fronds: 16, segs: 3, seed, wide: 1.2 }) }, { at: q.mid, geo: fernGeometry(F, { fronds: 9, segs: 2, seed, wide: 1.6 }) }, { at: q.far, geo: fernGeometry(F, { fronds: 6, segs: 1, seed, wide: 2.1 }) }] });
    this.ferns = this._tiles(12, [FG(1), FG(5)], (...a) => this._ferns(...a), 1.4);
    this.low = this._tiles(5, [
      { geo: sorrelGeometry(F, { leaves: 96 }), mat: low, lods: [{ at: q.near * 0.7, geo: sorrelGeometry(F, { leaves: 40, big: 1.45 }) }] },
      { geo: herbGeometry(F, {}), mat: low, lods: [{ at: q.near * 0.7, geo: herbGeometry(F, { plants: 4, leaves: 5, segs: 1 }) }] },
      { geo: sprigGeometry(F, {}), mat: low, lods: [{ at: 3.5, geo: sprigGeometry(F, { sprigs: 14 }) }] },
    ], (...a) => this._low(...a), 0.4);
    // windthrown giants, and what has seeded itself along their backs
    const dead = barkMaterial(atmo, F.bark.fir, 'log', [0.72, 0.62, 0.52], [0.115, 0.088, 0.07], { keep: 0.7, rot: 1 });
    const L = [5, 9].map((seed) => ({ geo: nurseLogGeometry({ seed, long: seed === 5 ? 25 : 17 }), mat: dead, lods: [{ at: 30, geo: nurseLogGeometry({ seed, long: seed === 5 ? 25 : 17, seg: 9, rows: 8 }) }] }));
    this.logs = this._tiles(26, [...L, FG(12), { geo: sorrelGeometry(F, { leaves: 60, seed: 8 }), mat: low }], (...a) => this._logs(...a), 2.5, true);
    this.colliders = [];
    // the river's own floor: cobbles sorted by the floods
    this.reachS = { value: new THREE.Vector3(0, 20, 0.7) }; this.reachB = { value: new THREE.Vector3(0, 60, 0.8) };
    const stones = (reach, key, near, mid, far) => { const mat = cobbleMaterial(atmo, reach, key); return [3, 11, 29].map((s) => ({ geo: cobbleGeometry(s, 3), mat, lods: [{ at: near, geo: cobbleGeometry(s, 2) }, { at: mid, geo: cobbleGeometry(s, 1) }, { at: far, geo: cobbleGeometry(s, 0) }] })); };
    this.cobbles = this._tiles(5, stones(this.reachS, 'small', 0.1, 3, 8), (...a) => this._stones(0.2, 0.045, 0.13, ...a), 0.4, false, true);
    this.boulders = this._tiles(14, stones(this.reachB, 'large', 5, 16, 36), (...a) => this._stones(1.15, 0.16, 0.5, ...a), 0.8, true, true);
    this.sets = [this.logs, this.ferns, this.low, this.cobbles, this.boulders];
    this.setQuality(quality);
  }

  setQuality(quality) {
    this.q = Q[quality] || Q.medium;
    this.quality = quality;
    this.setReach(1);
    this.clear();
  }

  setSeason() { this.clear(); }

  /** Without a GPU: the same planting, each kind a picture (see src/lite). */
  _liteSets(quality) {
    const K = (n, o) => ({ geo: sprite(n, o), mat: plain }), set = (span, ...a) => { const s = this._tiles(...a); s.span = span; return s; };
    this.reachS = { value: new THREE.Vector3(0, 20, 0.7) }; this.reachB = { value: new THREE.Vector3(0, 60, 0.8) };
    const bark = lambert(this.atmo, { vertexColors: true }, { key: 'litelog' });
    bark.userData.lite = { map: 'bark', color: (g, v, o) => { o[0] = o[1] = o[2] = 1; } };
    // the ferns at one's knees are the real thing, frond by frond
    const F = { by: (p) => lite.herbs.filter((r) => r.card.startsWith(p)) }, frond = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: 0.4 });
    frond.userData.lite = { map: 'herbs', tint: [1.75, 1.6, 1.2], color: (g, v, o) => { const h = g.attributes.aHerb, q = h.getZ(v) * 7.3 % 1, s = Math.sqrt(h.getX(v) * 0.8); o[0] = s * (0.9 + 0.19 * q); o[1] = s * (0.96 + 0.09 * q); o[2] = s * (0.97 - 0.05 * q); } };
    const near = (seed) => ({ r: 5.5, mat: frond, geo: fernGeometry(F, { fronds: 20, segs: 3, seed }) }), low = (geo) => ({ near: { r: 3.2, mat: frond, geo }, r0: 3 });
    this.ferns = set(this.reachF, 12, [K('fern0', { shadow: 1, near: near(1), r0: 5.2 }), K('fern1', { shadow: 1, near: near(5), r0: 5.2 })], (...a) => this._ferns(...a), 1.4);
    this.low = set(this.reachH, 5, [K('sorrel', low(sorrelGeometry(F, { leaves: 44 }))), K('herb', low(herbGeometry(F, { segs: 1 }))), K('sprig')], (...a) => this._low(...a), 0.4);
    this.logs = this._tiles(26, [...[5, 9].map((seed) => ({ geo: nurseLogGeometry({ seed, long: seed === 5 ? 25 : 17, seg: 9, rows: 8 }), mat: bark })), K('fern1'), K('sorrel')], (...a) => this._logs(...a), 2.5, true);
    const stones = () => [0, 1, 2].map((i) => K(`cobble${i}`, { tint: 'stone' }));
    this.cobbles = set(this.reachS, 5, stones(), (...a) => this._stones(0.2, 0.045, 0.13, ...a), 0.4, false, true);
    this.boulders = set(this.reachB, 14, stones(), (...a) => this._stones(1.15, 0.16, 0.5, ...a), 0.8, true, true);
    this.colliders = [];
    this.sets = [this.logs, this.ferns, this.low, this.cobbles, this.boulders];
    this.setQuality(quality);
  }

  setReach(k) {
    this.ferns.reach = (this.reachF.value.y = this.q.fern * k) + 2;
    this.low.reach = (this.reachH.value.y = this.q.herb * k) + 1;
    const st = STONES[this.quality] || STONES.medium;
    this.cobbles.reach = (this.reachS.value.y = st[0] * k) + 1;
    this.boulders.reach = (this.reachB.value.y = st[1] * k) + 2;
    this.logs.reach = Math.max(60, this.q.fern) + 20;
  }

  clear() { for (const s of this.sets) s.clear(); }

  _tiles(size, kinds, plant, height, shadow = false, stone = false) {   // stone: rec[6] packs dampness (0..15) and moss (0..1)
    return new TileSet(this.group, { size, reach: 1, kinds, height, shadow,
      * build(tx, tz) {
        const recs = kinds.map(() => []);
        yield* plant(tx * size, tz * size, size, mulberry32(hash2(tx * 19 + 7, tz * 41 + size)), recs);
        return recs.map((r) => {
          if (!r.length) return null;
          const n = r.length / REC, m = new Float32Array(n * 16), c = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) {
            const o = i * REC, x = r[o], y = r[o + 1], z = r[o + 2], s = r[o + 3], a = r[o + 4], v = r[o + 5], g = r[o + 6], gx = r[o + 7], gz = r[o + 8], cs = Math.cos(a) * s, sn = Math.sin(a) * s;
            // sheared to lie along the slope
            m.set([cs, cs * gx - sn * gz, -sn, 0, 0, s, 0, 0, sn, sn * gx + cs * gz, cs, 0, x, y, z, 1], i * 16);
            if (stone) c.set([v, g % 1, Math.floor(g) / 15], i * 3);
            else c.set([v * g, v, v * (0.9 + 0.1 * g)], i * 3);
          }
          return { m, c, n };
        });
      } });
  }

  /** Can anything grow here? Returns how damp and wooded it is, with the slope in `n`. */
  _spot(x, z, n, room) {
    const hf = this.hf;
    if (!hf.inside(x, z, 60)) return 0;
    const y = (n.h = hf.heightAt(x, z)), w = woodsAt(hf, x, z, y);
    if (w < 0.05 || hf.waterAt(x, z) > 0.3 || hf.flagsAt(x, z) & (FLAG_LAKE | FLAG_ROAD)) return 0;
    if (this.lakes?.levelAt(x, z) != null) return 0;
    hf.normalAt(x, z, n);
    if (n.y < 0.4) return 0;
    if (Math.min(this.paths.trailDist(x, z, 3), this.paths.clearance(x, z)) < room) return 0;
    return w;
  }

  * _ferns(x0, z0, size, r, out) {
    const n = new THREE.Vector3(), D = Math.round(size / 1.02), g = size / D;
    for (let i = 0; i < D; i++) {
      if (i % 3 === 2) yield;
      for (let j = 0; j < D; j++) {
        const x = x0 + (i + r()) * g, z = z0 + (j + r()) * g, a = r(), b = r(), c = r(), t = r();
        const patch = smoothstep(0.24, 0.42, fbm(x * 0.05 + 7.1, z * 0.05 - 3.3, 3));
        if (a > (0.3 + 0.7 * patch) * this.q.dens) continue;
        const w = this._spot(x, z, n, 0.75 + b * 0.35);
        if (a > w * (0.3 + 0.7 * patch) * this.q.dens) continue;
        const s = (0.75 + 0.75 * b * b) * (0.8 + 0.4 * patch);
        out[c < 0.5 ? 0 : 1].push(x, n.h - 0.03, z, s, t * 6.283, 0.78 + 0.45 * c, 0.86 + 0.3 * t, -n.x / n.y * 0.7, -n.z / n.y * 0.7);
      }
    }
  }

  * _logs(x0, z0, size, r, out) {
    const n = new THREE.Vector3(), hf = this.hf;
    for (let i = 0; i < 2; i++) {
      yield;
      const x = x0 + r() * size, z = z0 + r() * size, a = r() * 6.283, b = r(), k = r() < 0.5 ? 0 : 1, s = 0.36 + 0.34 * b, half = (k ? 8.5 : 12.5) * s, fresh = mulberry32(hash2(Math.round(x * 9), Math.round(z * 9)));
      if (r() > 0.62 || this._spot(x, z, n, 3) < 0.6 || n.y < 0.86) continue;
      const dx = Math.cos(a), dz = -Math.sin(a), h = [];
      for (let q = -1; q <= 1.01; q += 0.25) { const px = x + dx * half * q, pz = z + dz * half * q; h.push(this._spot(px, pz, n, 1.7 + s) > 0.3 ? hf.heightAt(px, pz) : NaN); }
      const slope = (h[8] - h[0]) / (2 * half), mid = (h[0] + h[8]) / 2;
      // only where the ground is even enough to lie on
      if (!h.every((v, q) => Math.abs(v - mid - slope * half * (q / 4 - 1)) < 0.45 * s + 0.12)) continue;
      const y = mid + s * 0.5, gx = slope * dx, gz = slope * dz;
      out[k].push(x, y, z, s, a, 0.9 + 0.3 * b, 1, gx, gz);
      for (let q = -0.9; q < 0.95; q += 0.55 / half) {
        const t = fresh(), u = (fresh() - 0.5) * 0.7 * s, e = q + (fresh() - 0.5) * 0.4 / half, top = s * (1 - 0.38 * (e * 0.5 + 0.5)) * 0.9;
        if (t > 0.62) continue;
        const g = t < 0.2 ? 2 : 3;
        out[g].push(x + dx * half * e - dz * u, y + slope * half * e + top - 0.06 * s, z + dz * half * e + dx * u, g === 2 ? 0.42 + 0.4 * fresh() : 0.5 + 0.3 * fresh(), fresh() * 6.283, 0.95, 1, gx, gz);
      }
    }
  }

  /** Stones on the bars and in the shallows: `step` apart, between two sizes, in drifts. */
  * _stones(step, small, big, x0, z0, size, r, out) {
    const hf = this.hf, n = new THREE.Vector3(), D = Math.round(size / step), g = size / D, dens = (STONES[this.quality] || STONES.medium)[2];
    // most of the park is not river: ask the corners first
    let any = 0;
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) { const x = x0 + i * size, z = z0 + j * size; if (hf.inside(x, z, 60)) any = Math.max(any, hf.waterAt(x, z)); }
    if (any < 0.25) return;
    for (let i = 0; i < D; i++) {
      if (i % 3 === 2) yield;
      for (let j = 0; j < D; j++) {
        const x = x0 + (i + r()) * g, z = z0 + (j + r()) * g, a = r(), b = r(), t = r(), c = r();
        if (!hf.inside(x, z, 60)) continue;
        const w = smoothstep(0.4, 0.68, hf.waterAt(x, z));
        const bar = smoothstep(0.3, 0.56, fbm(x * 0.13 + 3, z * 0.13, 3));   // coarse lags and sandy runs
        if (a > w * (0.3 + 0.7 * bar) * dens || hf.flagsAt(x, z) & (FLAG_LAKE | FLAG_ROAD)) continue;
        if (this.lakes?.levelAt(x, z) != null || this.paths.trailDist(x, z, 3) < 0.7) continue;
        const s = small + (big - small) * Math.pow(b, 2.6) * (0.5 + 0.7 * bar), y = hf.heightAt(x, z);
        const st = this.paths.nearest(x, z, 1.5, ['stream']), wet = st ? 1 - smoothstep(0.1, 1.3, st.dist) : 0;
        hf.normalAt(x, z, n);
        out[Math.floor(c * 2.999)].push(x, y + s * 0.16, z, s * 2, t * 6.283, 0.72 + 0.5 * r(), Math.round(wet * 15) + (s > 0.2 ? 0.95 : 0.25) * (1 - wet * 0.6), -n.x / n.y, -n.z / n.y);
      }
    }
  }

  /** The logs near the hiker, as rows of circles to walk around. */
  _solid(focus) {
    const c = [];
    for (const t of this.logs.tiles.values()) for (const k of [0, 1]) {
      const m = t.meshes[k]; if (!m) continue;
      const a = m.instanceMatrix.array;
      for (let o = 0; o < m.count * 16; o += 16) {
        if (Math.hypot(a[o + 12] - focus.x, a[o + 14] - focus.z) > 40) continue;
        const s = a[o + 5], half = k ? 8.5 : 12.5;
        for (let q = -half; q <= half; q += 0.7) c.push(a[o + 12] + a[o] * q, a[o + 14] + a[o + 2] * q, s * 0.85);
      }
    }
    this.colliders = c;
  }

  * _low(x0, z0, size, r, out) {
    if (this.atmo.season === 'winter') return;   // under the snow; the taller ferns stand out of it
    const n = new THREE.Vector3(), D = Math.round(size / 0.56), g = size / D;
    for (let i = 0; i < D; i++) {
      if (i % 3 === 2) yield;
      for (let j = 0; j < D; j++) {
        const x = x0 + (i + r()) * g, z = z0 + (j + r()) * g, a = r(), b = r(), t = r();
        const w = this._spot(x, z, n, 0.32 + b * 0.3);
        const f = fbm(x * 0.17, z * 0.17, 3), k = f + (t - 0.5) * 0.16 < 0.43 ? 0 : f + (b - 0.5) * 0.3 > 0.53 ? 1 : 2;
        if (a > w * [0.95, 0.75, 0.9][k]) continue;
        out[k].push(x, n.h - 0.015, z, (k === 1 ? 0.9 : 0.85) + 0.5 * b, t * 6.283, 0.8 + 0.4 * r(), 0.88 + 0.24 * r(), -n.x / n.y, -n.z / n.y);
      }
    }
  }

  update(focus) {
    // under the snow at height; a lowland winter leaves the evergreen ferns standing
    const show = this.atmo.season !== 'winter' || this.hf.heightAt(focus.x, focus.z) < 760;
    this.group.visible = show;
    if (show) for (const s of this.sets) s.update(focus);
    if (!show) this.colliders.length = 0;
    else if (Math.hypot(focus.x - this.sx, focus.z - this.sz) > 6 || this.sx === undefined || this.logs.tiles.size !== this.sn) { this.sx = focus.x; this.sz = focus.z; this.sn = this.logs.tiles.size; this._solid(focus); }
  }
}
