import { kept, drawScale } from '../tex/squeeze.js';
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

  const limbs = [];
  const bough = (y, a, L, W, roll, rect, isTop, slope, from = null, sg = segs) => {
    const dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx;
    const [u0, v0, uw, vh] = rect.uv, ax = rect.axis ?? 0.5;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const rows = [];
    let px = from ? from[0] : dx * trunkR * 0.6, py = from ? from[1] : y, pz = from ? from[2] : dz * trunkR * 0.6;
    for (let k = 0; k <= sg; k++) {
      const q = k / sg;
      rows.push([px, py, pz, q]);
      // sags out from the trunk, then the tip lifts toward the light
      const e = slope * (1.15 - q * 0.5) - upturn * q * q;
      px += dx * Math.cos(e) * L / sg; pz += dz * Math.cos(e) * L / sg; py -= Math.sin(e) * L / sg;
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
    for (let k = 0; k < sg; k++) {
      const A = vert(rows[k], 0), B = vert(rows[k + 1], 0);
      if (isTop && sg > 2) {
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
        // the long limb of an old tree is wood, with sprays of real size along both sides of it:
        // longest a third of the way out, hanging a little, their undersides trailing
        const limb = [], n = 6, dx = Math.cos(a), dz = Math.sin(a);
        let px = dx * trunkR * 0.6, py = yb, pz = dz * trunkR * 0.6, turn = a;
        for (let k = 0; k <= n; k++) {
          limb.push([px, py, pz, turn]);
          const q = k / n, e = slope * (1.15 - q * 0.5) - upturn * q * q;
          turn += (rnd() - 0.5) * 0.16;
          px += Math.cos(turn) * Math.cos(e) * L / n; pz += Math.sin(turn) * Math.cos(e) * L / n; py -= Math.sin(e) * L / n;
        }
        limbs.push([limb, trunkR * (0.1 + 0.16 * Math.min(1, L / radius))]);
        const on = (q) => { const f = Math.min(q, 0.9999) * n, k = Math.floor(f), g = f - k, A = limb[k], B = limb[k + 1]; return [0, 1, 2, 3].map((c) => A[c] + (B[c] - A[c]) * g); };
        const m = 13;
        for (let k = 0; k < m; k++) {
          const q = 0.2 + 0.78 * (k + rnd() * 0.7) / m, side = k % 2 ? 1 : -1, p = on(q);
          const l2 = L * (0.15 + 0.27 * (1 - q) * Math.min(1, q * 2.6 + 0.2)) * (0.75 + rnd() * 0.5), r2 = tops[Math.floor(rnd() * tops.length)];
          bough(0, p[3] + side * (0.5 + 0.55 * (1 - q) + rnd() * 0.35), l2, l2 * ar * 1.05, (rnd() - 0.5) * 0.7, r2, true, slope * (0.6 + rnd() * 0.8) + 0.08, p, 2);
          if (k % 3 === 1 && drapes.length) {
            const s2 = drapes[Math.floor(rnd() * drapes.length)], l3 = l2 * 1.1;
            bough(0, p[3] + side * (0.3 + rnd() * 0.5), l3, l3 * (s2.size[1] / s2.size[0]) * width, Math.PI / 2 + (rnd() - 0.5) * 0.8, s2, false, slope + 0.1, p, 2);
          }
        }
        const p = on(0.9); bough(0, p[3], L * 0.24, L * 0.24 * ar, (rnd() - 0.5) * 0.5, rect, true, slope * 0.8, p, 2);
        continue;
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
  // the limbs themselves: three-sided, tapering, following their curve
  if (limbs.length) {
    const LP = [], LN = [], LU = [], LC = [], LF = [];
    for (const [pts, r0] of limbs) {
      const ring = (k) => { const q = k / (pts.length - 1), rr = r0 * (1 - 0.82 * q), [x, y, z, t] = pts[k]; return [0, 1, 2].map((i) => { const w = i * 2.0944 + 0.5, u = Math.cos(w), v = Math.sin(w); return [x - Math.sin(t) * u * rr, y + v * rr, z + Math.cos(t) * u * rr, -Math.sin(t) * u, v, Math.cos(t) * u, i / 3 * 0.4, q * 2, 1 - 0.55 * q]; }); };
      for (let k = 0; k < pts.length - 1; k += 2) {
        const A = ring(k), B = ring(Math.min(k + 2, pts.length - 1));
        for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; for (const w of [A[i], B[i], B[j], A[i], B[j], A[j]]) { LP.push(w[0], w[1], w[2]); LN.push(w[3], w[4], w[5]); LU.push(w[6], w[7]); LC.push(barkColor[0] * 0.55 * w[8], barkColor[1] * 0.55 * w[8], barkColor[2] * 0.55 * w[8]); LF.push(0); } }
      }
    }
    const lg = new THREE.BufferGeometry();
    for (const [k, v, n] of [['position', LP, 3], ['normal', LN, 3], ['uv', LU, 2], ['color', LC, 3], ['aFoliage', LF, 1]]) lg.setAttribute(k, new THREE.Float32BufferAttribute(v, n));
    wood.push(lg);
  }
  for (let i = 0; i < stubs; i++) {
    const y = 0.1 + rnd() * Math.max(0.02, crownBase - 0.08), l = 0.01 + rnd() * rnd() * 0.055;
    wood.push(bark(trunkR * 0.1, trunkR * 0.03, l, 3, [0.13, 0.11, 0.1]).rotateZ(-1.8 - rnd() * 0.5).rotateY(rnd() * 6.283).translate(0, y, 0));
  }
  return mergeGeometries([mergeGeometries(wood), g], true);
}

/**
 * A small broad-leaved tree (or bush) of unit height: a few leaning stems that fork into limbs and
 * twigs, with a scanned leaf at every node, in opposite pairs. Each leaf is a quad creased on its
 * midrib that hangs at its own angle. Groups 0 = bark, 1 = leaves.
 * aInfo = (daylight that reaches it, own random number, stalk 0 .. tip 1).
 */
export function leafyTree({ seed = 5, stems = 3, reach = 1, thick = 1, twigs = 5, pairs = 3, leaf = 0.02, fine = true }) {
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
    wood.push(g);
  };
  // twigs are too thin for any of that: three sides, straight, all in one geometry
  const TW = { P: [], N: [], U: [], C: [], I: [] };
  const twig = (a, b, yaw, r) => {
    const o = TW.P.length / 3, sx = -Math.sin(yaw), sz = Math.cos(yaw);
    for (const [p, w, q] of [[a, r, 0], [b, r * 0.4, 1]]) for (const [f, g] of [[0, 1], [0.87, -0.5], [-0.87, -0.5]]) {
      TW.P.push(p.x + sx * f * w, p.y + g * w, p.z + sz * f * w); TW.N.push(sx * f, g, sz * f); TW.U.push(f * 0.1, q); TW.C.push(0.13, 0.07, 0.05);
    }
    for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; TW.I.push(o + i, o + i + 3, o + j, o + j, o + i + 3, o + j + 3); }
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  for (let s = 0; s < stems; s++) {
    const az = s * 6.3 / stems + rnd() * 0.8, lean = (0.05 + rnd() * 0.1) * reach;
    let p = V(Math.cos(az) * 0.012, -0.01, Math.sin(az) * 0.012), r = (0.013 - s * 0.006 / stems) * thick;
    const n = 5, topY = 0.86 - s * 0.36 / stems, stem = [p];
    for (let k = 1; k <= n; k++) {
      const q = k / n, w = lean + q * 0.12 * reach, b = V(Math.cos(az) * w + (rnd() - 0.5) * 0.03, topY * q, Math.sin(az) * w + (rnd() - 0.5) * 0.03);
      stem.push(b);
      if (q > 0.3) for (let j = 0; j < 4; j++) {
        const a = rnd() * 6.283, l = (0.12 + rnd() * 0.17) * (1.25 - q * 0.6) * (0.6 + 0.4 * reach), e = b.clone().add(V(Math.cos(a) * l, l * (0.25 + rnd() * 0.5), Math.sin(a) * l));
        const m = b.clone().lerp(e, 0.5); m.y += l * 0.1;
        limb([b, m, e], r * 0.42, r * 0.1, fine ? 4 : 3);
        tips.push([e, a, 1], [b.clone().lerp(e, 0.6), a + (j % 2 ? 1 : -1), 0.8]);
      }
      p = b; r *= 0.8;
    }
    limb(stem, (0.013 - s * 0.006 / stems) * thick, r, fine ? 7 : 5);
    tips.push([p, az, 0.9]);
  }
  const P = [], N = [], U = [], I = [], X = [];
  const c0 = V(0, 0.56, 0), d = V(0, 0, 0), sd = V(0, 0, 0), up = V(0, 0, 0), dome = V(0, 0, 0), n = V(0, 0, 0);
  const one = (o, yaw, L, droop, tw) => {
    const k = Math.floor(rnd() * 8), u0 = (k % 4) / 4, v0 = k < 4 ? 0.5 : 0, own = rnd();
    d.set(Math.cos(yaw) * Math.cos(droop), -Math.sin(droop), Math.sin(yaw) * Math.cos(droop));
    sd.set(-Math.sin(yaw), 0, Math.cos(yaw)); up.crossVectors(sd, d).normalize(); if (up.y < 0) up.negate();
    // each leaf rolls a little about its own stalk
    const cr = Math.cos(tw), sr = Math.sin(tw), ax = sd.x * cr + up.x * sr, ay = sd.y * cr + up.y * sr, az = sd.z * cr + up.z * sr;
    up.set(up.x * cr - sd.x * sr, up.y * cr - sd.y * sr, up.z * cr - sd.z * sr);
    const b = P.length / 3, fold = 0.1 + rnd() * 0.16;
    dome.copy(o).sub(c0); const dc = dome.length(); dome.y = dome.y * 0.8 + 0.14; dome.normalize();
    // daylight comes from above and outside: the heart of the crown is dim
    const lit = Math.min(1.15, 0.42 + 1.8 * dc * (0.75 + 0.35 * dome.y) + 0.25 * Math.max(0, o.y - 0.6));
    for (const [f, g] of [[0, 0], [0.5, 0.5], [1, 0], [0.5, -0.5]]) {
      const h = Math.abs(g) * fold * 2 - f * f * 0.12;
      P.push(o.x + (d.x * f + ax * g + up.x * h) * L, o.y + (d.y * f + ay * g + up.y * h) * L, o.z + (d.z * f + az * g + up.z * h) * L);
      n.copy(up).addScaledVector(V(ax, ay, az), -g * fold * 1.6).multiplyScalar(0.62).addScaledVector(dome, 0.5).normalize();
      N.push(n.x, n.y, n.z); I.push(lit, own, f);
    }
    // the cell's diagonal is the midrib: lower left = stalk, upper right = tip
    const e = 0.002, w = 0.25 - e, q = 0.5 - e;
    U.push(u0 + e, v0 + e, u0 + e, v0 + q, u0 + w, v0 + q, u0 + w, v0 + e);
    X.push(b, b + 2, b + 1, b, b + 3, b + 2);
  };
  for (const [t, a0, size] of tips) {
    for (let k = 0; k < twigs; k++) {
      // twigs spread flat, in tiers, the way a tree in shade lays its leaves out to the light
      const a = a0 + (k ? (rnd() - 0.5) * 4.6 : 0), l = (0.055 + rnd() * 0.06) * size * (0.7 + 0.3 * reach), lift = (rnd() - 0.42) * 0.5;
      const e = V(t.x + Math.cos(a) * l, t.y + l * lift, t.z + Math.sin(a) * l);
      if (fine) twig(t, e, a, 0.0011 * thick);
      for (let i = 1; i <= pairs; i++) {
        const q = i / pairs, o = t.clone().lerp(e, q);
        for (const s of [-1, 1]) one(o, a + s * (0.75 + rnd() * 0.6), leaf * (0.62 + rnd() * 0.62), 0.05 + rnd() * rnd() * 1.1, (rnd() - 0.5) * 0.9);
      }
      one(e, a + (rnd() - 0.5) * 0.4, leaf * (0.8 + rnd() * 0.5), 0.1 + rnd() * 0.5, (rnd() - 0.5) * 0.7);
    }
  }
  const g = new THREE.BufferGeometry(), cnt = P.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(cnt * 3).fill(1), 3));
  g.setAttribute('aFoliage', new THREE.Float32BufferAttribute(new Float32Array(cnt).fill(1), 1));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(I, 3));
  g.setIndex(X);
  if (TW.I.length) {
    const tg = new THREE.BufferGeometry(); tg.setIndex(TW.I);
    for (const [k, v, n] of [['position', TW.P, 3], ['normal', TW.N, 3], ['uv', TW.U, 2], ['color', TW.C, 3], ['aFoliage', new Array(TW.P.length / 3).fill(0), 1]]) tg.setAttribute(k, new THREE.Float32BufferAttribute(v, n));
    wood.push(tg);
  }
  const w = mergeGeometries(wood);
  w.setAttribute('aInfo', new THREE.Float32BufferAttribute(new Float32Array(w.attributes.position.count * 3), 3));
  return mergeGeometries([w, g], true);
}

