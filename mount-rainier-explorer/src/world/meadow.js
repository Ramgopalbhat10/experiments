import * as THREE from 'three';
import { lite, sprite, plain } from '../lite/stand.js';
import { lambert } from './materials.js';
import { hash2, mulberry32, smoothstep, fbm } from '../core/noise.js';
import { mosaicAt } from './mosaic.js';
import { FLAG_LAKE } from './heightfield.js';
import { leafyGeometry, leafyMaterial, LEAFY_REACH } from './leafy.js';
import { TileSet, reachGLSL } from './tiles.js';
import { woodsAt } from './oldgrowth.js';

/*
 * The subalpine meadow: huckleberry and mountain ash thickets, heather mats and
 * cured sedge between them, as at Paradise in September. Close in, every plant
 * is a handful of crossed cards rendered from scanned shrubs and grasses
 * (tools/assets/bake); further out the same plants are simpler and larger, and
 * past that the terrain shader paints them. Placement and colour both come from
 * mosaic.js, which the terrain shader shares, so each plant stands on ground of
 * its own colour and the hand-offs do not show.
 */

const NEAR_CELL = 8, MID_CELL = 32, REC = 11;
const SHRUB = 0, HEATH = 1, GRASS = 2;

// mean linear luminance of each card family in the atlas: colours are applied
// as a ratio to it, so the plants average exactly to the mosaic's colour
const MEAN = { shrub_side: 0.08, shrub_top: 0.084, heath_side: 0.024, heath_top: 0.031, grass: 0.058, maple: 0.084 };

/**
 * Crossed cards standing on the ground plus tilted ones laid over the top.
 * Unit footprint (about 1 m across) and unit height; aInfo = (gain, height).
 */
