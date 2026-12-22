import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';
import { lambert } from './materials.js';

/*
 * Conifers assembled from whole boughs. Each bough card is a single branch of
 * a scanned fir with all of its needles (tools/assets/bake/extract_boughs.py),
 * seen from above for the flat fronds and from the side for the drapes that
 * hang under them. Near and mid trees are real meshes of bent bough cards;
 * further out a tree is one camera-facing quad that shows the nearest of
 * 8 x 3 pre-rendered views of the very same mesh, with its normals, so the
 * light, the silhouette and the colour carry over from one level to the next.
 */

function bark(r0, r1, h, seg, color) {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, 4, true).translate(0, h / 2, 0).toNonIndexed();
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set(color, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('aFoliage', new THREE.BufferAttribute(new Float32Array(n), 1));
  return g;
}

/**
 * Unit-height conifer; groups 0 = bark, 1 = boughs.
 * profile(t): crown radius (fraction of `radius`) at relative crown height t.
 */
export function boughConifer(cards, {
  whorls = 26, perWhorl = 6, crownBase = 0.03, radius = 0.18, profile = (t) => 1 - t,
  droop = 0.35, upturn = 0.35, width = 1.0, segs = 3, sides = 0.8, ragged = 0.3, gaps = 0.08,
  trunkR = 0.013, stubs = 0, seed = 1, leaderH = 0.13, barkColor = [0.115, 0.088, 0.07], fill = 0, split = false,
}) {
  const rnd = mulberry32(seed);
  const tops = cards.by('bough_top'), drapes = cards.by('bough_side');
  const P = [], N = [], U = [], F = [], C = [];
  const lean = [];   // a slow wobble of the crown's outline, different on each side
  for (let i = 0; i < 6; i++) lean.push([rnd() * 6.28, 1 + Math.floor(rnd() * 3), 3 + rnd() * 9, rnd() * 6.28]);
  const wob = (a, y) => 1 + lean.reduce((s, l) => s + Math.sin(a * l[1] + l[0]) * Math.sin(y * l[2] + l[3]), 0) * 0.07;
  const crownR = (t) => radius * Math.max(0.03, profile(t));

  const bough = (y, a, L, W, roll, rect, isTop, slope, from = null) => {
    const dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx;
    const [u0, v0, uw, vh] = rect.uv, ax = rect.axis ?? 0.5;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const rows = [];
    let px = from ? from[0] : dx * trunkR * 0.6, py = from ? from[1] : y, pz = from ? from[2] : dz * trunkR * 0.6;
    for (let k = 0; k <= segs; k++) {
      const q = k / segs;
      rows.push([px, py, pz, q]);
      // sags out from the trunk, then the tip lifts toward the light
      const e = slope * (1.15 - q * 0.5) - upturn * q * q;
      px += dx * Math.cos(e) * L / segs; pz += dz * Math.cos(e) * L / segs; py -= Math.sin(e) * L / segs;
    }
    const vert = ([x, y0, z, q], v) => {
      const o = (v - ax) * W;
      // a frond's sides droop a little: a shallow roof rather than a board
      const roof = isTop ? -Math.abs(o) * 0.28 : 0;
      const X = x + sx * cr * o, Y = y0 + sr * o + roof, Z = z + sz * cr * o;
      const t = Math.min(1, Math.max(0, (Y - crownBase) / (1 - crownBase)));
      const out = Math.min(1, Math.hypot(X, Z) / (crownR(t) + 0.012));
      // light finds the bough tips; the heart of the crown and the underside of each layer stay dark
      let ao = (0.3 + 0.7 * Math.pow(out, 1.6)) * (0.78 + 0.26 * t);
      if (!isTop) ao *= 0.55 + 0.45 * v / Math.max(ax, 0.01) * (v < ax ? 1 : ax / v);
      const up = isTop ? 0.85 : 0.35;
      const nx = dx * (0.35 + 0.65 * q) + sx * (v - ax) * 0.7, nz = dz * (0.35 + 0.65 * q) + sz * (v - ax) * 0.7;
      const l = Math.hypot(nx, up, nz);
      return [X, Y, Z, nx / l, up / l, nz / l, u0 + uw * q, v0 + vh * v, ao, out];
    };
    const put = (...vs) => {
      for (const w of vs) {
        P.push(w[0], w[1], w[2]); N.push(w[3], w[4], w[5]); U.push(w[6], w[7]);
        C.push(w[8], w[8], w[8]); F.push(w[9] * Math.min(1, w[1] * 1.4 + 0.15));
      }
    };
    for (let k = 0; k < segs; k++) {
      const A = vert(rows[k], 0), B = vert(rows[k + 1], 0);
      if (isTop && segs > 2) {
        const Am = vert(rows[k], ax), Bm = vert(rows[k + 1], ax), At = vert(rows[k], 1), Bt = vert(rows[k + 1], 1);
        put(A, B, Bm, A, Bm, Am, Am, Bm, Bt, Am, Bt, At);
      } else {
        const At = vert(rows[k], 1), Bt = vert(rows[k + 1], 1);
        put(A, B, Bt, A, Bt, At);
      }
    }
    return rows;
  };

  const top = 1 - leaderH * 0.72;
  for (let w = 0; w < whorls; w++) {
    // whorls crowd together toward the top, as the yearly growth shortens
    const t = Math.pow(w / (whorls - 1), 0.92);
    const y = crownBase + (top - crownBase) * t;
    const n = Math.max(3, Math.round(perWhorl * (1 - t * 0.3)));
    for (let b = 0; b < n; b++) {
      if (rnd() < gaps * (1 - t)) continue;
      const a = (b / n) * Math.PI * 2 + w * 2.39996 + (rnd() - 0.5) * 0.8;
      const yb = y + (rnd() - 0.5) * (top - crownBase) / whorls * 1.3;
      const tb = (yb - crownBase) / (1 - crownBase);
      const L = crownR(tb) * wob(a, yb) * (1 + (rnd() - 0.6) * ragged) + 0.012;
      const rect = tops[Math.floor(rnd() * tops.length)];
      const slope = droop * (0.7 + rnd() * 0.6) * (1.1 - 0.75 * tb);
      const ar = (rect.size[1] / rect.size[0]) * width;
      if (split && L > radius * 0.25) {
        // the long limbs of an old tree fork: a frond at the tip and side fronds along it,
        // so its needles stay the size of needles
        const limb = bough(yb, a, L * 0.62, L * 0.62 * ar * 0.9, (rnd() - 0.5) * 0.4, rect, true, slope);
        for (const [q, turn, len] of [[segs, 0, 0.44], [segs - 1, 1, 0.46], [segs - 1, -1, 0.46], [1, 1, 0.42], [1, -1, 0.42]]) {
          const r2 = tops[Math.floor(rnd() * tops.length)], l2 = L * len * (0.8 + rnd() * 0.4), p = limb[q];
          bough(0, a + turn * (0.6 + rnd() * 0.45), l2, l2 * ar, (rnd() - 0.5) * 0.5, r2, true, slope * (0.8 + rnd() * 0.5), [p[0], p[1] - 0.001, p[2]]);
        }
      } else bough(yb, a, L, L * ar, (rnd() - 0.5) * 0.5, rect, true, slope);
      if (rnd() < sides && drapes.length) {
        const s = drapes[Math.floor(rnd() * drapes.length)];
        bough(yb - 0.001, a + (rnd() - 0.5) * 0.35, L * 0.97, L * (s.size[1] / s.size[0]) * width, Math.PI / 2 + (rnd() - 0.5) * 0.5, s, false, slope);
      }
    }
    // short inner boughs close the view through the crown
    for (let b = 0; b < fill; b++) {
      const a = rnd() * 6.283, s = drapes[Math.floor(rnd() * drapes.length)];
      const L = crownR(t) * (0.5 + rnd() * 0.15);
      bough(y + (rnd() - 0.5) * 0.02, a, L, L * 0.6, Math.PI / 2 + (rnd() - 0.5) * 0.4, s, false, droop);
    }
  }
  // the spire: a bare leader above ever shorter whorls that reach upward, to a point
  const tipR = Math.min(leaderH * 0.3, Math.max(crownR((top - crownBase) / (1 - crownBase)), radius * 0.1) + 0.014);
  for (let w = 0, W = segs > 2 ? 9 : 6; w < W; w++) {
    const q = (w + 0.4) / W, y = top + (0.985 - top) * q, n = q > 0.75 ? 3 : 5;
    for (let b = 0; b < n; b++) {
      const rect = tops[Math.floor(rnd() * tops.length)], L = tipR * Math.pow(1 - q, 0.85) * (0.75 + rnd() * 0.5) + 0.005;
      bough(y, (b / n) * 6.283 + w * 2.4 + (rnd() - 0.5) * 0.7, L, L * (rect.size[1] / rect.size[0]) * width * 0.9, (rnd() - 0.5) * 0.8, rect, true, 0.1 - 0.75 * q - rnd() * 0.25);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('aFoliage', new THREE.Float32BufferAttribute(F, 1));
  const wood = [bark(trunkR, trunkR * 0.05, 1.0, segs > 2 ? 9 : 5, barkColor)];
  {
    // inside the crown the trunk stands in the boughs' shade
    const p = wood[0].attributes.position, c = wood[0].attributes.color;
    for (let i = 0; i < p.count; i++) {
      const s = 1 - 0.72 * Math.min(1, Math.max(0, (p.getY(i) - crownBase) / 0.14 + 0.35));
      c.setXYZ(i, c.getX(i) * s, c.getY(i) * s, c.getZ(i) * s);
    }
  }
  for (let i = 0; i < stubs; i++) {
    const y = 0.1 + rnd() * Math.max(0.02, crownBase - 0.08), l = 0.01 + rnd() * rnd() * 0.055;
    wood.push(bark(trunkR * 0.1, trunkR * 0.03, l, 3, [0.13, 0.11, 0.1]).rotateZ(-1.8 - rnd() * 0.5).rotateY(rnd() * 6.283).translate(0, y, 0));
  }
  return mergeGeometries([mergeGeometries(wood), g], true);
}

/**
 * A small broad-leaved tree of unit height: a few leaning stems that fork into
 * limbs, each ending in sprays of scanned leaves. Groups 0 = bark, 1 = leaves.
 */
export function leafyTree(cards, seed = 5) {
  const rnd = mulberry32(seed), wood = [], tips = [];
  // a limb: a tapering tube along a curve through its joints
  const limb = (pts, r0, r1, seg, col = [0.115, 0.088, 0.07]) => {
    const c = new THREE.CatmullRomCurve3(pts), n = (pts.length - 1) * (seg > 5 ? 3 : 2), P = [], N = [], T = [], I = [];
    const t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3();
    for (let k = 0; k <= n; k++) {
      const q = k / n, r = r0 + (r1 - r0) * Math.pow(q, 0.8); c.getPoint(q, p); c.getTangent(q, t);
      a.set(0.3, 0.1, 1).cross(t).normalize(); b.crossVectors(t, a);
      for (let i = 0; i <= seg; i++) {
        const w = i / seg * 6.2832, x = Math.cos(w), y = Math.sin(w), nx = a.x * x + b.x * y, ny = a.y * x + b.y * y, nz = a.z * x + b.z * y;
        P.push(p.x + nx * r, p.y + ny * r, p.z + nz * r); N.push(nx, ny, nz); T.push(i / seg * 0.5, q * 9 * (pts.length > 3 ? 1 : 0.3));
        if (k < n && i < seg) { const o = k * (seg + 1) + i; I.push(o, o + 1, o + seg + 1, o + 1, o + seg + 2, o + seg + 1); }
      }
    }
    const g = new THREE.BufferGeometry(); g.setIndex(I);
    for (const [k, v, s] of [['position', P, 3], ['normal', N, 3], ['uv', T, 2], ['color', P.map((_, i) => col[i % 3]), 3], ['aFoliage', new Array(P.length / 3).fill(0), 1]]) g.setAttribute(k, new THREE.Float32BufferAttribute(v, s));
    wood.push(g.toNonIndexed());
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  for (let s = 0; s < 3; s++) {
    const az = s * 2.1 + rnd() * 0.8, lean = 0.05 + rnd() * 0.1;
    let p = V(Math.cos(az) * 0.012, -0.01, Math.sin(az) * 0.012), r = 0.013 - s * 0.002;
    const n = 5, topY = 0.86 - s * 0.12, stem = [p];
    for (let k = 1; k <= n; k++) {
      const q = k / n, w = lean + q * 0.12, b = V(Math.cos(az) * w + (rnd() - 0.5) * 0.03, topY * q, Math.sin(az) * w + (rnd() - 0.5) * 0.03);
      stem.push(b);
      if (q > 0.3) for (let j = 0; j < 4; j++) {
        const a = rnd() * 6.283, l = (0.12 + rnd() * 0.17) * (1.25 - q * 0.6), e = b.clone().add(V(Math.cos(a) * l, l * (0.25 + rnd() * 0.5), Math.sin(a) * l));
        const m = b.clone().lerp(e, 0.5); m.y += l * 0.1;
        limb([b, m, e], r * 0.42, r * 0.1, 4);
        tips.push(e, b.clone().lerp(e, 0.6));
      }
      p = b; r *= 0.8;
    }
    limb(stem, 0.013 - s * 0.002, r, 7);
    tips.push(p);
  }
  const P = [], N = [], U = [], I = [], top = cards.by('maple');
  const c0 = V(0, 0.58, 0), n = V(0, 0, 0);
  for (const t of tips) {
    for (let k = 0; k < 6; k++) {
      // tiers of flat sprays, a few hanging
      const flat = k % 3 > 0, c = top[Math.floor(rnd() * top.length)];
      const w = (0.055 + rnd() * 0.045), h = w * c.size[1] / c.size[0], a = rnd() * 6.283, tl = flat ? (rnd() - 0.5) * 2.1 : 1.571 + (rnd() - 0.5) * 1.6;
      const vary = 0.42 + rnd() * 0.95;
      const ux = Math.cos(a), uz = Math.sin(a), vx = -uz * Math.cos(tl), vy = Math.sin(tl), vz = ux * Math.cos(tl);
      const drop = (flat ? 0 : -h * 0.45) + (rnd() - 0.5) * 0.05;
      const jx = (rnd() + rnd() - 1) * 0.13, jy = (rnd() + rnd() - 1) * 0.1, jz = (rnd() + rnd() - 1) * 0.13;
      const at = (i, j) => V(t.x + jx + ux * w * i + vx * h * j, t.y + jy + drop + vy * h * j, t.z + jz + uz * w * i + vz * h * j);
      const q = [at(-0.5, flat ? -0.5 : 0), at(0.5, flat ? -0.5 : 0), at(0.5, flat ? 0.5 : 1), at(-0.5, flat ? 0.5 : 1)], uv = c.uv, e = 0.0012;
      const Q = [[uv[0] + e, uv[1] + e], [uv[0] + uv[2] - e, uv[1] + e], [uv[0] + uv[2] - e, uv[1] + uv[3] - e], [uv[0] + e, uv[1] + uv[3] - e]];
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const p = q[i];
        n.copy(p).sub(c0); n.y = n.y * 0.8 + 0.12; n.normalize();
        P.push(p.x, p.y, p.z); N.push(n.x, n.y, n.z); U.push(...Q[i]);
        // sprays differ in tone, and those deep in the crown sit in its shade
        const dc = p.distanceTo(c0);
        I.push((flat ? 11.9 : 12.5) * vary * (0.45 + 0.75 * Math.min(1, dc * 2.6)), Math.min(1, 0.2 + dc * 1.8));
      }
    }
  }
  const g = new THREE.BufferGeometry(), cnt = P.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(cnt * 3).fill(1), 3));
  g.setAttribute('aFoliage', new THREE.Float32BufferAttribute(new Float32Array(cnt).fill(1), 1));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(I, 2));
  const w = mergeGeometries(wood);
  w.setAttribute('aInfo', new THREE.Float32BufferAttribute(new Float32Array(w.attributes.position.count * 2), 2));
  return mergeGeometries([w, g], true);
}