/** Broad leaves from the maple atlas: the scan's own autumn colours, leaned toward the tree's. */
export function leafMaterial(atmo, map, key, sway) {
  const m = lambert(atmo, { map, alphaTest: 0.42, side: THREE.DoubleSide }, {
    key: `mapleleaf-${key}`, rough: 0.5, sheen: 0.8, leaf: true,
    vertexPars: 'attribute vec3 aInfo;\nvarying vec3 vInfo;\nvarying vec3 vTint;',
    colorVertex: 'vColor.rgb = vec3(1.0);',
    vertexBegin: /* glsl */ `
      vInfo = aInfo;
      #ifdef USE_INSTANCING
      {
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #endif
        vec2 ip = instanceMatrix[3].xz;
        float gust = sin(uTime * 0.9 - dot(ip, vec2(0.11, 0.07)) + 2.0 * vnoise(ip * 0.05 + uTime * 0.12)), k = position.y * position.y * ${sway.toFixed(3)};
        transformed.x += (gust * 0.75 + 0.4) * k; transformed.z += gust * 0.4 * k;
        // every leaf trembles on its own stalk, more in a gust
        float t_ = uTime * (2.6 + 3.0 * aInfo.y) + aInfo.y * 61.0;
        transformed += vec3(sin(t_) * 0.4, sin(t_ * 1.13 + 1.0), cos(t_ * 0.9) * 0.4) * aInfo.z * ${key === 'bush' ? '0.0045' : '0.0016'} * (0.45 + 0.55 * max(gust, 0.0));
        ${key === 'bush' ? 'transformed += plantPush(transformed, 0.5);' : ''}
      }
      #endif`,
    fragmentPars: 'varying vec3 vInfo;\nvarying vec3 vTint;\nuniform vec3 uLightColor, uAmbient;\nuniform float uSeason;',
    colorFragment: /* glsl */ `
      {
        if (uSeason > 1.5) discard;
        vec2 dx = dFdx(vMapUv * vec2(2048.0, 1024.0)), dy = dFdy(vMapUv * vec2(2048.0, 1024.0));
        float mip = 0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1.0));
        vec3 tx = diffuseColor.rgb * 5.0;                     // the atlas averages 0.2
        float l = dot(tx, vec3(0.3, 0.59, 0.11)), L = dot(vTint, vec3(0.3, 0.59, 0.11)), own = fract(vInfo.y * 7.31);
        vec3 c = vTint * mix(0.3 + 0.7 * l, 1.0, 0.7 * smoothstep(3.0, 6.0, mip));
        if (uSeason > 0.5) {
          // the leaves on one tree turn one by one
          float turned = smoothstep(0.75, 1.5, vTint.r / max(vTint.g, 0.001)), g_ = smoothstep(0.35, 0.75, vInfo.y + 0.55 * turned - 0.2);
          vec3 real = mix(vec3(l), tx, 0.86) * mix(vec3(0.72, 1.06, 0.8), vec3(1.06, 0.95, 0.85), g_) * mix(vec3(1.0), vTint / L, 0.42);
          c = mix(c, real * L, 0.78);
        }
        diffuseColor.rgb = c * (0.74 + 0.52 * own) * vInfo.x * 1.4;
        diffuseColor.a *= 1.0 + mip * 0.2;
      }`,
    normalFragment: 'normal = normalize(vNormal);',
    lightsEnd: /* glsl */ `{
      // light comes through a leaf, yellower than it lands on it
      vec3 V_ = normalize(vWorldPos - cameraPosition), N_ = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
      float back = max(dot(V_, uSunDir), 0.0); back *= back;
      float under = smoothstep(0.1, -0.35, dot(N_, -V_));     // seen from beneath, against the light
      float s_ = sunSeen * terrainShadowAt(vWorldPos) * vInfo.x;
      reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.18, 1.04, 0.62) * uLightColor * s_ * (0.06 + 0.2 * under + 0.24 * back);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * uAmbient * vec3(0.075, 0.065, 0.035) * (0.4 + 0.6 * under);
    }`,
  });
  return m;
}