export function plantGeometry(cards, side, top, { sides = 3, tops = 2, topAt = 0.55, topW = 0.36, spread = 0.14, width = 1, splay = 0.06, seed = 5 }) {
  const P = [], NR = [], U = [], I = [], K = [], idx = [];
  const r = mulberry32(seed);
  const quad = (pts, uv, gain) => {
    const b = P.length / 3;
    for (let k = 0; k < 4; k++) {
      const p = pts[k];
      P.push(...p);
      // round the plant off: normals fan outward from below its middle
      const nx = p[0] * 1.1, ny = p[1] * 0.7 + 0.55, nz = p[2] * 1.1, l = Math.hypot(nx, ny, nz);
      NR.push(nx / l, ny / l, nz / l);
      I.push(gain, p[1]);
      K.push(uv[0] + uv[2] / 2, uv[2] / 2);
    }
    U.push(uv[0], uv[1], uv[0] + uv[2], uv[1], uv[0] + uv[2], uv[1] + uv[3], uv[0], uv[1] + uv[3]);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  const gainOf = (c) => 1 / MEAN[Object.keys(MEAN).find((k) => c.card.startsWith(k))];
  const inset = (uv) => [uv[0] + 0.0012, uv[1] + 0.0012, uv[2] - 0.0024, uv[3] - 0.0024];
  const sc = cards.by(side), tc = top ? cards.by(top) : [];
  for (let i = 0; i < sides; i++) {
    const c = sc[i % sc.length], a = ((i + (r() - 0.5) * 0.35) / sides) * Math.PI;
    const ca = Math.cos(a), sa = Math.sin(a), off = sides > 1 ? (r() - 0.5) * 2 * spread : 0;
    const w = 0.5 * width * (0.9 + r() * 0.2), h = 0.9 + r() * 0.2, lean = splay > 0.1 ? splay * (0.5 + r()) * (off > 0 ? 1 : -1) : (r() - 0.5) * splay * 2;
    const at = (u, y) => [ca * u - sa * (off + lean * y), y, sa * u + ca * (off + lean * y)];
    quad([at(-w, 0), at(w, 0), at(w, h), at(-w, h)], inset(c.uv), gainOf(c));
  }
  for (let i = 0; i < tops; i++) {
    const c = tc[i % tc.length], a = r() * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const w = topW * width * (0.85 + r() * 0.3), b = (i / tops) * Math.PI * 2 + r(), out = tops > 1 ? 0.24 : 0;
    // each lies like a shingle on the dome: lower and steeper toward the outside
    const ox = Math.cos(b) * out + (r() - 0.5) * spread * 0.5, oz = Math.sin(b) * out + (r() - 0.5) * spread * 0.5;
    const y0 = topAt * (0.86 + 0.28 * r()), steep = tops > 1 ? 0.55 + r() * 0.35 : 0.1;
    const at = (u, v) => { const X = ca * u - sa * v, Z = sa * u + ca * v; return [X + ox, Math.max(0.02, y0 - (X * Math.cos(b) + Z * Math.sin(b)) * steep), Z + oz]; };
    quad([at(-w, w), at(w, w), at(w, -w), at(-w, -w)], inset(c.uv), gainOf(c));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(NR, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(I, 2));
  if (side === 'grass') g.setAttribute('aCard', new THREE.Float32BufferAttribute(K, 2));   // where in the atlas: middle, half width
  g.setIndex(idx);
  return g;
}

/** Card-plant material: the scan supplies leaf shapes and shading, the instance colour the season. */
export function plantMaterial(atmo, map, key, stem, sway, foot, inner = 0, reach = null) {
  const m = lambert(atmo, { map, alphaTest: 0.38, side: THREE.DoubleSide }, {
    key: `meadow-${key}${map.image.width}${inner ? '-inner' : ''}${reach ? '-reach' : ''}`,
    uniforms: { ...(reach ? { uReach: reach } : {}), ...(key === 'grass' ? {} : { uGrain: atmo.uniforms.uGrain }) }, rough: 0.55, sheen: 0.7, leaf: true,
    vertexPars: `attribute vec2 aInfo;\nvarying vec2 vInfo;\nvarying vec3 vTint;${key === 'grass' ? '\nattribute vec2 aCard;\nvarying vec2 vCard;' : ''}${reach ? '\nuniform vec3 uReach, uFocus;' : ''}`,
    colorVertex: 'vColor.rgb = vec3(1.0);',
    vertexBegin: /* glsl */ `
      vInfo = aInfo;${key === 'grass' ? '\n      vCard = aCard;' : ''}
      vTint = instanceColor;
      {
        // gusts roll across the meadow; each plant also trembles on its own
        vec2 ip = instanceMatrix[3].xz;
        float gust = sin(uTime * 0.9 - dot(ip, vec2(0.11, 0.07)) + 2.0 * vnoise(ip * 0.05 + uTime * 0.12));
        float tremble = sin(uTime * 3.1 + ip.x * 2.3 + ip.y * 1.7);
        float k = position.y * position.y * ${sway.toFixed(3)};
        transformed.x += (gust * 0.75 + tremble * 0.25 + 0.4) * k;
        transformed.z += (gust * 0.4 - tremble * 0.2) * k;
        transformed += plantPush(transformed, 0.5);
        ${inner ? `// near the eye modelled leaves take over (leafy.js) and the cards draw in behind them
        float in_ = 1.0 - smoothstep(${(LEAFY_REACH - 5).toFixed(1)}, ${(LEAFY_REACH - 1).toFixed(1)}, distance(cameraPosition, instanceMatrix[3].xyz));
        transformed *= 1.0 - ${inner.toFixed(2)} * in_;
        vTint *= 1.0 - 0.3 * in_;` : ''}
        #ifdef LEAN
        {
          // seen from above, upright cards go edge-on: let the blades fall away from the eye
          vec3 to = instanceMatrix[3].xyz - cameraPosition;
          float down = smoothstep(0.35, 0.95, -to.y / max(length(to), 0.1));
          transformed += inverse(mat3(instanceMatrix)) * (vec3(to.x, -0.25 * length(to.xz), to.z) / max(length(to.xz), 0.3)) * down * position.y * 0.2;
        }
        #endif
      }${reach ? reachGLSL : ''}`,
    fragmentPars: `${key === 'grass' ? 'varying vec2 vCard;' : ''}varying vec2 vInfo;\nvarying vec3 vTint;\nuniform vec3 uLightColor;\nuniform float uSeason;${key === 'grass' ? '' : '\nuniform sampler2D uGrain;'}`,
    colorFragment: /* glsl */ `
      {
        ${key === 'grass' ? `// a tuft: its blades come up close together and fan out
        float up_ = clamp(vInfo.y, 0.0, 1.0), out_ = (vMapUv.x - vCard.x) / (vCard.y * mix(0.36, 1.0, sqrt(up_ * (2.0 - up_))));
        diffuseColor = texture2D(map, vec2(vCard.x + clamp(out_, -1.0, 1.0) * vCard.y, vMapUv.y));
        diffuseColor.a *= 1.0 - smoothstep(0.9, 1.0, abs(out_));` : ''}
        vec3 tx = diffuseColor.rgb;
        // the scan gives leaf shapes, light and shade; the mosaic gives the colour.
        // Woody stems and dry seed heads (redder than green) keep their own.
        // (at a cut-out's rim the scan has bled into its backdrop: no pale or dark outlines)
        float l = mix(0.8, min(dot(tx, vec3(0.3, 0.59, 0.11)) * vInfo.x, 1.7), smoothstep(0.45, 0.95, diffuseColor.a));
        float leaf = mix(1.0, smoothstep(-0.012, 0.008, tx.g - tx.r), smoothstep(0.45, 0.95, diffuseColor.a));
        vec3 stem = ${stem} * l;
        // leaves in the sun at the top turn first and stay lighter than those underneath
        vec2 dx = dFdx(vMapUv * ${map.image.width.toFixed(1)}), dy = dFdy(vMapUv * ${map.image.width.toFixed(1)});
        float mip = 0.5 * log2(max(${key.startsWith('spray') ? 'abs(dx.x * dy.y - dx.y * dy.x)' : 'max(dot(dx, dx), dot(dy, dy))'}, 1.0));
        // (once leaves are smaller than a pixel the scan's own light and shade is noise: use its mean)
        ${key === 'grass' ? '' : `l = mix(pow(l, 1.45) * 1.04, 0.92, 0.85 * smoothstep(${key.startsWith('spray') ? '2.4, 4.6' : '1.0, 3.2'}, mip));`}
        vec3 tint = vTint * (0.12 + 0.88 * l) * mix(vec3(1.0), vec3(1.06, 1.0, 0.94), vInfo.y);
        ${key.startsWith('spray') ? `// no two leaves turn together: the atlas gives each its own share of green, gold and red
        float turn_ = clamp((tx.r / max(tx.g, 0.004) - 0.6) * 2.6, -0.7, 1.0);
        tint *= vec3(1.0 + 0.5 * turn_, 1.0 - 0.3 * turn_, 1.0 - 0.45 * turn_);` : ''}
        float foot = mix(${foot.toFixed(2)}, 1.12, smoothstep(0.0, 0.75, vInfo.y));
        ${key === 'grass' ? '' : `// sprigs stand proud of the hollows between them; without this a mat reads as one flat leaf
        float sp_ = vnoise(vWorldPos.xz * 13.0 + vWorldPos.y * 5.0) * 0.6 + vnoise(vWorldPos.xz * 31.0 - vWorldPos.y * 9.0) * 0.4;
        ${key === 'heath' ? 'tint = stem = tint * vec3(0.8, 0.84, 0.72);' : ''}
        tint *= mix(1.0, ${key === 'heath' ? '0.35 + 1.25' : '0.6 + 0.55'} * smoothstep(0.2, 0.8, sp_), 1.0 - smoothstep(12.0, 40.0, length(vWorldPos - cameraPosition)));
        ${key === 'heath' ? 'stem = tint;' : ''}`}
        ${key === 'grass' ? '' : `// from close by the scan is a blur between the modelled leaves: smaller ones, drawn in Blood (grain.blood), give it back its edges
        float cl_ = 1.0 - smoothstep(4.0, 11.0, length(vWorldPos - cameraPosition));
        if (cl_ > 0.0) {
          vec2 gr_ = texture2D(uGrain, vMapUv * ${key === 'heath' ? '9.0' : '4.0'}).rg;
          tint *= mix(1.0, 0.1 + 3.0 * gr_.g * gr_.g, cl_); stem *= mix(1.0, 0.5 + gr_.g, cl_);
          diffuseColor.a = mix(diffuseColor.a, clamp((diffuseColor.a * 1.2 + gr_.r - 1.0) * 3.0 + 0.5, 0.0, 1.0) * min(1.0, diffuseColor.a * 6.0), cl_);
        }`}
        diffuseColor.rgb = mix(stem, tint, leaf) * foot;
        // hold the cut-out's coverage as it shrinks into the mip chain
        diffuseColor.a *= 1.0 + mip * ${key === 'grass' ? '0.3' : '0.16'};
        ${key === 'grass' ? `// blades leave the ground here and there, not along a ruled line
        diffuseColor.a *= smoothstep(0.0, 0.05, vInfo.y - 0.2 * vnoise(vec2(vMapUv.x * ${(map.image.width / 7).toFixed(1)}, 3.0)) * (1.0 - smoothstep(8.0, 16.0, length(vWorldPos - cameraPosition))) + 0.012);` : ''}
        ${key.startsWith('spray') ? `// a flat spray seen along its own plane is a smear, not leaves
        diffuseColor.a *= smoothstep(0.1, 0.32, abs(dot(normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos))), normalize(cameraPosition - vWorldPos))));` : ''}
        ${key === 'grass' ? '' : `// one bush is never one colour: sprays of lighter, redder and greener leaves run through it
        float mo_ = vnoise(vWorldPos.xz * 2.6 + vWorldPos.y * 3.0) * 0.55 + vnoise(vWorldPos.xz * 7.3 - vWorldPos.y * 5.0) * 0.45;
        diffuseColor.rgb *= mix(vec3(0.72, 0.86, 0.8), vec3(1.34, 1.1, 1.02), smoothstep(0.25, 0.75, mo_));
        // farther off the gaps between boughs still show dark, and leaves in the shade of others stay dull
        float fr_ = length(vWorldPos - cameraPosition), in_ = smoothstep(10.0, 30.0, fr_) * (1.0 - smoothstep(80.0, 160.0, fr_));
        if (in_ > 0.0) {
          vec3 q_ = mat3(0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6) * vWorldPos;
          float gp_ = vnoise3(q_ * 3.1) * 0.55 + vnoise3(q_.zxy * 7.7 + 5.0) * 0.45;
          diffuseColor.rgb *= mix(1.0, 0.5 + 0.95 * smoothstep(0.28, 0.68, gp_), in_);
        }
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.35, 0.5, 0.15))), diffuseColor.rgb, 0.84);`}
        ${key.startsWith('spray') ? 'if (uSeason > 1.5) discard;' : ''}
      }`,
    normalFragment: 'normal = normalize(vNormal);',
    lightsEnd: /* glsl */ `{
      float back = pow(max(dot(normalize(vWorldPos - cameraPosition), uSunDir), 0.0), 2.0);
      float got_ = dot(reflectedLight.directDiffuse, vec3(1.0)), full_ = dot(diffuseColor.rgb * uLightColor, vec3(1.0)), sun_ = clamp(got_ / max(full_ * 0.1, 1e-5), 0.0, 1.0);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * mix(vec3(1.0), vec3(1.12, 1.0, 0.7), back) * uLightColor * sun_ * (0.34 * back + 0.03) * vInfo.y;
    }`,
  });
  if (key === 'grass') m.defines = { LEAN: '' };
  return m;
}