/* ------------------------------------------------------------------------ */

const AZ = 8, ELS = [0, 30, 62];

/** Renders a tree from AZ x ELS directions into an albedo and a normal atlas. */
export function bakeViews(renderer, geometry, foliage, { cw = 160, ch = 384, barkMap = null } = {}) {
  geometry.computeBoundingBox();
  const pos = geometry.attributes.position;
  let R = 0;
  for (let i = 0; i < pos.count; i++) R = Math.max(R, Math.hypot(pos.getX(i), pos.getZ(i)));
  R *= 1.02;
  const H = Math.max(1, geometry.boundingBox.max.y), W = AZ * cw, HH = ELS.length * ch;
  const mk = () => {
    const rt = new THREE.WebGLRenderTarget(W, HH, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    rt.texture.anisotropy = 4;
    return rt;
  };
  const color = mk(), normal = mk();
  color.texture.colorSpace = THREE.NoColorSpace;
  // albedo is stored gamma-encoded by hand: linear 8-bit bands in the crown's dark heart
  const shader = (kind, map) => new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { map: { value: map }, uLeaf: { value: map ? 1 : 0 } },
    vertexShader: 'attribute vec3 color; varying vec2 vU; varying vec3 vC, vN, vP; void main(){ vU = uv; vP = position; vC = color; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D map; uniform float uLeaf; varying vec2 vU; varying vec3 vC, vN, vP;
      void main(){ vec3 c = vC; if (uLeaf > 0.5) { vec4 t = texture2D(map, vU); if (t.a < 0.4) discard; c *= t.rgb; }
        else {
          // furrowed bark, darker in the cracks (and warmed against the needle tint every far tree gets)
          float a_ = atan(vN.x, vN.z) * 9.0, f_ = sin(a_ + sin(vP.y * 60.0 + a_) * 0.9) * 0.5 + 0.5, g_ = fract(sin(dot(floor(vec2(a_ * 1.5, vP.y * 90.0)), vec2(12.99, 78.2))) * 43758.5);
          c *= vec3(0.74, 0.58, 0.5) * (0.5 + 0.55 * f_) * (0.75 + 0.5 * g_);
        }
        gl_FragColor = ${kind === 'color' ? 'vec4(sqrt(c), 1.0)' : 'vec4(normalize(vN) * 0.5 + 0.5, 1.0)'}; }`,
  });
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(geometry);
  scene.add(mesh);
  const prev = renderer.getRenderTarget(), pa = renderer.getClearAlpha(), pc = renderer.getClearColor(new THREE.Color());
  const auto = renderer.autoClear;
  const cam = new THREE.OrthographicCamera(-R, R, 1, -1, 0.1, 10);
  for (const [rt, kind] of [[color, 'color'], [normal, 'normal']]) {
    mesh.material = [shader(kind, null), shader(kind, foliage)];
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.autoClear = false;
    for (let e = 0; e < ELS.length; e++) {
      const el = ELS[e] * Math.PI / 180, hh = (H * Math.cos(el) + 2 * R * Math.sin(el)) / 2;
      cam.top = hh; cam.bottom = -hh; cam.updateProjectionMatrix();
      for (let k = 0; k < AZ; k++) {
        const a = (k / AZ) * Math.PI * 2;
        cam.position.set(Math.sin(a) * Math.cos(el) * 4, H / 2 + Math.sin(el) * 4, Math.cos(a) * Math.cos(el) * 4);
        cam.lookAt(0, H / 2, 0);
        rt.viewport.set(k * cw, e * ch, cw, ch);
        rt.scissor.set(k * cw, e * ch, cw, ch);
        rt.scissorTest = true;
        renderer.setRenderTarget(rt);
        renderer.render(scene, cam);
      }
    }
    rt.scissorTest = false;
    rt.viewport.set(0, 0, W, HH);
    renderer.autoClear = auto;
    for (const m of mesh.material) m.dispose();
  }
  renderer.setRenderTarget(prev);
  renderer.setClearColor(pc, pa);
  return { color: color.texture, normal: normal.texture, R, H, size: [W, HH] };
}

/** Winter: snow lodged on the upper sides of the boughs (runs once `normal` is known). */
export const SNOW_LOAD = /* glsl */ `
  if (uSeason > 1.5) {
    float up_ = dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec3 sp_ = vWorldPos * vec3(1.5, 2.4, 1.5);
    float s_ = smoothstep(0.2, 0.75, up_ + (vnoise(sp_.xz + sp_.y) - 0.5) * 1.1) * smoothstep(480.0, 900.0, vWorldPos.y);
    // it lies along the sprays, not across the gaps between them, and up close it is lumpy and broken
    float lm_ = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)), nr_ = 1.0 - smoothstep(6.0, 30.0, length(vWorldPos - cameraPosition));
    s_ *= mix(1.0, smoothstep(0.008, 0.05, lm_) * smoothstep(0.2, 0.55, vnoise(vWorldPos.xz * 23.0 + vWorldPos.y * 17.0) * 0.6 + s_ * 0.4), nr_);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.82, 0.88) * mix(1.0, 0.72 + 0.4 * smoothstep(0.01, 0.09, lm_), nr_), s_ * 0.86);
  }`;

const VIEW_GLSL = /* glsl */ `
  attribute vec4 aTree;             // x: cos, y: sin of the tree's yaw, z: width scale, w: height
  uniform vec2 uTreeRH;
  varying vec2 vUa, vUb;
  varying float vMixV;
  varying vec2 vYaw;
  // picks the two nearest azimuth views and the nearest elevation, and faces the quad to the eye
  vec3 treeQuad(vec2 q, vec3 base, vec3 toEye) {
    vec3 c = base + vec3(0.0, 0.5 * aTree.w * uTreeRH.y, 0.0);
    vec3 d = normalize(toEye);
    float el = asin(clamp(d.y, 0.0, 1.0)) * 57.29578;
    float ei = el < 15.0 ? 0.0 : el < 46.0 ? 1.0 : 2.0;
    float e = (ei < 0.5 ? 0.0 : ei < 1.5 ? 30.0 : 62.0) / 57.29578;
    vec2 h = length(d.xz) > 1e-3 ? normalize(d.xz) : vec2(0.0, 1.0);
    // into the tree's own frame
    vec2 l = vec2(h.x * aTree.x - h.y * aTree.y, h.x * aTree.y + h.y * aTree.x);
    float a = atan(l.x, l.y) / 6.2831853 * ${AZ}.0;
    float k = floor(a), f = a - k;
    vMixV = smoothstep(0.32, 0.68, f);
    vec2 cell = vec2((q.x + 1.0) * 0.5, (q.y + 1.0) * 0.5);
    cell = cell * vec2(0.985, 0.994) + vec2(0.0075, 0.003);
    vUa = vec2((mod(k, ${AZ}.0) + cell.x) / ${AZ}.0, (ei + cell.y) / ${ELS.length}.0);
    vUb = vec2((mod(k + 1.0, ${AZ}.0) + cell.x) / ${AZ}.0, (ei + cell.y) / ${ELS.length}.0);
    vec3 right = vec3(h.y, 0.0, -h.x);
    vec3 up = vec3(-h.x * sin(e), cos(e), -h.y * sin(e));
    float hh = 0.5 * (uTreeRH.y * cos(e) * aTree.w + 2.0 * uTreeRH.x * sin(e) * aTree.z);
    vYaw = aTree.xy;
    return c + right * q.x * uTreeRH.x * aTree.z + up * q.y * hh;
  }`;

/**
 * Instanced far trees. put(i, x, y, z, w, h, rot, r, g, b) writes one; each is
 * a single quad.
 */
export class FarTrees {
  constructor(atmo, views, cap, { shadow = true, tint = '', far = false } = {}) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.base = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.tree = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aBase', this.base);
    g.setAttribute('aTree', this.tree);
    g.setAttribute('aTint', this.tint);
    g.instanceCount = 0;
    this.cap = cap;
    const own = { uTreeRH: { value: new THREE.Vector2(views.R, views.H) }, tTree: { value: views.color }, tTreeN: { value: views.normal }, uTreeTex: { value: new THREE.Vector2(...views.size) } };
    const SAMPLE = /* glsl */ `
      vec4 tA = texture2D(tTree, vUa), tB = texture2D(tTree, vUb);
      vec4 tC = mix(tA, tB, vMixV);
      vec2 dx_ = dFdx(vUa * uTreeTex), dy_ = dFdy(vUa * uTreeTex);
      float lod_ = max(0.0, 0.5 * log2(max(dot(dx_, dx_), dot(dy_, dy_))));
      // hold the crown's coverage as the mips average it away
      float alpha_ = tC.a * (1.0 + lod_ * 0.42);`;
    const mat = lambert(atmo, { alphaTest: 0.5, side: THREE.DoubleSide }, {
      key: 'far-tree', uniforms: own,
      vertexPars: `attribute vec3 aBase, aTint; varying vec3 vTint; ${VIEW_GLSL}`,
      vertexBegin: 'transformed = treeQuad(position.xy, aBase, cameraPosition - (aBase + vec3(0.0, 0.5 * aTree.w, 0.0))); vTint = aTint;',
      fragmentPars: `varying vec3 vTint; varying vec2 vUa, vUb, vYaw; varying float vMixV;
        uniform sampler2D tTree, tTreeN; uniform vec2 uTreeTex; uniform vec3 uLightColor; uniform float uSeason;`,
      colorFragment: `${SAMPLE}
        diffuseColor.a = alpha_;
        vec3 alb_ = tC.rgb / max(tC.a, 0.05);
        diffuseColor.rgb = alb_ * alb_ * vTint;
        ${tint}`,
      normalFragment: `{
          vec4 nA = texture2D(tTreeN, vUa), nB = texture2D(tTreeN, vUb), nC = mix(nA, nB, vMixV);
          vec3 ln = nC.rgb / max(nC.a, 0.05) * 2.0 - 1.0;
          vec3 wn = vec3(ln.x * vYaw.x + ln.z * vYaw.y, ln.y, -ln.x * vYaw.y + ln.z * vYaw.x);
          normal = normalize((viewMatrix * vec4(normalize(wn), 0.0)).xyz);
        }
        ${SNOW_LOAD}`,
      lightsEnd: `{
          float back = pow(max(dot(normalize(vWorldPos - cameraPosition), uSunDir), 0.0), 3.0);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uLightColor * terrainShadowAt(vWorldPos) * mix(0.3, 1.0, min(sunSeen, 1.0)) * (0.16 * back + 0.02);
        }`,
    });
    mat.alphaToCoverage = true;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = !far;
    this.mesh.castShadow = shadow;
    if (shadow) {
      const dm = new THREE.MeshDepthMaterial({ alphaTest: 0.5, side: THREE.DoubleSide });
      dm.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, own);
        s.vertexShader = s.vertexShader
          .replace('#include <common>', `#include <common>\nattribute vec3 aBase;\n${VIEW_GLSL}`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            transformed = treeQuad(position.xy, aBase, vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]));`);
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vUa, vUb; varying float vMixV; uniform sampler2D tTree;')
          .replace('#include <alphatest_fragment>', 'if (mix(texture2D(tTree, vUa).a, texture2D(tTree, vUb).a, vMixV) < 0.35) discard;');
      };
      dm.customProgramCacheKey = () => 'far-tree-depth';
      this.mesh.customDepthMaterial = dm;
    }
    this.n = 0;
  }

  begin() { this.n = 0; }

  put(x, y, z, w, h, rot, r, g, b) {
    const i = this.n;
    if (i >= this.cap) return;
    this.n = i + 1;
    const B = this.base.array, T = this.tree.array, C = this.tint.array;
    B[i * 3] = x; B[i * 3 + 1] = y; B[i * 3 + 2] = z;
    T[i * 4] = Math.cos(rot); T[i * 4 + 1] = Math.sin(rot); T[i * 4 + 2] = w; T[i * 4 + 3] = h;
    C[i * 3] = r; C[i * 3 + 1] = g; C[i * 3 + 2] = b;
  }

  end() {
    this.mesh.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const a of [this.base, this.tree, this.tint]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }
  }
}