/* ------------------------------------------------------------------------ */

const AZ = 8, ELS = [0, 30, 62];

/** Renders a tree from AZ x ELS directions into an albedo and a normal atlas. */
export function bakeViews(renderer, geometry, foliage, { cw = 160, ch = 384, barkMap = null } = {}) {
  cw *= drawScale(); ch *= drawScale();
  geometry.computeBoundingBox();
  const pos = geometry.attributes.position;
  let R = 0;
  for (let i = 0; i < pos.count; i++) R = Math.max(R, Math.hypot(pos.getX(i), pos.getZ(i)));
  R *= 1.02;
  const H = Math.max(1, geometry.boundingBox.max.y), W = AZ * cw, HH = ELS.length * ch;
  const mk = () => {
    const rt = new THREE.WebGLRenderTarget(W, HH, { samples: 4 });
    rt.texture.colorSpace = THREE.NoColorSpace;
    return rt;
  };
  const color = mk(), normal = mk(), done = [];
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
    done.push(kept(renderer, rt, { use: kind === 'color' ? 'cutout' : 'color', srgb: false, sharp: 4 }));
  }
  renderer.setRenderTarget(prev);
  renderer.setClearColor(pc, pa);
  return { color: done[0], normal: done[1], R, H, size: [W, HH] };
}