export const TWIG = 'vec3(0.1, 0.075, 0.06)';

export class MeadowCarpet {
  constructor(hf, paths, atmo, quality, cards = null) {
    this.hf = hf;
    this.paths = paths;
    this.atmo = atmo;
    this.group = new THREE.Group();
    this.group.name = 'meadow';
    const M = cards?.meadow;
    // where each layer stands: from, to, and where it starts to shrink away (as a share of `to`)
    this.reachN = { value: new THREE.Vector3() };
    this.reachM = { value: new THREE.Vector3() };
    this.setQuality(quality);

    if (lite.on) {
      const K = (names, o) => names.map((n) => ({ geo: sprite(n, o), mat: plain }));
      // within arm's reach a bush is leaves, over the picture of itself
      const leaf = (shrub) => {
        const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
        m.userData.lite = { tint: [1.5, 1.5, 1.5], color: (g, v, o) => {
          const a = g.attributes.aLeaf, own = a.getY(v), h2 = (own * 7.13) % 1, h3 = (own * 23.7) % 1, l = Math.min(1, a.getX(v)) * (0.72 + 0.62 * h2) / 1.34, t = h3 * h3;
          const c = a.getW(v) ? [0.6, 0.6, 0.6] : shrub ? (own > 0.86 ? [1, 1, 0.5] : own < 0.12 ? [0.55, 1, 0.6] : [0.8 + 0.2 * t, 0.8 + 0.1 * t, 0.8 - 0.24 * t]) : [0.75 + 0.25 * h3, 0.8 + 0.08 * h3, 0.8 - 0.13 * h3];
          for (let i = 0; i < 3; i++) o[i] = Math.sqrt(l * c[i]);
        } };
        return m;
      };
      const near = [leafyGeometry({ twigs: 13, leaves: 13, len: 0.085, rise: 0.68, spread: 0.55, seed: 5 }), leafyGeometry({ twigs: 26, leaves: 8, len: 0.085, wide: 0.26, rise: 0.82, spread: 0.56, narrow: true, seed: 6 })].map((geo, i) => ({ r: 3.4, geo, mat: leaf(!i) }));
      this.near = this._tiles(NEAR_CELL, 2, [[1.22, 0.84], [0.95, 0.46], [0.95, 0.42]], [...K(['near_shrub'], { shadow: 1, near: near[0] }), ...K(['near_heath'], { shadow: 1, near: near[1] }), ...K(['near_grass'], { shadow: 1 })]);
      this.mid = this._tiles(MID_CELL, 2, [[2.3, 0.82], [2.1, 0.5], [2.0, 0.5]], K(['mid_shrub', 'mid_heath', 'mid_grass']));
      this.near.span = this.reachN; this.mid.span = this.reachM;
      this.sets = [this.near, this.mid];
      this._reach();
      return;
    }
    const material = (...a) => plantMaterial(atmo, M.map, ...a);
    const twig = TWIG, straw = 'vec3(0.2, 0.145, 0.078)', N = this.reachN, F = this.reachM;
    const heathCards = { sides: 4, tops: 6, topAt: 0.8, topW: 0.25, spread: 0.3 };
    const G = (side, top, o) => plantGeometry(M, side, top, o);
    // [width, height] of each kind, close by and further out
    this.near = this._tiles(NEAR_CELL, 2, [[1.22, 0.84], [0.95, 0.46], [0.95, 0.42]], [
      { geo: G('shrub_side', 'shrub_top', { sides: 3, tops: 7, topAt: 0.56, topW: 0.25, seed: 3 }), mat: material('shrub', twig, 0.05, 0.75, 0.2, N) },
      { geo: G('heath_side', 'heath_top', { ...heathCards, seed: 8 }), mat: material('heath', 'vTint', 0.015, 0.55, 0.14, N) },
      { geo: G('grass', null, { sides: 5, tops: 0, spread: 0.36, width: 0.72, splay: 0.27, seed: 11 }), mat: material('grass', straw, 0.13, 0.5, 0, N) },
    ]);
    // past 70 m or so a bush is a few dozen pixels: fewer, larger sprays
    this.mid = this._tiles(MID_CELL, 2, [[2.3, 0.82], [2.1, 0.5], [2.0, 0.5]], [
      { geo: G('shrub_side', 'shrub_top', { sides: 2, tops: 9, topAt: 0.62, topW: 0.2, seed: 4 }), mat: material('shrub', twig, 0.05, 0.5, 0, F),
        lods: [{ at: 60, geo: G('shrub_side', 'shrub_top', { sides: 2, tops: 4, topAt: 0.62, topW: 0.31, seed: 4 }) }] },
      { geo: G('heath_side', 'heath_top', { sides: 2, tops: 7, topAt: 0.66, topW: 0.22, seed: 9 }), mat: material('heath', 'vTint', 0.015, 0.55, 0, F),
        lods: [{ at: 60, geo: G('heath_side', 'heath_top', { sides: 1, tops: 3, topAt: 0.66, topW: 0.34, seed: 9 }) }] },
      { geo: G('grass', null, { sides: 3, tops: 0, spread: 0.34, width: 0.9, splay: 0.2, seed: 12 }), mat: material('grass', straw, 0.13, 0.5, 0, F),
        lods: [{ at: 60, geo: G('grass', null, { sides: 2, tops: 0, spread: 0.3, width: 1.12, splay: 0.2, seed: 12 }) }] },
    ]);
    // modelled leaves for the bushes within arm's reach, half as many (and larger) a few steps away
    const leafy = (full, o) => leafyGeometry({ ...o, twigs: Math.round(o.twigs * full), len: o.len / Math.sqrt(full) });
    const bush = { twigs: 66, leaves: 17, len: 0.046, rise: 0.66, spread: 0.53, seed: 5 }, mat_ = { twigs: 120, leaves: 11, len: 0.045, wide: 0.26, rise: 0.8, spread: 0.55, narrow: true, seed: 6 };
    const full = this.detail;
    this.leafy = this._tiles(NEAR_CELL, 1, [[1.22, 0.84], [0.95, 0.46]], [
      { geo: leafy(full, bush), mat: leafyMaterial(atmo, 'shrub', 0.05), lods: [{ at: 3.5, geo: leafy(full * 0.45, bush) }, { at: 8, geo: leafy(full * 0.22, bush) }] },
      { geo: leafy(full, mat_), mat: leafyMaterial(atmo, 'heath', 0.015), lods: [{ at: 3.5, geo: leafy(full * 0.45, mat_) }, { at: 8, geo: leafy(full * 0.22, mat_) }] },
    ]);
    this.sets = [this.near, this.leafy, this.mid];
    this._reach();
  }

