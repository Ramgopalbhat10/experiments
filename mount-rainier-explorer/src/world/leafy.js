import * as THREE from 'three';
import { lambert } from './materials.js';
import { mulberry32 } from '../core/noise.js';

/*
 * Shrubs you can stand next to: twigs with real leaves on them. The meadow's
 * scanned cards hold the shape of a thicket from a few steps away, but up close
 * a card is a card; within LEAFY_REACH each bush also grows a crown of modelled
 * leaves (folded along the midrib, each at its own angle and turning at its own
 * time) while its cards draw in to become the dim, twiggy inside.
 */

export const LEAFY_REACH = 13;

/**
 * Unit footprint (about 1 m across) and height, like the cards.
 * aLeaf = (light reaching it, own random, along the leaf 0..1, twig?).
 */
export function leafyGeometry({ twigs = 48, leaves = 13, len = 0.05, wide = 0.5, rise = 0.55, spread = 0.52, narrow = false, seed = 1 }) {
  const P = [], N = [], A = [], I = [], r = mulberry32(seed);
  const v = (p, n, a) => { P.push(...p); N.push(...n); A.push(...a); return P.length / 3 - 1; };
  const unit = (x) => { const l = Math.hypot(...x) || 1; return [x[0] / l, x[1] / l, x[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  for (let t = 0; t < twigs; t++) {
    // twigs fan out from the crown and end on a lumpy dome
    const a = t * 2.39996 + r() * 0.7, q = Math.sqrt((t + 0.5) / twigs), R = spread * q * (0.86 + 0.28 * r());
    const top = rise * (1.02 - 0.62 * q * q) * (0.78 + 0.4 * r());
    const root = [Math.cos(a) * R * 0.45, 0.02, Math.sin(a) * R * 0.45], tip = [Math.cos(a) * R, top, Math.sin(a) * R];
    const at = (s) => { const b = s * s; return [root[0] + (tip[0] - root[0]) * (0.35 * s + 0.65 * b), root[1] + (tip[1] - root[1]) * (s * 1.35 - 0.35 * b), root[2] + (tip[2] - root[2]) * (0.35 * s + 0.65 * b)]; };
    // the stem: a thin three-sided sliver
    const w = 0.0035, b0 = at(0.15), b1 = at(0.97), k = [v([b0[0] - w, b0[1], b0[2]], [0, 0.6, 0.8], [0.3, r(), 0, 1]), v([b0[0] + w, b0[1], b0[2] + w], [0.7, 0.6, 0], [0.3, r(), 0, 1]), v(b1, [0, 1, 0], [0.8, r(), 1, 1])];
    I.push(...k);
    const n = Math.round(leaves * (0.8 + 0.4 * r()));
    for (let i = 0; i < n; i++) {
      const s = 0.42 + 0.58 * ((i + r() * 0.6) / n), o = at(s), side = i % 2 ? 1 : -1, last = i === n - 1;
      const out = Math.atan2(tip[2] - root[2], tip[0] - root[0]) + (last ? 0 : side * (0.7 + 0.7 * r())), lift = narrow ? 0.9 + r() * 0.5 : -0.15 + r() * 0.85;
      const d = unit([Math.cos(out), lift, Math.sin(out)]), L = len * (0.65 + 0.7 * r()) * (last ? 0.8 : 1), W = L * wide;
      const up = unit([(r() - 0.5) * 0.9 + d[0] * -0.3, 1, (r() - 0.5) * 0.9 + d[2] * -0.3]), sd = unit(cross(d, up)), nn = unit(cross(sd, d));
      // shading normal: mostly the crown's, a good part the leaf's own, so leaves glint separately
      const dome = unit([o[0] * 1.3, o[1] * 0.8 + 0.35, o[2] * 1.3]), nl = nn[1] < 0 ? nn.map((x) => -x) : nn, sn = unit([0, 1, 2].map((c) => dome[c] * 0.5 + nl[c] * 0.6));
      const depth = Math.min(1, Math.max(0, (o[1] / (rise * (1.02 - 0.62 * Math.min(1, (o[0] * o[0] + o[2] * o[2]) / (spread * spread)))) - 0.2) / 0.72)), lit = 0.16 + 0.84 * depth * depth, own = r();
      const p = (f, g, h) => [0, 1, 2].map((c) => o[c] + d[c] * L * f + sd[c] * W * g + nn[c] * L * h);
      const base = v(p(0.06, 0, 0), sn, [lit * 0.8, own, 0, 0]), tipV = v(p(1.05, 0, -0.1), sn, [lit * 1.08, own, 1, 0]);
      if (narrow) { const m = v(p(0.5, 0.5, 0), sn, [lit, own, 0.5, 0]), m2 = v(p(0.5, -0.5, 0), sn, [lit, own, 0.5, 0]); I.push(base, m, tipV, base, tipV, m2); continue; }
      const l1 = v(p(0.32, 0.46, 0.07), sn, [lit, own, 0.35, 0]), l2 = v(p(0.7, 0.36, 0.03), sn, [lit * 1.05, own, 0.7, 0]);
      const r1 = v(p(0.32, -0.46, 0.07), sn, [lit * 0.92, own, 0.35, 0]), r2 = v(p(0.7, -0.36, 0.03), sn, [lit * 0.97, own, 0.7, 0]);
      I.push(base, l1, l2, base, l2, tipV, base, tipV, r2, base, r2, r1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(A, 4));
  g.setIndex(I);
  return g;
}

export function leafyMaterial(atmo, key, sway) {
  return lambert(atmo, { side: THREE.DoubleSide }, {
    key: `leafy-${key}`,
    vertexPars: 'attribute vec4 aLeaf;\nvarying vec4 vLeaf;\nvarying vec3 vTint;',
    colorVertex: 'vColor.rgb = vec3(1.0);',
    vertexBegin: /* glsl */ `
      vLeaf = aLeaf;
      vTint = instanceColor;
      {
        vec2 ip = instanceMatrix[3].xz;
        float gust = sin(uTime * 0.9 - dot(ip, vec2(0.11, 0.07)) + 2.0 * vnoise(ip * 0.05 + uTime * 0.12));
        float flut = sin(uTime * (3.0 + 2.5 * aLeaf.y) + aLeaf.y * 40.0 + ip.x * 2.3);
        float k = position.y * position.y * ${sway.toFixed(3)};
        transformed.x += (gust * 0.75 + 0.4) * k;
        transformed.z += gust * 0.4 * k;
        transformed.y += flut * 0.0035 * aLeaf.z * (0.6 + 0.4 * gust);
        transformed += plantPush(transformed, 0.5);
        // leaves shrink back into the cards behind them with distance
        transformed *= smoothstep(${LEAFY_REACH.toFixed(1)}, ${(LEAFY_REACH - 4).toFixed(1)}, distance(cameraPosition, instanceMatrix[3].xyz)) * 0.5 + 0.5;
        if (distance(cameraPosition, instanceMatrix[3].xyz) > ${LEAFY_REACH.toFixed(1)}) transformed = vec3(0.0);
      }`,
    fragmentPars: 'varying vec4 vLeaf;\nvarying vec3 vTint;\nuniform float uSeason;\nuniform vec3 uLightColor;',
    colorFragment: /* glsl */ `
      {
        float own = vLeaf.y, h2 = fract(own * 7.13), h3 = fract(own * 23.7);
        vec3 t = vTint * (0.72 + 0.62 * h2);
        // each leaf turns in its own time: some still green, some scarlet, a few gone gold at the tip
        ${key === 'shrub' ? `if (uSeason > 0.5 && vTint.r > vTint.g * 1.25) {
          float l = dot(vTint, vec3(0.4, 0.5, 0.1));
          t = mix(t, l * vec3(2.75, 0.42, 0.3), 0.55 * smoothstep(0.35, 0.8, h3));
          t = mix(t, l * vec3(1.9, 1.05, 0.2), 0.6 * step(0.86, own) + 0.35 * step(0.7, h2) * vLeaf.z);
          t = mix(t, l * vec3(0.75, 1.15, 0.28), 0.7 * step(own, 0.12));
        } else t *= mix(vec3(1.0), vec3(1.25, 1.12, 0.7), h3 * h3);` : 't *= mix(vec3(0.9, 1.0, 0.95), vec3(1.2, 1.1, 0.8), h3);'}
        t = mix(t, vec3(0.085, 0.06, 0.045), vLeaf.w);
        diffuseColor.rgb = t * vLeaf.x * (vTint.r > vTint.g * 1.25 ? 1.32 : 1.02);
      }`,
    normalFragment: 'normal = normalize(vNormal);',
    lightsEnd: /* glsl */ `{
      vec3 V_ = normalize(cameraPosition - vWorldPos), N_ = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
      // how much sun actually lands here, read back from the shadowed direct light
      float got_ = dot(reflectedLight.directDiffuse, vec3(1.0)), full_ = dot(diffuseColor.rgb * uLightColor, vec3(1.0));
      float sun_ = clamp(got_ / max(full_ * 0.12, 1e-5), 0.0, 1.0) * vLeaf.x * (1.0 - vLeaf.w);
      // light through the blade, and the waxy glint off it
      float back_ = pow(max(dot(-V_, uSunDir), 0.0), 2.0);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * uLightColor * sun_ * (0.05 + 0.34 * back_);
      float sp_ = pow(max(dot(N_, normalize(V_ + uSunDir)), 0.0), 26.0) * step(0.35, fract(vLeaf.y * 13.7));
      reflectedLight.indirectDiffuse += uLightColor * sun_ * sp_ * 0.035;
    }`,
  });
}