/** Winter: snow lodged on the upper sides of the boughs (runs once `normal` is known). */
export const SNOW_LOAD = /* glsl */ `
  if (uSeason > 1.5) {
    float up_ = dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec3 sp_ = vWorldPos * vec3(1.5, 2.4, 1.5);
    float s_ = smoothstep(0.2, 0.75, up_ + (vnoise(sp_.xz + sp_.y) - 0.5) * 1.1) * smoothstep(620.0, 1300.0, vWorldPos.y);   // in the low valleys it soon slides off
    // it lies along the sprays, not across the gaps between them, and up close it is lumpy and broken
    float lm_ = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)), nr_ = 1.0 - smoothstep(6.0, 30.0, length(vWorldPos - cameraPosition));
    s_ *= mix(0.55 + 0.45 * smoothstep(0.004, 0.03, lm_), smoothstep(0.008, 0.05, lm_) * smoothstep(0.2, 0.55, vnoise(vWorldPos.xz * 23.0 + vWorldPos.y * 17.0) * 0.6 + s_ * 0.4), nr_);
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
    this.views = views;
    const own = { uTreeRH: { value: new THREE.Vector2(views.R, views.H) }, tTree: { value: views.color }, tTreeN: { value: views.normal }, uTreeTex: { value: new THREE.Vector2(...views.size) } };
    const SAMPLE = /* glsl */ `
      vec4 tA = texture2D(tTree, vUa), tB = texture2D(tTree, vUb);
      vec4 tC = mix(tA, tB, vMixV);
      vec2 dx_ = dFdx(vUa * uTreeTex), dy_ = dFdy(vUa * uTreeTex);
      float lod_ = max(0.0, 0.5 * log2(max(dot(dx_, dx_), dot(dy_, dy_))));
      // hold the crown's coverage as the mips average it away
      float alpha_ = tC.a * (1.0 + lod_ * 0.42);`;
    const mat = lambert(atmo, { alphaTest: 0.5, side: THREE.DoubleSide }, {
      key: 'far-tree', rough: 0.7, sheen: 0.5, leaf: true, uniforms: own,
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
          vec3 ln = nC.rgb / max(tC.a, 0.05) * 2.0 - 1.0;
          vec3 wn = vec3(ln.x * vYaw.x + ln.z * vYaw.y, ln.y, -ln.x * vYaw.y + ln.z * vYaw.x);
          normal = normalize((viewMatrix * vec4(normalize(wn), 0.0)).xyz);
        }
        ${SNOW_LOAD}`,
      lightsEnd: `{
          float back = pow(max(dot(normalize(vWorldPos - cameraPosition), uSunDir), 0.0), 3.0);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uLightColor * terrainShadowAt(vWorldPos) * mix(0.3, 1.0, min(sunSeen, 1.0)) * (0.16 * back + 0.02);
        }`,
    });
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