  setQuality(q) {
    const P = {
      lite: { nearR: 20, midR: 80, step: 0.72, midStep: 2.1 },
      low: { nearR: 20, midR: 90, step: 0.68, midStep: 2.0 },
      medium: { nearR: 28, midR: 140, step: 0.58, midStep: 1.8 },
      high: { nearR: 36, midR: 200, step: 0.5, midStep: 1.65 },
    };
    this.detail = { low: 0.45, medium: 0.75, high: 1 }[q] || 0.75;
    this.q = P[q] || P.medium;
    this.reachN.value.set(0, this.q.nearR, 0.82);
    this.reachM.value.set(this.q.nearR * 0.72, this.q.midR, 0.82);
    if (this.sets) { this._reach(); this.setSeason(); }
  }

  /** Draw the outer plants in to a share of their usual distance. */
  setReach(k) { this.k = k; this._reach(); }

  _reach() {
    const mid = this.q.midR * (this.k || 1);
    this.reachM.value.y = mid;
    this.near.reach = this.q.nearR + 2;
    this.mid.reach = mid + 4;
    if (this.leafy) this.leafy.reach = LEAFY_REACH + 1;
  }

  /** The plants carry the season's colours: lay them out afresh. */
  setSeason() { for (const s of this.sets) s.clear(); }

  /** Tiles of `n` x `n` cells; `dims` scales the unit plants of each kind. */
  _tiles(cell, n, dims, kinds) {
    const self = this;
    return new TileSet(this.group, {
      size: cell * n, reach: 1, kinds, height: 1.6,
      * build(tx, tz) {
        const recs = [], count = dims.map(() => 0), step = cell === NEAR_CELL ? self.q.step : self.q.midStep;
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const d = yield* self._cell(cell, step, tx * n + i, tz * n + j);
          for (let o = 0; o < d.length; o += REC) if (d[o] < dims.length) count[d[o]]++;
          recs.push(d);
          yield;
        }
        const out = dims.map((_, k) => (count[k] ? { m: new Float32Array(count[k] * 16), c: new Float32Array(count[k] * 3), n: 0 } : null));
        for (const d of recs) for (let o = 0; o < d.length; o += REC) {
          const p = out[d[o]];
          if (!p) continue;
          const [sw, sh] = dims[d[o]], a = p.m, off = p.n * 16, s = d[o + 4], rot = d[o + 5], c = Math.cos(rot), sn = Math.sin(rot);
          const w = s * sw, gx = d[o + 9], gz = d[o + 10];
          // sheared so the foot of each plant follows the slope while its stems stay upright
          a[off] = c * w; a[off + 1] = (c * gx - sn * gz) * w; a[off + 2] = -sn * w;
          a[off + 5] = s * sh;
          a[off + 8] = sn * w; a[off + 9] = (sn * gx + c * gz) * w; a[off + 10] = c * w;
          a[off + 12] = d[o + 1]; a[off + 13] = d[o + 2]; a[off + 14] = d[o + 3]; a[off + 15] = 1;
          p.c.set(d.subarray(o + 6, o + 9), p.n * 3);
          p.n++;
        }
        return out;
      },
    });
  }

  /** How much of the ground plants cover here (0..1); fills n with the slope normal. */
  _cover(x, z, n, y) {
    const hf = this.hf;
    // lakes have exact outlines, so sedge can crowd right up to the waterline; rivers are a coarse mask
    if (this.lakes ? this.lakes.levelAt(x, z) !== null : hf.flagsAt(x, z) & FLAG_LAKE) return 0;
    if (hf.waterAt(x, z) > 0.2 && !this.lakes?.nearestLake(x, z, 40)) return 0;
    hf.normalAt(x, z, n);
    if (n.y < 0.58) return 0;
    const alpine = smoothstep(1900, 2250, y);
    const park = smoothstep(1420, 1580, y) * (1 - alpine);
    const f0 = smoothstep(0.12, 0.5, hf.forestAt(x, z)), f = f0 * (1 - park * 0.85);
    const m = Math.max(smoothstep(0.08, 0.55, hf.meadowAt(x, z)) * (1 - alpine * 0.75), f0 * park * 0.95);
    const s = hf.snowAt(x, z) * smoothstep(1950, 2150, y);
    // sedge crowds the edge of a lake whatever the coarse land cover makes of the shore
    const lk = this.lakes?.nearestLake(x, z, 40), up = lk ? y - lk.level : 9;
    if (up < 2.6) return Math.max(m * (1 - f * 0.85), 0.92 * smoothstep(0.08, 0.3, up) * smoothstep(2.6, 1.4, up) * (0.35 + 0.65 * smoothstep(0.3, 0.55, fbm(x * 0.12, z * 0.12, 2)))) * smoothstep(0.58, 0.7, n.y);
    return m * (1 - f * 0.85) * (1 - smoothstep(0.3, 0.55, s)) * smoothstep(0.58, 0.7, n.y);
  }

  /** One cell's plants, REC numbers each: type, position, size, turn, colour, slope. */
  * _cell(size, step, cx, cz) {
    const rnd = mulberry32(hash2(cx * 11 + size, cz * 5 + 3));
    const out = [], n = new THREE.Vector3(), mo = {};
    const summer = this.atmo.season === 'summer', hf = this.hf;
    const D = Math.round(size / step), g = size / D, near = size === NEAR_CELL;
    for (let i = 0; i < D; i++) {
      if (i % 4 === 3) yield;
      for (let j = 0; j < D; j++) {
        const x = cx * size + (i + rnd()) * g, z = cz * size + (j + rnd()) * g;
        const r1 = rnd(), r2 = rnd(), r3 = rnd();
        if (!hf.inside(x, z, 60)) continue;
        const y = hf.heightAt(x, z);
        const lake = this.lakes?.nearestLake(x, z, 40), wet = lake ? 1 - smoothstep(0.25, 1.3, y - lake.level) : 0;
        let p = this._cover(x, z, n, y);
        if (this.woods && rnd() < woodsAt(hf, x, z, y) * (1 - wet) * 1.25) continue;   // the ferns have that floor (oldgrowth.js)
        // under the conifers: salal, huckleberry and vine maple, thick in the light gaps, thin in deep shade
        let under = 0;
        if (p < 0.25 && y < 1560) {
          const wet = hf.waterAt(x, z);
          const f = Math.max(smoothstep(0.2, 0.6, hf.forestAt(x, z)), smoothstep(0.03, 0.12, wet) * (1 - smoothstep(0.28, 0.42, wet))) * (1 - smoothstep(1420, 1560, y));
          if (f > 0 && !(wet > 0.45) && !(this.lakes && this.lakes.levelAt(x, z) !== null)) {
            hf.normalAt(x, z, n);
            under = f * (0.22 + 0.78 * smoothstep(0.26, 0.58, fbm(x * 0.055, z * 0.055, 3))) * smoothstep(0.55, 0.72, n.y);
          }
        }
        if (under > p) {
          const tall = fbm(x * 0.02 + 9.1, z * 0.02, 2), type = r2 < 0.62 ? SHRUB : HEATH;
          if (r1 > under * (type === SHRUB ? 0.55 : 0.8)) continue;
          if (Math.min(this.paths.trailDist(x, z, 3), this.paths.clearance(x, z)) < 0.45 + r3 * 0.3) continue;
          const v = 0.75 + r3 * 0.5, turn = !summer && rnd() > 0.93;
          const c = turn ? [0.13, 0.095, 0.022] : type === SHRUB ? [0.045, 0.074, 0.02] : [0.042, 0.058, 0.019];
          out.push(type, x, y - 0.04, z, (0.55 + 0.7 * rnd()) * (0.7 + tall * 0.8), r3 * 40, c[0] * v, c[1] * v, c[2] * v, -n.x / n.y, -n.z / n.y);
          continue;
        }
        if (r1 > p * 1.15) continue;
        mosaicAt(x, z, y, summer, mo);
        // shrubs hold to the snow-free band; below and above it their place is grass
        const band = smoothstep(1150, 1350, y) * (1 - smoothstep(1980, 2100, y));
        const dry = band * (lake ? smoothstep(0.8, 3.2, y - lake.level) : 1);
        const type = r2 < mo.huck * dry ? SHRUB : r2 < (mo.huck + mo.heath) * dry ? HEATH : GRASS;
        const trail = this.paths.trailDist(x, z, 3), room = type === SHRUB ? 0.6 : type === HEATH ? 0.4 : 0.06;
        if (Math.min(trail, this.paths.clearance(x, z)) < room + r3 * r3 * 0.4) continue;
        // bushes are a metre across: they need fewer spots than the grass does
        const share = type === SHRUB ? 0.5 : type === HEATH ? 0.6 : 1;
        if (near && r1 > p * 1.15 * share) continue;
        const col = type === SHRUB ? mo.bush : type === HEATH ? mo.heathCol : mo.grass;
        const v = 0.86 + r3 * 0.28;
        let s = 0.72 + 0.56 * rnd();
        if (type === SHRUB) s *= 0.75 + 0.4 * fbm(x * 0.09, z * 0.09, 2) * 1.2;       // thickets rise and fall
        else if (type === GRASS) s *= 0.7 + 0.6 * smoothstep(0.0, 1.3, trail);        // trodden short beside the trail
        if (type === SHRUB && !summer) {
          // no two bushes turn together: a few still green, some gone to flame or gold
          const h = hash2(Math.round(x * 7), Math.round(z * 7)) / 4294967296, to = h < 0.1 ? [0.075, 0.085, 0.022] : h > 0.82 ? [0.18, 0.07, 0.018] : [0.12, 0.022, 0.016], k = h < 0.1 ? 0.6 : h > 0.82 ? 0.5 : 0.5;
          for (let i = 0; i < 3; i++) col[i] += (to[i] - col[i]) * k;
        }
        if (wet > 0) {
          // sedges and rushes stand taller and stay greener with their feet in the water
          s *= 1 + wet * 0.12;
          for (let i = 0; i < 3; i++) col[i] += ([0.13, 0.14, 0.038][i] - col[i]) * wet * 0.7;
        }
        out.push(type, x, y - 0.03, z, s, r3 * 40, col[0] * v, col[1] * v, col[2] * v, -n.x / n.y, -n.z / n.y);
      }
    }
    return Float32Array.from(out);
  }

  update(focus) {
    const winter = this.atmo.season === 'winter';
    this.group.visible = !winter;
    if (!winter) for (const s of this.sets) s.update(focus);
  }
}
