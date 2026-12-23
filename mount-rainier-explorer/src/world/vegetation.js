import * as THREE from 'three';
import { lite, sprite, size, names, plain, LiteTrees } from '../lite/stand.js';
import { lambert } from './materials.js';
import { ROCK_GLSL } from '../shaders/common.glsl.js';
import { hash2, mulberry32, fbm, smoothstep, clamp } from '../core/noise.js';
import { FLAG_LAKE, FLAG_ROAD } from './heightfield.js';
import {
  branchTexture, leafTexture, grassTexture, flowerTexture,
  coniferGeometry, broadleafGeometry, tuftGeometry, boulderGeometry, snagGeometry, logGeometry, makeImpostor,
  sprayConiferGeometry,
} from './foliage.js';
import { work } from '../core/work.js';
import { plantGeometry, plantMaterial, TWIG } from './meadow.js';
import { barkMaterial, trunkGeometry, withTrunk, woodsAt } from './oldgrowth.js';
import { leafyTree, leafMaterial, boughConifer, bakeViews, FarTrees, SNOW_LOAD } from './conifers.js';

const CELL = 100;
const GCELL = 12;

// --- Seasonal palettes -------------------------------------------------------
const C = (h) => new THREE.Color(h);
const PAL = {
  douglas: [C('#345f3e'), C('#3b6840'), C('#2f573a')],
  hemlock: [C('#4d8050'), C('#56884e'), C('#4a7a4e')],
  subalpine: [C('#2f5a3e'), C('#386443'), C('#2a5239'), C('#41693f')],
  decid: {
    summer: [C('#5f8040'), C('#6c8a48')],
    autumn: [C('#7d8038'), C('#8f8238'), C('#9a7a36'), C('#6f7c3c'), C('#66763c'), C('#94603a')],
    winter: [C('#7a7066')],
  },
  shrubMeadow: {
    summer: [C('#4a6a34'), C('#55723a'), C('#5f7a40')],
    autumn: [C('#7d2f20'), C('#8f3b1f'), C('#a35424'), C('#6b2b22'), C('#a8692c')],
    winter: [C('#6a5a50')],
  },
  shrubForest: {
    summer: [C('#46663a'), C('#506e3c')],
    autumn: [C('#97431f'), C('#a86a28'), C('#9c8434'), C('#6f7a34'), C('#5a7033')],
    winter: [C('#54463e')],
  },
  grass: {
    summer: [C('#6f9e3a'), C('#82a844'), C('#5f8f34'), C('#90b04a')],
    // cured sedge and bunchgrass: straw and tan, a little green left low down
    autumn: [C('#b4a06c'), C('#a8925e'), C('#9c8656'), C('#8f7c50'), C('#a58a58'), C('#8c9258')],
    winter: [C('#c2bcae')],
  },
  flowers: {
    summer: [],   // modelled flowers grow in flowers.js
    autumn: [],
    winter: [],
  },
  rock: [C('#8a7d72'), C('#978676'), C('#7a736d'), C('#a08a74')],
  // tints for the photo-needle conifers: the needles carry their own colour
  photo: {
    douglas: [C('#d8e2d0'), C('#c9d6c2'), C('#e2e6d2')],
    hemlock: [C('#e4ecd4'), C('#d6e2c8'), C('#eaeed6')],
    subalpine: [C('#c8d8cc'), C('#bccfc4'), C('#d2ded0'), C('#c4d4c0')],
  },
};

// a near trunk without a GPU: radius and height as shares of the tree's, and its tone
const TRUNK = { douglas: [0.0115, 0.42, 1, 0.93, 0.86], giant: [0.018, 0.4, 1, 0.92, 0.84], cedar: [0.02, 0.3, 1.1, 0.95, 0.82], hemlock: [0.0125, 0.25, 0.9, 0.86, 0.82] };
const T_FIR = 0, T_SPIRE = 1, T_DECID = 2, T_SNAG = 3, T_SHRUB = 4, T_ROCK = 5, T_LOG = 6, T_SAPLING = 7;
const STRIDE = 8; // type, x, y, z, scale, rot, role, rand
// rock roles: which family of scanned rocks suits the spot
const R_GREY = 0, R_MOSS = 1, R_BIG = 2, R_FACE = 3;
// forest-floor props near the camera (scanned ferns, branches, stumps, pebbles, small plants)
const F_BRANCH = 1, F_STUMP = 2, F_PEBBLE = 3;
const FCELL = 16, FSTRIDE = 6; // type, x, y, z, scale, rot

export class Vegetation {
  constructor(hf, paths, atmo, quality, renderer, props = null) {
    this.hf = hf;
    this.props = props || (lite.on ? {} : null);
    this.renderer = renderer;
    this.fcache = new Map();
    this.lastF = new THREE.Vector3(1e9, 0, 1e9);
    this.paths = paths;
    this.atmo = atmo;
    // medium and high quality add a far sun-shadow cascade that the distant trees cast into
    this.farShadows = quality !== 'low';
    this.vistas = [];   // [x0, z0, x1, z1, dx/len, dz/len, len]
    this.group = new THREE.Group();
    this.group.name = 'vegetation';
    this.cache = new Map();
    this.gcache = new Map();
    this.last = new THREE.Vector3(1e9, 0, 1e9);
    this.lastG = new THREE.Vector3(1e9, 0, 1e9);
    this.colliders = [];
    this.clearings = [];
    this.season = atmo.season;
    this.setQuality(quality);
    if (lite.on) { this._litePools(); return; }

    const tex = { branch: branchTexture(), leaf: leafTexture(), grass: grassTexture(), flower: flowerTexture() };
    const sway = (amp, freq) => `
      #ifdef USE_INSTANCING
        float ph = instanceMatrix[3][0] * 0.05 + instanceMatrix[3][2] * 0.037;
        float sw = (sin(uTime * ${freq.toFixed(2)} + ph) + 0.5 * sin(uTime * ${(freq * 2.1).toFixed(2)} + ph * 1.7)) * ${amp.toFixed(4)} * aFoliage * position.y;
        transformed.x += sw; transformed.z += sw * 0.6;
      #endif`;
    const tinted = `
      #ifdef USE_INSTANCING_COLOR
        vColor.rgb = color.rgb * instanceColor.rgb;
      #endif`;
    // Cards use soft "canopy" normals; don't let double-siding flip them.
    const keepNormal = 'normal = normalize(vNormal);';
    // light glowing through needles when the sun is behind the tree
    // light through the needles toward the eye when the sun is behind the tree, and light
    // scattered around inside the crown (foliage is never as dark as a solid surface's shade)
    const translucency = `
      {
        float back = pow(max(dot(normalize(vWorldPos - cameraPosition), uSunDir), 0.0), 3.0);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * uLightColor * terrainShadowAt(vWorldPos) * mix(0.22, 1.0, min(sunSeen, 1.0)) * (vec3(0.19, 0.18, 0.06) * back + 0.024);
        // and the green light other crowns pass on: shade in a forest is never grey
        reflectedLight.indirectDiffuse += diffuseColor.rgb * uAmbient * vec3(0.03, 0.05, 0.012);
      }`;
    const keepAlpha = `
      {
        vec2 ddx = dFdx(vMapUv * 512.0), ddy = dFdy(vMapUv * 512.0);
        float lod = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
        diffuseColor.a *= 1.0 + lod * 0.35;
      }`;
    const foliageMat = (map, key, amp = 0.012, freq = 1.1) => {
      const m = lambert(atmo, { map, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide }, {
        key, rough: 0.62, sheen: 0.6, leaf: true, vertexPars: 'attribute float aFoliage;', fragmentPars: 'uniform vec3 uAmbient;', colorVertex: tinted, colorFragment: keepAlpha,
        vertexBegin: sway(amp, freq), normalFragment: keepNormal, lightsEnd: translucency,
      });
      return m;
    };
    // bark keeps its own colour: only the brightness of an instance's (leaf) tint carries over
    const bark = lambert(atmo, { vertexColors: true }, {
      key: 'bark', surface: 'bark', vertexPars: 'attribute float aFoliage;',
      colorVertex: `
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb = color.rgb * clamp(dot(instanceColor.rgb, vec3(0.3, 0.59, 0.11)), 0.7, 1.15);
        #endif`,
      // furrows run up the trunk; the plates between them weather grey, with lichen and, low down, moss
      colorFragment: `{
        vec3 wn_ = (vec4(vNormal, 0.0) * viewMatrix).xyz;
        float az_ = atan(wn_.x, wn_.z) * 3.0;
        float fur_ = vnoise(vec2(az_ * 2.6 + vWorldPos.x * 3.0, vWorldPos.y * 0.9)) * 0.6 + vnoise(vec2(az_ * 6.0 - vWorldPos.z * 2.0, vWorldPos.y * 2.7)) * 0.4;
        diffuseColor.rgb *= 0.55 + 0.95 * smoothstep(0.25, 0.75, fur_);
        float li_ = smoothstep(0.58, 0.8, vnoise(vWorldPos.xy * vec2(2.1, 1.3) + vWorldPos.z * 1.7) * 0.6 + vnoise(vWorldPos.zy * 5.0) * 0.4);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.16, 0.125), li_ * 0.55);
      }`,
    });
    const needles = foliageMat(tex.branch, 'needles');
    const leaves = foliageMat(tex.leaf, 'leaves', 0.02, 1.6);
    const rockMat = lambert(atmo, { vertexColors: true, flatShading: true }, {
      key: 'rock', surface: 'rock', vertexPars: 'attribute float aFoliage;', colorVertex: tinted,
      fragmentPars: ROCK_GLSL, colorFragment: 'diffuseColor.rgb = rockSurface(diffuseColor.rgb, vWorldPos, 0.55, 0.0);',
    });
    const grassMat = lambert(atmo, { map: tex.grass, vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide }, {
      key: 'grass', rough: 0.65, sheen: 0.6, leaf: true, vertexPars: 'attribute float aFoliage;', colorVertex: tinted, normalFragment: keepNormal, colorFragment: keepAlpha,
      vertexBegin: `
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3][0] * 0.21 + instanceMatrix[3][2] * 0.17;
          float sw = (sin(uTime * 2.1 + ph) * 0.6 + sin(uTime * 3.7 + ph * 2.0) * 0.25) * 0.14 * position.y * position.y;
          transformed.x += sw; transformed.z += sw * 0.5;
        #endif`,
    });
    const flowerMat = lambert(atmo, { map: tex.flower, vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide }, {
      key: 'flower', rough: 0.7, sheen: 0.6, leaf: true, vertexPars: 'attribute float aFoliage;', colorVertex: tinted, normalFragment: keepNormal,
      vertexBegin: `
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3][0] * 0.21 + instanceMatrix[3][2] * 0.17;
          float sw = sin(uTime * 2.1 + ph) * 0.1 * position.y * position.y;
          transformed.x += sw;
        #endif`,
      colorFragment: `
        {
          vec4 tx = texture2D(map, vMapUv);
          float head = smoothstep(0.7, 0.95, min(tx.r, tx.b));
          diffuseColor.rgb = mix(tx.rgb * 0.8, vColor.rgb, head);
        }`,
    });

    // plain materials used only to bake the distant impostors
    const capBark = new THREE.MeshLambertMaterial({ vertexColors: true });
    const capNeedle = new THREE.MeshLambertMaterial({ map: tex.branch, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide });
    const capLeaf = new THREE.MeshLambertMaterial({ map: tex.leaf, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide });

    const mk = (geo, cap, material, shadow = true) => {
      const m = new THREE.InstancedMesh(geo, material, cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, new THREE.Color(1, 1, 1));
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      m.castShadow = shadow;
      m.receiveShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    const imp = (geo, capMats, width, cap) => {
      const I = makeImpostor(renderer, geo, capMats, { width });
      const mat = lambert(atmo, { map: I.texture, vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide }, {
        key: 'impostor', rough: 0.7, sheen: 0.5, leaf: true, vertexPars: 'attribute float aFoliage;', colorVertex: tinted, normalFragment: keepNormal, colorFragment: keepAlpha,
      });
      // distant trees cast into the far shadow cascade (medium and high quality)
      return mk(I.geometry, cap, mat, this.farShadows);
    };

    const q = this.q;
    const firA = coniferGeometry({ whorls: 20, radius: 0.24, cards: 6, droop: 0.45, seed: 11 });
    const firB = coniferGeometry({ whorls: 22, radius: 0.21, cards: 7, droop: 0.6, seed: 29, crownBase: 0.2 });
    const spire = coniferGeometry({ whorls: 26, radius: 0.15, cards: 6, droop: 0.5, seed: 71, crownBase: 0.02, taper: 0.9 });
    const decid = broadleafGeometry({ clumps: 24, seed: 5 });
    const conMats = [bark, needles], leafMats = [bark, leaves];
    // mid-distance LOD: the same silhouettes with a third of the branch cards
    const firMid = coniferGeometry({ whorls: 9, radius: 0.25, cards: 4, droop: 0.45, seed: 11 });
    const spireMid = coniferGeometry({ whorls: 11, radius: 0.16, cards: 4, droop: 0.5, seed: 71, crownBase: 0.02, taper: 0.9 });
    this.pools = {
      firNear: mk(firA, q.nearCap, conMats),
      firNear2: mk(firB, q.nearCap, conMats),
      spireNear: mk(spire, q.nearCap * 2, conMats),
      firMid: mk(firMid, q.nearCap * 2, conMats),
      spireMid: mk(spireMid, q.nearCap * 3, conMats),
      decid: mk(decid, q.nearCap / 2, leafMats),
      firFar: imp(firA, [capBark, capNeedle], 0.54, q.farCap),
      spireFar: imp(spire, [capBark, capNeedle], 0.36, q.farCap),
      decidFar: imp(decid, [capBark, capLeaf], 0.7, q.farCap / 4),
      snag: mk(snagGeometry(4), 1500, bark),
      log: mk(logGeometry(), 1500, bark),
      shrub: [
        mk(broadleafGeometry({ clumps: 9, crownY: 0.45, crownR: 0.5, seed: 3, shrub: true }), q.shrubCap / 2, leafMats),
        mk(broadleafGeometry({ clumps: 7, crownY: 0.35, crownR: 0.45, seed: 91, shrub: true }), q.shrubCap / 2, leafMats),
      ],
      rock: [mk(boulderGeometry(7), q.rockCap / 2, rockMat), mk(boulderGeometry(41), q.rockCap / 2, rockMat)],
      scanned: null,
      grass: mk(tuftGeometry(), q.grassCap, grassMat, false),
      flower: mk(tuftGeometry(), q.grassCap / 4, flowerMat, false),
    };
    this._tmpColor = new THREE.Color();
    if (props) this._scannedPools(props, mk);
    if (props?.cards) this._photoTrees(props.cards, { mk, imp, bark, sway, tinted, keepNormal, translucency, capBark, atmo });
  }

  /**
   * Conifers from photo-baked needle sprays replace the painted ones: Douglas
   * fir (tall, open crowns, dead lower limbs), western/mountain hemlock
   * (drooping, feathery) and subalpine fir spires, near and mid-distance
   * versions, plus impostors rendered from them for the far forest.
   */
  _photoTrees(cards, { mk, imp, bark, sway, tinted, keepNormal, translucency, capBark, atmo }) {
    const fir = cards.bough, q = this.q;
    // the scan's olive needles toward the park's deep blue-green conifers
    const NEEDLE = `
        float l_ = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        diffuseColor.rgb = mix(vec3(l_), diffuseColor.rgb, 0.86) * vec3(1.0, 1.13, 1.04);`;
    const alpha = `
      {
        vec2 ddx = dFdx(vMapUv * ${fir.size.toFixed(1)}), ddy = dFdy(vMapUv * ${fir.size.toFixed(1)});
        float lod = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
        diffuseColor.a *= 1.0 + lod * 0.22;
        // closer than the scan can resolve, a mat of real sprays decides where needles end and gaps begin
        float near_ = 1.0 - smoothstep(0.3, 0.95, sqrt(abs(ddx.x * ddy.y - ddx.y * ddy.x)));
        if (near_ > 0.0) {
          vec4 fr_ = texture2D(uFrond, vMapUv * vec2(7.0, 10.0));
          float cov_ = 0.86 * smoothstep(0.12, 0.8, diffuseColor.a);
          diffuseColor.a = mix(diffuseColor.a, clamp(0.4 + (fr_.a - 1.0 + cov_) * 3.0, 0.0, 1.0), near_);
          diffuseColor.rgb *= mix(1.0, 0.25 + 0.75 * dot(fr_.rgb, vec3(1.92, 3.78, 0.7)), near_);
        }
        // a flat spray seen along its own plane is a line, not a bough; and none hang in the walker's face
        float cd_ = distance(vWorldPos, cameraPosition);
        if (cd_ < 40.0) {
          vec3 gn_ = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
          float on_ = abs(dot(gn_, vWorldPos - cameraPosition)) / cd_;
          diffuseColor.a *= mix(smoothstep(0.02, 0.24, on_), 1.0, smoothstep(22.0, 40.0, cd_)) * smoothstep(0.7, 2.2, cd_);
        }
        ${NEEDLE}
      }`;
    const needles = lambert(atmo, {
      map: fir.map, normalMap: fir.normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
      vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide,
    }, {
      key: 'needles-bough', rough: 0.6, sheen: 0.6, leaf: true, vertexPars: 'attribute float aFoliage;', colorVertex: tinted, colorFragment: alpha,
      vertexBegin: sway(0.008, 1.0), uniforms: { uFrond: { value: cards.frond } }, fragmentPars: 'uniform float uSeason; uniform vec3 uAmbient; uniform sampler2D uFrond;', normalFragment: keepNormal + SNOW_LOAD, lightsEnd: translucency,
    });
    const mats = [bark, needles];
    // the crown outlines: subalpine fir is a narrow candle clothed to the ground, mountain hemlock
    // broader and drooping, Douglas fir an open crown high on a long bare trunk
    const candle = (t) => Math.pow(1 - t, 0.82) * (0.86 + 0.14 * Math.min(1, t * 7));
    const cone = (t) => Math.pow(1 - t, 0.95) * (0.8 + 0.2 * Math.min(1, t * 6));
    const old = (t) => Math.pow(1 - t, 0.68) * (0.5 + 0.5 * Math.min(1, t * 3.2));
    const S = {
      spire: { whorls: 27, perWhorl: 6, crownBase: 0.015, radius: 0.165, profile: candle, droop: 0.42, upturn: 0.4, width: 1.25, seed: 71, leaderH: 0.12, ragged: 0.35, fill: 1 },
      spire2: { whorls: 23, perWhorl: 6, crownBase: 0.03, radius: 0.205, profile: cone, droop: 0.34, upturn: 0.42, width: 1.15, seed: 204, leaderH: 0.13, ragged: 0.5, gaps: 0.14, fill: 1 },
      hemlock: { whorls: 21, perWhorl: 6, crownBase: 0.27, radius: 0.215, profile: cone, droop: 0.62, upturn: 0.12, width: 1.15, seed: 29, leaderH: 0.1, ragged: 0.45, gaps: 0.12, stubs: 4, trunkR: 0.012, split: true, fill: 1 },
      sapling: { whorls: 13, perWhorl: 5, crownBase: 0.06, radius: 0.33, profile: cone, droop: 0.3, upturn: 0.05, width: 1.1, seed: 77, leaderH: 0.16, ragged: 0.5, gaps: 0.12, trunkR: 0.011 },
      douglas: { whorls: 27, perWhorl: 6, crownBase: 0.3, radius: 0.165, profile: old, droop: 0.42, upturn: 0.3, width: 1.2, seed: 11, leaderH: 0.075, ragged: 0.6, gaps: 0.2, stubs: 14, trunkR: 0.0135, split: true, fill: 1 },
      // a thousand years old: a column of bark to well above the canopy's floor, then a broken, flat-topped crown
      giant: { whorls: 21, perWhorl: 6, crownBase: 0.44, radius: 0.13, profile: (t) => Math.pow(1 - t, 0.5) * (0.55 + 0.45 * Math.min(1, t * 2.6)), droop: 0.5, upturn: 0.25, width: 1.25, seed: 313, leaderH: 0.05, ragged: 0.8, gaps: 0.26, stubs: 22, trunkR: 0.0205, split: true, fill: 1 },
      // western redcedar: a tapering fluted column, drooping sprays, usually a dead top
      cedar: { whorls: 24, perWhorl: 6, crownBase: 0.3, radius: 0.15, profile: (t) => Math.pow(Math.max(0, 1 - t), 0.72) * (0.5 + 0.5 * Math.min(1, t * 3)), droop: 0.75, upturn: 0.45, width: 1.2, seed: 87, leaderH: 0.06, ragged: 0.6, gaps: 0.2, stubs: 8, trunkR: 0.026, split: true, fill: 1, barkColor: [0.105, 0.066, 0.045] },
    };
    // the mid level keeps the crown's outline and layering with a third of the triangles
    const mid = (o) => boughConifer(fir, { ...o, whorls: Math.round(o.whorls * 0.62), perWhorl: 5, segs: 2, width: o.width * 1.45, sides: 0.55, stubs: 0, split: false });
    const G = {};
    for (const k of Object.keys(S)) { G[k] = boughConifer(fir, S[k]); G[k + 'Mid'] = mid(S[k]); }
    // real boles for the lowland trees: flared, buttressed, furrowed
    const trunks = {}, F = this.props.forest;
    if (F) {
      const fb = [0.115, 0.088, 0.07], cb = S.cedar.barkColor;
      const T = {
        giant: { r: S.giant.trunkR, tall: 56, lobes: 7, flare: 0.5, butt: 0.55, tile: 1.7, color: fb, seed: 3 },
        douglas: { r: S.douglas.trunkR, tall: 40, lobes: 6, flare: 0.45, butt: 0.45, tile: 1.2, color: fb, seed: 8 },
        hemlock: { r: S.hemlock.trunkR, tall: 30, lobes: 5, flare: 0.5, butt: 0.6, tile: 0.9, color: fb, seed: 21, seg: 20 },
        cedar: { r: S.cedar.trunkR, tall: 52, lobes: 8, flare: 0.75, butt: 0.85, flute: 0.16, tile: 1.1, tall2: 2, color: cb, seed: 14 },
      };
      const fm = barkMaterial(atmo, F.bark.fir, 'fir', [1.0, 0.93, 0.86], fb), hm = barkMaterial(atmo, F.bark.fir, 'hem', [0.8, 0.74, 0.7], fb), cm = barkMaterial(atmo, F.bark.cedar, 'cedar', [1.55, 1.42, 1.35], cb, { keep: 0.42 });
      for (const k of Object.keys(T)) {
        const o = { ...T[k], crownBase: S[k].crownBase };
        // the pole comes first in the wood group (seg * 4 rows * 6 vertices), then the stubs
        G[k] = withTrunk(G[k], trunkGeometry(o), 9 * 4 * 6);
        G[k + 'Mid'] = withTrunk(G[k + 'Mid'], trunkGeometry({ ...o, seg: 12, fine: false }), 1e9);
        trunks[k] = k === 'cedar' ? cm : k === 'hemlock' ? hm : fm;
      }
    }
    const P = this.pools;
    const drop = (key) => { const m = P[key]; if (!m) return; this.group.remove(m); m.dispose(); delete P[key]; };
    const swap = (key, mesh) => { drop(key); P[key] = mesh; };
    for (const k of ['firNear', 'firNear2', 'spireNear', 'firMid', 'spireMid', 'firFar', 'spireFar']) drop(k);
    this.kinds = {};
    for (const k of Object.keys(S)) {
      const views = bakeViews(this.renderer, G[k], fir.map), wood = trunks[k] ? [trunks[k], needles] : mats;
      const fine = k.startsWith('spire') ? q.nearCap : q.nearCap / 2;
      this.kinds[k] = {
        near: mk(G[k], Math.round(fine * 0.4), wood),
        mid: mk(G[k + 'Mid'], Math.round(fine), wood, this.farShadows),
        far: new FarTrees(atmo, views, q.farCap * (k.startsWith('spire') ? 1 : 0.7), { shadow: this.farShadows, tint: NEEDLE }),
      };
      this.group.add(this.kinds[k].far.mesh);
    }
    this.photoTrees = true;

    // bigleaf maple: slender mossy limbs, tiers of twigs, and a scanned leaf at every node
    const spray = leafMaterial(atmo, cards.maple, 'tree', 0.03);
    const decid = leafyTree({ seed: 5, twigs: 7, pairs: 3, leaf: 0.026 });
    const capSpray = new THREE.MeshLambertMaterial({ map: cards.maple, alphaTest: 0.38, side: THREE.DoubleSide, color: new THREE.Color(2.5, 2.5, 2.5) });
    // like the near tree, the far one takes only light and shade from the leaves; the season colours it
    capSpray.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb = vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)));'); };
    const F_ = this.props?.forest, limbs = F_ ? barkMaterial(atmo, F_.bark.fir, 'limb', [0.62, 0.58, 0.52], [0.115, 0.088, 0.07], { keep: 0.6 }) : bark;
    swap('decid', mk(decid, Math.round(q.nearCap / 8), [limbs, spray]));
    // the same stems and twigs with fewer, larger leaves
    swap('decidMid', mk(leafyTree({ seed: 5, twigs: 4, pairs: 1, leaf: 0.056, fine: false }), q.nearCap / 2, [limbs, spray]));
    swap('decidFar', imp(decid, [capBark, capSpray], 0.8, q.farCap / 4));

    // understory and meadow bushes: vine maple, mountain ash, tall huckleberry
    const bush = plantMaterial(atmo, cards.meadow.map, 'bush', TWIG, 0.03, 0.5);
    for (const m of P.shrub) { this.group.remove(m); m.dispose(); }
    const shoots = leafMaterial(atmo, cards.maple, 'bush', 0.03);
    P.shrub = [
      mk(plantGeometry(cards.meadow, 'shrub_side', 'shrub_top', { sides: 6, tops: 12, topAt: 0.7, topW: 0.21, spread: 0.3, seed: 21 }), q.shrubCap / 2, bush, false),
      mk(leafyTree({ seed: 34, stems: 5, reach: 2.1, thick: 0.75, twigs: 2, pairs: 2, leaf: 0.062, fine: false }), q.shrubCap / 2, [limbs, shoots], false),
    ];
    // bunchgrass from the scanned tufts; the season's palette colours the real blades
    if (cards.grass) {
      const gr = cards.grass;
      const grass = lambert(atmo, { map: gr.map, vertexColors: true, alphaTest: 0.36, side: THREE.DoubleSide }, {
        key: 'grass-photo', rough: 0.6, sheen: 0.6, leaf: true, vertexPars: 'attribute float aFoliage;', colorVertex: tinted, normalFragment: keepNormal,
        colorFragment: `
          {
            vec2 ddx = dFdx(vMapUv * ${gr.size.toFixed(1)}), ddy = dFdy(vMapUv * ${gr.size.toFixed(1)});
            float lod = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
            diffuseColor.a *= 1.0 + lod * 0.45;
            vec3 tx = texture2D(map, vMapUv).rgb;
            float l = dot(tx, vec3(0.3, 0.59, 0.11));
            diffuseColor.rgb = vColor.rgb * mix(vec3(l), tx, 0.35) * 2.3;
          }`,
        vertexBegin: `
          #ifdef USE_INSTANCING
            float ph = instanceMatrix[3][0] * 0.21 + instanceMatrix[3][2] * 0.17;
            float sw = (sin(uTime * 2.1 + ph) * 0.6 + sin(uTime * 3.7 + ph * 2.0) * 0.25) * 0.14 * position.y * position.y;
            transformed.x += sw; transformed.z += sw * 0.5;
          #endif`,
      });
      const old = P.grass;
      const tuft = tuftGeometry(gr.rects);
      P.grass = new THREE.InstancedMesh(tuft, grass, old.instanceMatrix.count);
      P.grass.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      P.grass.setColorAt(0, new THREE.Color(1, 1, 1));
      P.grass.instanceColor.setUsage(THREE.DynamicDrawUsage);
      P.grass.count = 0;
      P.grass.frustumCulled = false;
      P.grass.receiveShadow = true;
      this.group.remove(old);
      old.dispose();
      this.group.add(P.grass);
    }
  }

  /**
   * Pools for the photo-scanned props: one instanced mesh per part and level
   * of detail. Rocks come in families (grey talus, mossy forest rocks, big
   * boulders, rock faces); logs, ferns, branches, stumps and pebbles too.
   */
  _scannedPools(props, mk) {
    const q = this.q;
    const B = props.byAsset;
    // caps: instances per level of detail; only the nearest level casts shadows
    const pool = (list, caps) => list.map((p) => {
      const m = props.material(p.asset);
      const lod = caps.map((cap, i) => mk(p.lods[Math.min(i, p.lods.length - 1)], Math.max(8, Math.round(cap)), m, i === 0));
      return { part: p, lod, size: p.size };
    });
    const rc = q.rockCap, gc = q.grassCap;
    const S = (this.pools.scanned = {
      rock: [
        pool(B.rock_moss_set_02, [rc * 0.012, rc * 0.05, rc * 0.12]),
        pool(B.rock_moss_set_01, [rc * 0.012, rc * 0.05, rc * 0.1]),
        pool([...B.boulder_01, ...B.namaqualand_boulder_03, ...B.rock_face_02], [rc * 0.012, rc * 0.05, rc * 0.1]),
        pool([...B.rock_face_01, ...B.rock_face_02], [rc * 0.01, rc * 0.04, rc * 0.06]),
      ],
      log: pool([...B.dead_tree_trunk_02, ...B.dead_tree_trunk], [60, 300]),
      branch: pool(B.dry_branches_medium_01, [100, 260]),
      stump: pool(B.tree_stump_01, [30, 60]),
      pebble: pool(B.rock_moss_set_02, [gc * 0.002, gc * 0.004, gc * 0.012]),
    });
    // the procedural boulders and logs stand down
    for (const m of [...this.pools.rock, this.pools.log]) { m.visible = false; m.count = 0; }
    // too small to matter in the far shadow map (big boulders and logs stay in it)
    for (const v of [S.rock[0], S.rock[1], S.branch, S.stump, S.pebble].flat()) for (const m of v.lod) m.userData.small = true;
  }

  /** Without a GPU: the same pools, each standing for a picture of its plant (see src/lite). */
  _litePools() {
    const q = this.q;
    const mk = (geo, cap, material = plain, shadow = false) => {
      const m = new THREE.InstancedMesh(geo, material, cap);
      m.setColorAt(0, new THREE.Color(1, 1, 1));
      m.count = 0;
      m.castShadow = shadow;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    const one = (name, cap, o) => mk(sprite(name, o), cap);
    const pool = (list, cap, o) => list.map((n) => ({ lod: [one(n, cap, o)], size: size(n) }));
    const rock = [0, 1, 2, 3].map((f) => pool(names(`rock${f}_`), 500, { shadow: 1 }));
    const S = {
      rock: rock.map((l) => l.map((v) => ({ ...v, lod: [v.lod[0], v.lod[0], v.lod[0]] }))), log: [],
      branch: pool(names('branch'), 200), stump: pool(names('stump'), 60, { shadow: 1 }),
      pebble: names('rock0_').map((n) => ({ lod: [one(n, 700)], size: size(n) })),
    };
    // near by, the maples are the trees themselves, every leaf of them
    const limb = new THREE.MeshLambertMaterial(), leaf = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: 0.42 });
    limb.userData.lite = { map: 'bark', own: true, uv: (g, v, o) => { const p = g.attributes.position; o[0] = (p.getX(v) + p.getZ(v)) * 6; o[1] = p.getY(v) * 3; }, color: (g, v, o) => { o[0] = o[1] = o[2] = 1; } };
    leaf.userData.lite = { map: 'leaves', tint: [3, 3, 2.8], color: (g, v, o) => { const a = g.attributes.aInfo, q = a.getY(v) * 7.31 % 1; o[0] = o[1] = o[2] = Math.sqrt(Math.min(1, (0.74 + 0.52 * q) * a.getX(v) * 0.72)); } };
    const near = (r, o) => ({ r, geo: leafyTree(o), mat: [limb, leaf] });
    const bark = lambert(this.atmo, { vertexColors: true }, { key: 'litebark' });
    bark.userData.lite = { map: 'bark' };
    S.log = [0, 1].map(() => ({ lod: [mk(logGeometry(), 60, bark)], size: [7.5, 0.9, 0.9] }));
    this.pools = {
      decid: one('maple', 1500, { shadow: 2, r0: 17, near: near(18, { seed: 5, twigs: 4, pairs: 2, leaf: 0.04, fine: false }) }), snag: one('snag', 1500, { shadow: 2 }), log: mk(logGeometry(), 1, bark),
      shrub: [one('bush0', q.shrubCap / 2, { shadow: 1 }), one('bush1', q.shrubCap / 2, { shadow: 1, r0: 8, near: near(8.5, { seed: 34, stems: 5, reach: 2.1, thick: 0.75, twigs: 2, pairs: 2, leaf: 0.062, fine: false }) })],
      rock: [], scanned: S, grass: one('tuft', q.grassCap, { r1: q.grassR }), flower: one('bloom', 100),
      trunk: mk(new THREE.CylinderGeometry(0.62, 1, 1, 12, 3, true).translate(0, 0.5, 0), 300, bark),
    };
    this.pools.decidMid = this.pools.decidFar = this.pools.decid;
    this.kinds = {};
    for (const k of ['spire', 'spire2', 'hemlock', 'sapling', 'douglas', 'giant', 'cedar']) {
      const none = { instanceMatrix: { count: 0 }, isLite: true }, far = new LiteTrees(k, 26000);
      this.kinds[k] = { near: none, mid: none, far };
      this.group.add(far.mesh);
    }
    this.photoTrees = true;
    this._tmpColor = new THREE.Color();
  }

  setQuality(q) {
    const presets = {
      lite: { far: 800, near: 0, lod0: 0, logs: 60, nearCap: 0, farCap: 26000, shrubCap: 4000, rockCap: 2000, grassCap: 6000, grassR: 30, gDensity: 0.6, density: 0.65 },
      low: { far: 700, near: 70, lod0: 20, nearCap: 1800, farCap: 26000, shrubCap: 5000, rockCap: 2000, grassCap: 9000, grassR: 30, gDensity: 0.6, density: 0.65 },
      medium: { far: 1100, near: 100, lod0: 32, nearCap: 3500, farCap: 60000, shrubCap: 9000, rockCap: 3000, grassCap: 24000, grassR: 45, gDensity: 0.85, density: 0.85 },
      high: { far: 1500, near: 140, lod0: 48, nearCap: 6000, farCap: 100000, shrubCap: 14000, rockCap: 4000, grassCap: 45000, grassR: 65, gDensity: 1, density: 1 },
    };
    // pools are sized for the quality chosen at start; later changes only shrink radii
    this.q = { ...(presets[q] || presets.medium), ...(this.q ? { nearCap: this.q.nearCap, farCap: this.q.farCap, shrubCap: this.q.shrubCap, rockCap: this.q.rockCap, grassCap: this.q.grassCap } : {}) };
    this.cache?.clear();
    this.gcache?.clear();
    this.fcache?.clear();
    this.last.set(1e9, 0, 1e9);
    this.lastG.set(1e9, 0, 1e9);
    this.lastF?.set(1e9, 0, 1e9);
  }

  get farRadius() { return this.q.far; }

  setSeason(s) {
    this.season = s;
    this.last.set(1e9, 0, 1e9);
    this.lastG.set(1e9, 0, 1e9);
    this.lastF.set(1e9, 0, 1e9);
  }

  /** Sample every lake shoreline so cells can line it with rocks and sedges. */
  setShores(lakes) {
    const at = [];
    for (const L of lakes.lakes) {
      const ring = L.contour;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(len / 2.5);
        for (let j = 0; j < n; j++) at.push(a.x + (b.x - a.x) * j / n, a.y + (b.y - a.y) * j / n);
      }
    }
    // the points once, and for each size of cell their order: cell by cell, along the shore within one
    const pts = Float64Array.from(at), num = pts.length / 2;
    const sorted = (size) => {
      const cell = new Float64Array(num); for (let i = 0; i < num; i++) cell[i] = (Math.floor(pts[i * 2] / size) + 32768) * 65536 + Math.floor(pts[i * 2 + 1] / size) + 32768;
      const order = Uint32Array.from(cell, (_, i) => i).sort((a, b) => cell[a] - cell[b] || a - b), keys = Float64Array.from(order, (i) => cell[i]);
      return (cx, cz) => {
        const k = (cx + 32768) * 65536 + cz + 32768; let lo = 0, hi = num;
        while (lo < hi) { const m = (lo + hi) >> 1; if (keys[m] < k) lo = m + 1; else hi = m; }
        const out = []; for (; lo < num && keys[lo] === k; lo++) out.push(pts[order[lo] * 2], pts[order[lo] * 2 + 1]);
        return out;
      };
    };
    this.shore = sorted(CELL);
    this.gshore = sorted(GCELL);
    this.cache.clear();
    this.gcache.clear();
  }

  /** Keep viewpoints open: no trees within r of these spots. */
  addClearing(c) {
    this.clearings.push(c);
    if (Math.hypot(c.x - this.last.x, c.z - this.last.z) > this.farRadius + 1000) return;   // nothing planted there yet
    this.cache.clear();
    this.last.set(1e9, 0, 1e9);
  }

  _inClearing(x, z, crown = 0) {
    // the view from a falls overlook to the falls is kept open
    for (const v of this.vistas) {
      const t = clamp(((x - v[0]) * v[4] + (z - v[1]) * v[5]) / v[6], 0, 1);
      if (Math.hypot(x - v[0] - (v[2] - v[0]) * t, z - v[1] - (v[3] - v[1]) * t) < 3.5 + 6 * t) return true;
    }
    for (const c of this.clearings) {
      const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz);
      // wider ahead of the viewpoint than behind it
      const ahead = c.dx === undefined ? 0 : smoothstep(0.86, 0.96, (dx * c.dx + dz * c.dz) / (d || 1));
      if (d < c.r + crown + ahead * c.far) return true;
    }
    // nothing grows through a roof
    if (this.hf.bridges && this.hf.bridges.deckAt(x, z, 2.5) !== null) return true;
    for (const p of this.footprints || []) if (x > p[0] && x < p[2] && z > p[1] && z < p[3]) return true;
    return false;
  }

  * _genCell(cx, cz) {
    const k = `${cx},${cz}`;
    let c = this.cache.get(k);
    if (c) return c;
    const hf = this.hf, paths = this.paths;
    const rnd = mulberry32(hash2(cx * 7 + 3, cz * 13 + 1));
    const out = [];
    const x0 = cx * CELL, z0 = cz * CELL;
    const n = new THREE.Vector3();
    const D = 9;
    for (let i = 0; i < D; i++) {
      for (let j = 0; j < D; j++) {
        const x = x0 + (i + rnd()) * CELL / D, z = z0 + (j + rnd()) * CELL / D;
        const r1 = rnd(), r2 = rnd(), r3 = rnd(), r4 = rnd();
        if (!hf.inside(x, z, 60)) continue;
        const fl = hf.flagsAt(x, z);
        if (fl & (FLAG_LAKE | FLAG_ROAD)) continue;
        if (hf.waterAt(x, z) > 0.25) continue;
        const f = hf.forestAt(x, z), m = hf.meadowAt(x, z), s = hf.snowAt(x, z);
        hf.normalAt(x, z, n);
        const y = hf.heightAt(x, z);
        const clump = fbm(x * 0.013, z * 0.013);
        let p = Math.pow(f, 0.8) * 0.95;
        // subalpine parkland: spire-shaped firs in tight clumps within meadows
        const park = m * smoothstep(1250, 1450, y) * (1 - smoothstep(1900, 2150, y)) * smoothstep(0.52, 0.66, clump);
        p = Math.max(p, park * 0.4);
        p *= 1 - smoothstep(0.35, 0.6, s);
        if (n.y < 0.62) p *= 0.35;
        p *= this.q.density;
        if (r1 < p) {
          const clear = paths.clearance(x, z);
          if (clear < 2.2) continue;
          const rip = hf.riparianAt(x, z);
          let type = y > 1450 || park > f ? T_SPIRE : T_FIR;
          let sc;
          if (type === T_FIR) {
            const big = 1 - smoothstep(600, 1500, y);
            sc = 16 + 22 * big + r2 * (12 + 16 * big);
          } else {
            sc = (5 + r2 * 11) * (1 - smoothstep(1700, 2150, y) * 0.55);
          }
          if (rip > 0.2 && y < 1150 && r3 < rip * 0.6) { type = T_DECID; sc = 10 + r2 * 10; }
          else if (r3 > 0.988) { type = T_SNAG; sc *= 0.8; }
          if (clear < 5) sc *= 0.7;
          // open ground for the crown, not just the trunk; a bare-boled giant may stand closer
          if (this._inClearing(x, z, type === T_FIR ? (y < 1050 && r2 > 0.74 ? 0 : sc * 0.15) : 0)) continue;
          out.push(type, x, y - 0.4, z, sc, r4 * Math.PI * 2, 0, r2);
          // windthrow: an occasional fallen log in the forest
          if (type === T_FIR && f > 0.5 && r3 < 0.05 && clear > 6) {
            out.push(T_LOG, x + 4, hf.heightAt(x + 4, z) - (this.props ? 0.15 : 0.3), z, 8 + r2 * 14, rnd() * 6.283, 0, r4);
          }
          continue;
        }
        // understory / meadow shrubs (vine maple, huckleberry, mountain ash)
        const pShrub = (m * 0.08 + f * 0.3 * (1 - smoothstep(1300, 1600, y)) + hf.riparianAt(x, z) * 0.3) * (1 - s) * (this.props ? 1 - 0.92 * woodsAt(hf, x, z, y) : 1);
        if (r2 < pShrub * 1.6 && y < 2150) {
          if (paths.clearance(x, z) < 1) continue;
          const role = m > f ? 1 : 2;
          if (this.props && y > 1200 && m > f) continue;   // up there the meadow grows its own, leaf by leaf (meadow.js)
          out.push(T_SHRUB, x, y - 0.15, z, 0.9 + r3 * 1.6, r4 * 6.283, role, rnd());
          if (r3 > 0.4) {
            const x2 = x + (rnd() - 0.5) * 6, z2 = z + (rnd() - 0.5) * 6;
            out.push(T_SHRUB, x2, hf.heightAt(x2, z2) - 0.15, z2, 0.7 + rnd() * 1.2, rnd() * 6.283, role, rnd());
          }
          continue;
        }
        const pRock = (1 - f) * (1 - m) * (0.12 + (1 - n.y) * 0.8) * (1 - s * 0.7);
        if (r3 < pRock && paths.clearance(x, z) > 3) {
          const big = r4 > 0.95 && n.y > 0.78 && paths.clearance(x, z) > 14 ? 2.6 : 1;
          const role = big > 1 ? R_BIG : f > 0.35 ? R_MOSS : R_GREY;
          out.push(T_ROCK, x, this.props ? y : y - 0.35 * big, z, (0.5 + r2 * 1.6) * big, r4 * 40, role, r1);
        }
      }
    }
    yield;
    this._parkland(cx, cz, rnd, out);
    yield;
    this._saplings(cx, cz, out);
    yield;
    this._riverbed(cx, cz, out);
    yield;
    // shoreline boulders
    const sh = this.shore?.(cx, cz);
    if (sh) {
      for (let i = 0; i < sh.length; i += 2) {
        if (rnd() > 0.35) continue;
        const x = sh[i] + (rnd() - 0.5) * 2.5, z = sh[i + 1] + (rnd() - 0.5) * 2.5;
        const sc = 0.4 + rnd() * rnd() * 2.2, turn = rnd() * 40, tone = rnd();
        if (this.paths.clearance(x, z) < sc * 1.2 + 0.4) continue;
        out.push(T_ROCK, x, hf.heightAt(x, z) - (this.props ? 0 : sc * 0.3), z, sc, turn, hf.forestAt(x, z) > 0.4 ? R_MOSS : R_GREY, tone);
      }
    }
    c = Float32Array.from(out);
    if (this.cache.size > (this.cacheLimit || 4000)) this.cache.clear();
    this.cache.set(k, c);
    return c;
  }

  /** Cobbles, boulders and drift logs left on the river bars by the floods. */
  _riverbed(cx, cz, out) {
    const hf = this.hf, x0 = cx * CELL, z0 = cz * CELL;
    let wet = 0;
    for (let i = 0; i < 9; i++) wet = Math.max(wet, hf.waterAt(x0 + (i % 3 + 0.5) * CELL / 3, z0 + ((i / 3 | 0) + 0.5) * CELL / 3));
    if (wet < 0.3) return;
    const rnd = mulberry32(hash2(cx * 13 + 3, cz * 29 + 1)), D = 34;
    for (let i = 0; i < D; i++) for (let j = 0; j < D; j++) {
      const x = x0 + (i + rnd()) * CELL / D, z = z0 + (j + rnd()) * CELL / D, r1 = rnd(), r2 = rnd(), r3 = rnd();
      const w = hf.inside(x, z, 60) ? hf.waterAt(x, z) : 0;
      if (w < 0.3 || hf.flagsAt(x, z) & (FLAG_LAKE | FLAG_ROAD)) continue;
      if (r1 > smoothstep(0.3, 0.6, w) * (0.2 + 0.8 * smoothstep(0.38, 0.62, fbm(x * 0.05, z * 0.05, 2)))) continue;
      const near = this.paths.nearest(x, z, 4, ['trail', 'road']);
      if (near && near.dist < 1.2) continue;
      if (r2 > 0.994) { out.push(T_LOG, x, hf.heightAt(x, z) + 0.1, z, 7 + r3 * 9, r1 * 40, 0, r3); continue; }
      const sc = 0.14 + r2 * r2 * r2 * r2 * 1.3 + r3 * 0.16;
      out.push(T_ROCK, x, hf.heightAt(x, z), z, sc, r3 * 40, R_GREY, r1);
    }
  }

  /** Young hemlock and fir filling the light gaps of the lowland forest. */
  _saplings(cx, cz, out) {
    const hf = this.hf, x0 = cx * CELL, z0 = cz * CELL;
    if (hf.heightAt(x0 + CELL / 2, z0 + CELL / 2) > 1500) return;
    const rnd = mulberry32(hash2(cx * 31 + 5, cz * 17 + 9)), D = 13;
    for (let i = 0; i < D; i++) for (let j = 0; j < D; j++) {
      const x = x0 + (i + rnd()) * CELL / D, z = z0 + (j + rnd()) * CELL / D, r1 = rnd(), r2 = rnd(), r3 = rnd();
      const f = hf.inside(x, z, 60) ? hf.forestAt(x, z) : 0;
      if (r1 > f * 0.85 * this.q.density * smoothstep(0.32, 0.6, fbm(x * 0.031 + 3.3, z * 0.031, 2)) * 1.5) continue;
      if (hf.waterAt(x, z) > 0.25 || hf.flagsAt(x, z) & (FLAG_LAKE | FLAG_ROAD) || this._inClearing(x, z)) continue;
      const y = hf.heightAt(x, z), sc = 1.4 + r2 * r2 * 7.5;
      if (y > 1500 || this.paths.clearance(x, z) < 0.8 + sc * 0.2) continue;
      out.push(T_SAPLING, x, y - 0.12, z, sc, r3 * 6.283, 0, r2 * 0.5 + r1 * 0.5);
    }
  }

  /**
   * Subalpine fir & mountain hemlock "tree islands": tight clumps of narrow
   * spires scattered through the meadows between ~1,300 and 2,100 m.
   */
  _parkland(cx, cz, rnd, out) {
    const hf = this.hf, paths = this.paths;
    const x0 = cx * CELL, z0 = cz * CELL;
    const yc = hf.heightAt(x0 + CELL / 2, z0 + CELL / 2);
    if (yc < 1050 || yc > 2250) return;
    const n = new THREE.Vector3();
    const D = 24, step = CELL / D;
    for (let i = 0; i < D; i++) {
      for (let j = 0; j < D; j++) {
        const x = x0 + (i + rnd()) * step, z = z0 + (j + rnd()) * step;
        const r1 = rnd(), r2 = rnd(), r3 = rnd();
        if (r1 > 0.9 * this.q.density) continue;
        // clump field: sharp-edged islands, larger & denser downhill
        const cl = fbm(x * 0.018 + 3.1, z * 0.018 - 1.7, 2) * 0.75 + fbm(x * 0.06, z * 0.06, 2) * 0.35;
        const lone = r2 < 0.035;   // the odd solitary fir standing out in the meadow
        if (cl < 0.44 && !lone) continue;
        const y = hf.heightAt(x, z);
        const band = smoothstep(1150, 1350, y) * (1 - smoothstep(1950, 2200, y));
        if (band <= 0) continue;
        const m = hf.meadowAt(x, z), f = hf.forestAt(x, z);
        const thresh = 0.55 - (1 - smoothstep(1500, 1900, y)) * 0.07 - f * 0.1;
        let p = band * smoothstep(thresh, thresh + 0.05, cl) * Math.min(1, m + f + 0.15) * 0.9 * this.q.density;
        if (lone) p = Math.max(p, band * Math.min(1, m * 1.5) * 0.5);
        if (r1 > p) continue;
        if (hf.flagsAt(x, z) & (FLAG_LAKE | FLAG_ROAD) || hf.waterAt(x, z) > 0.2 || hf.snowAt(x, z) > 0.5) continue;
        hf.normalAt(x, z, n);
        if (n.y < 0.68 || this._inClearing(x, z)) continue;
        if (paths.clearance(x, z) < 2.5) continue;
        // taller in the middle of an island, knee-high seedlings at its edge
        const core = lone ? 0.7 : smoothstep(thresh, thresh + 0.2, cl);
        const sc = (3 + 17 * core * (0.6 + r3 * 0.6)) * (1 - smoothstep(1800, 2150, y) * 0.5);
        // mountain hemlock (broader, drooping) mixes in with the fir spires below ~1,700 m
        const type = y < 1700 && r3 < 0.3 ? T_FIR : T_SPIRE;
        out.push(type, x, y - 0.3, z, type === T_FIR ? sc * 0.8 : sc, r3 * 6.283, 1, r2);
      }
    }
  }

  _genGrassCell(cx, cz) {
    const k = `${cx},${cz}`;
    let c = this.gcache.get(k);
    if (c) return c;
    const hf = this.hf;
    const rnd = mulberry32(hash2(cx * 31 + 5, cz * 17 + 9));
    const out = [];
    const n = new THREE.Vector3();
    const N = Math.round(90 * this.q.gDensity);
    for (let i = 0; i < N; i++) {
      const x = cx * GCELL + rnd() * GCELL, z = cz * GCELL + rnd() * GCELL;
      const r = rnd(), r2 = rnd(), r3 = rnd();
      if (!hf.inside(x, z, 60)) continue;
      const m = hf.meadowAt(x, z), f = hf.forestAt(x, z), s = hf.snowAt(x, z);
      const p = (m * 1.2 + (1 - f) * 0.2 + f * 0.18) * (1 - s);
      if (r > p) continue;
      if (hf.waterAt(x, z) > 0.2 || hf.flagsAt(x, z) & (FLAG_LAKE | FLAG_ROAD)) continue;
      hf.normalAt(x, z, n);
      if (n.y < 0.72) continue;
      if (this.paths.clearance(x, z) < 0.25) continue;
      // the grass itself belongs to meadow.js; here only the flowers standing in it
      const flower = m > 0.35 && r3 > 0.86 ? 1 : 0;
      if (!flower) continue;
      out.push(x, hf.heightAt(x, z) - 0.05, z, (0.45 + r2 * 0.6) * (0.7 + m * 0.5), r3 * 6.283, r3, flower);
    }
    // sedges and rushes crowding the waterline
    const sh = this.gshore?.(cx, cz);
    if (sh) {
      for (let i = 0; i < sh.length; i += 2) {
        for (let j = 0; j < 3; j++) {
          const x = sh[i] + (rnd() - 0.5) * 3, z = sh[i + 1] + (rnd() - 0.5) * 3;
          out.push(x, hf.heightAt(x, z) - 0.05, z, 0.7 + rnd() * 0.5, rnd() * 6.283, rnd() * 0.5, 0);
        }
      }
    }
    c = Float32Array.from(out);
    if (this.gcache.size > (this.cacheLimit || 5000)) this.gcache.clear();
    this.gcache.set(k, c);
    return c;
  }

  /**
   * Loose things for one 16 m cell: fallen branches and the odd stump under the
   * trees, pebbles everywhere above the snow. (oldgrowth.js grows the ferns.)
   */
  _genFloorCell(cx, cz) {
    const k = `${cx},${cz}`;
    let c = this.fcache.get(k);
    if (c) return c;
    const hf = this.hf, paths = this.paths;
    const rnd = mulberry32(hash2(cx * 59 + 11, cz * 23 + 7));
    const out = [];
    const n = new THREE.Vector3();
    const N = Math.round(46 * this.q.gDensity);
    for (let i = 0; i < N; i++) {
      const x = cx * FCELL + rnd() * FCELL, z = cz * FCELL + rnd() * FCELL;
      const r1 = rnd(), r2 = rnd(), r3 = rnd();
      if (!hf.inside(x, z, 60)) continue;
      if (hf.waterAt(x, z) > 0.2 || hf.flagsAt(x, z) & (FLAG_LAKE | FLAG_ROAD)) continue;
      const s = hf.snowAt(x, z);
      if (s > 0.5) continue;
      const clear = paths.clearance(x, z);
      if (clear < 0.4) continue;
      const f = hf.forestAt(x, z);
      const y = hf.heightAt(x, z);
      hf.normalAt(x, z, n);
      if (r1 < f * 0.05 && clear > 1) { out.push(F_BRANCH, x, y + 0.02, z, 0.7 + r2 * 0.8, r3 * 6.283); continue; }
      if (r1 < f * 0.056 && clear > 2.5) { out.push(F_STUMP, x, y - 0.12, z, 0.7 + r2 * 0.7, r3 * 6.283); continue; }
      // pebbles and cobbles, most common on thin alpine soils and stream banks
      const pPeb = (0.03 + (1 - f) * 0.06 + smoothstep(1700, 2100, y) * 0.12 + (1 - n.y) * 0.3) * (1 - s);
      if (r2 < pPeb) { out.push(F_PEBBLE, x, y - 0.02, z, 0.08 + r3 * r3 * 0.45, r1 * 40); }
    }
    c = Float32Array.from(out);
    if (this.fcache.size > (this.cacheLimit || 5000)) this.fcache.clear();
    this.fcache.set(k, c);
    return c;
  }

  * _rebuildFloor(focus) {
    this.lastF.copy(focus);
    const SC = this.pools.scanned;
    const winter = this.season === 'winter', autumn = this.season === 'autumn';
    const R = Math.round(this.q.grassR * 1.35), cr = Math.ceil(R / FCELL);
    const fcx = Math.floor(focus.x / FCELL), fcz = Math.floor(focus.z / FCELL);
    const counts = new Map();
    const col = this._tmpColor;
    const put = (v, li, x, y, z, k, ky, rot) => {
      const mesh = v.lod[Math.min(li, v.lod.length - 1)];
      const i = counts.get(mesh) || 0;
      if (i >= mesh.instanceMatrix.count) return;
      const a = mesh.instanceMatrix.array, o = i * 16;
      const c = Math.cos(rot), sn = Math.sin(rot);
      a[o] = c * k; a[o + 1] = 0; a[o + 2] = -sn * k; a[o + 3] = 0;
      a[o + 4] = 0; a[o + 5] = ky; a[o + 6] = 0; a[o + 7] = 0;
      a[o + 8] = sn * k; a[o + 9] = 0; a[o + 10] = c * k; a[o + 11] = 0;
      a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
      mesh.instanceColor.array.set([col.r, col.g, col.b], i * 3);
      counts.set(mesh, i + 1);
    };
    for (let dz = -cr; dz <= cr; dz++) {
      for (let dx = -cr; dx <= cr; dx++) {
        const d = this._genFloorCell(fcx + dx, fcz + dz);
        yield;
        for (let o = 0; o < d.length; o += FSTRIDE) {
          const t = d[o], x = d[o + 1], y = d[o + 2], z = d[o + 3], s = d[o + 4], rot = d[o + 5];
          const dist = Math.hypot(x - focus.x, z - focus.z);
          if (dist > R) continue;
          const h = (rot * 13.7) % 1;
          const near = dist < 24 ? 0 : 1;
          if (t === F_BRANCH) {
            col.setRGB(0.85 + h * 0.2, 0.85 + h * 0.2, 0.85 + h * 0.2);
            put(SC.branch[Math.floor(h * 997) % SC.branch.length], near, x, y, z, s, s, rot);
          } else if (t === F_STUMP) {
            col.setRGB(0.9 + h * 0.15, 0.9 + h * 0.12, 0.9 + h * 0.1);
            put(SC.stump[0], near, x, y, z, s, s * (0.8 + h * 0.5), rot);
          } else if (t === F_PEBBLE) {
            const v = SC.pebble[Math.floor(h * 997) % SC.pebble.length];
            const k = (2 * s) / Math.max(v.size[0], v.size[2]);
            const g = 0.82 + h * 0.3;
            col.setRGB(g, g, g * 0.98);
            put(v, dist < 8 ? 0 : dist < 22 ? 1 : 2, x, y - v.size[1] * k * 0.2, z, k, k * (0.7 + h * 0.5), rot);
          }
        }
      }
    }
    for (const v of [SC.branch, SC.stump, SC.pebble].flat()) {
      for (const mesh of v.lod) this._commit(mesh, counts.get(mesh) || 0);
    }
  }

  _pick(list, r) { return list[Math.min(list.length - 1, Math.max(0, Math.floor(r * list.length)))]; }

  /**
   * Replant around the hiker as they walk. Each layer is laid out in the buffers a
   * few milliseconds a frame and shown when it is complete; until then the GPU keeps
   * the last layout.
   */
  update(focus) {
    const L = this.layers ||= [
      { last: this.last, step: 14, run: (f) => this._rebuild(f) },
      { last: this.lastG, step: 6, run: (f) => this._rebuildGrass(f) },
      { last: this.lastF, step: 6, run: (f) => this._rebuildFloor(f), on: () => !!this.pools.scanned },
    ];
    for (const l of L) {
      if (l.on && !l.on()) continue;
      const moved = Math.hypot(focus.x - l.last.x, focus.z - l.last.z);
      if (moved > 250) l.job = null;          // somewhere else entirely, or everything changed
      const sync = moved > 250;
      if (!l.job && moved > l.step) l.job = l.run(focus.clone());
      while (l.job && (sync || work.more())) if (l.job.next().done) l.job = null;
    }
  }

  /** Send a layer's plants to the GPU: only as many as there are. */
  _commit(mesh, n) {
    if (mesh.isLite) return;
    mesh.count = n;
    mesh.visible = n > 0;
    for (const a of [mesh.instanceMatrix, mesh.instanceColor]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = n > 0;
    }
  }

  * _rebuild(focus) {
    this.last.copy(focus);
    const q = this.q, P = this.pools, season = this.season;
    const winter = season === 'winter';
    const counts = new Map();
    const col = this._tmpColor;
    const colliders = [];
    const put = (mesh, x, y, z, s, sy, rot, color, tilt = 0) => {
      const i = counts.get(mesh) || 0;
      if (i >= mesh.instanceMatrix.count) return;
      const a = mesh.instanceMatrix.array, o = i * 16;
      const c = Math.cos(rot), sn = Math.sin(rot);
      const ct = Math.cos(tilt), st = Math.sin(tilt);
      a[o] = c * s; a[o + 1] = 0; a[o + 2] = -sn * s; a[o + 3] = 0;
      a[o + 4] = sn * st * sy; a[o + 5] = ct * sy; a[o + 6] = c * st * sy; a[o + 7] = 0;
      a[o + 8] = sn * s; a[o + 9] = 0; a[o + 10] = c * s; a[o + 11] = 0;
      a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
      mesh.instanceColor.array[i * 3] = color.r;
      mesh.instanceColor.array[i * 3 + 1] = color.g;
      mesh.instanceColor.array[i * 3 + 2] = color.b;
      counts.set(mesh, i + 1);
    };
    // scanned props: per-axis scale (logs are long and thin)
    const SC = P.scanned;
    const putS = (mesh, x, y, z, sx, sy, sz, rot, color) => {
      const i = counts.get(mesh) || 0;
      if (i >= mesh.instanceMatrix.count) return;
      const a = mesh.instanceMatrix.array, o = i * 16;
      const c = Math.cos(rot), sn = Math.sin(rot);
      a[o] = c * sx; a[o + 1] = 0; a[o + 2] = -sn * sx; a[o + 3] = 0;
      a[o + 4] = 0; a[o + 5] = sy; a[o + 6] = 0; a[o + 7] = 0;
      a[o + 8] = sn * sz; a[o + 9] = 0; a[o + 10] = c * sz; a[o + 11] = 0;
      a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
      mesh.instanceColor.array[i * 3] = color.r;
      mesh.instanceColor.array[i * 3 + 1] = color.g;
      mesh.instanceColor.array[i * 3 + 2] = color.b;
      counts.set(mesh, i + 1);
    };
    const kinds = Object.values(this.kinds || {});
    for (const k of kinds) k.far.begin();
    const R = q.far, cr = Math.ceil(R / CELL);
    const fcx = Math.floor(focus.x / CELL), fcz = Math.floor(focus.z / CELL);
    const shrubR = Math.min(380, R * 0.45), rockR = Math.min(700, R * 0.6);
    for (let dz = -cr; dz <= cr; dz++) {
      for (let dx = -cr; dx <= cr; dx++) {
        const cx = fcx + dx, cz = fcz + dz;
        const ccx = (cx + 0.5) * CELL - focus.x, ccz = (cz + 0.5) * CELL - focus.z;
        if (Math.hypot(ccx, ccz) > R + CELL) continue;
        const d = yield* this._genCell(cx, cz);
        yield;
        for (let o = 0; o < d.length; o += STRIDE) {
          const t = d[o], x = d[o + 1], y = d[o + 2], z = d[o + 3];
          let s = d[o + 4];
          const rot = d[o + 5], role = d[o + 6], rr = d[o + 7];
          const dist = Math.hypot(x - focus.x, z - focus.z);
          if (t === T_SHRUB) {
            if (dist > shrubR || winter) continue;
            const pal = PAL[role === 1 ? 'shrubMeadow' : 'shrubForest'][season];
            col.copy(this._pick(pal, rr));
            put(P.shrub[(this.photoTrees ? role === 2 && y < 1250 && rr > 0.35 : rr > 0.5) ? 1 : 0], x, y, z, s * 1.3, s * (0.9 + rr * 0.4), rot, col);
            continue;
          }
          if (t === T_ROCK) {
            if (winter && y > 800 && s < 1.5) continue;   // under the snowpack
            if (dist > (s < 0.45 ? 90 : rockR)) continue;
            if (SC) {
              const fam = SC.rock[role] || SC.rock[0];
              const v = fam[Math.floor(rr * 997) % fam.length];
              const k = (2.1 * s) / Math.max(v.size[0], v.size[2]);
              const g = 0.86 + ((rr * 7.3) % 1) * 0.26;
              col.setRGB(g, g * 0.99, g * 0.97);
              const li = dist < 35 + 6 * s ? 0 : dist < 150 + 20 * s ? 1 : 2;
              putS(v.lod[li], x, y - v.size[1] * k * 0.3, z, k, k * (0.85 + ((rr * 3.7) % 1) * 0.3), k, rot, col);
            } else {
              col.copy(this._pick(PAL.rock, rr));
              if (winter) col.lerp(C('#e2e6ee'), 0.55);
              put(P.rock[rr > 0.5 ? 1 : 0], x, y, z, s, s * 0.85, rot, col);
            }
            if (dist < 60 && s > 1.1) colliders.push(x, z, s * 0.9);
            continue;
          }
          if (t === T_LOG) {
            if (dist > (q.logs || q.near)) continue;
            if (SC) {
              const v = SC.log[rr > 0.35 ? 0 : 1];
              const kl = s / v.size[0], kt = Math.min(1.6, Math.max(0.45, s / 14)) / v.size[1];
              col.setRGB(0.9 + rr * 0.15, 0.9 + rr * 0.12, 0.9 + rr * 0.1);
              putS(v.lod[dist < 45 ? 0 : v.lod.length - 1], x, y, z, kl, kt, kt, rot, col);
            } else {
              col.setRGB(1, 1, 1);
              put(P.log, x, y, z, s, s, rot, col);
            }
            continue;
          }
          if (dist > (t === T_SAPLING ? R * 0.3 : R)) continue;
          const fade = t === T_SAPLING ? smoothstep(R * 0.3, R * 0.24, dist) : smoothstep(R, R * 0.82, dist);
          s *= 0.35 + 0.65 * fade;
          const near = dist < q.near, full = dist < q.lod0;
          if (dist < 60 && s > 6) colliders.push(x, z, t === T_FIR && y < 1050 && rr > 0.74 ? s * (rr > 0.88 ? 0.03 : 0.024) : clamp(s * 0.012, 0.2, 0.7));
          if (t === T_FIR || t === T_SPIRE || t === T_SAPLING) {
            const fir = t !== T_SPIRE, young = t === T_SAPLING;
            if (this.kinds) {
              // neighbouring stands lean to one species; single trees vary
              const k = young ? 'sapling' : fir ? (y < 1050 ? (rr > 0.88 ? 'cedar' : rr > 0.74 ? 'giant' : rr > 0.3 ? 'douglas' : 'hemlock') : 'hemlock') : (rr * 7.31) % 1 < 0.6 ? 'spire' : 'spire2';
              const v = (rr * 13.7) % 1;
              col.copy(this._pick(fir ? (y < 1050 ? PAL.photo.douglas : PAL.photo.hemlock) : PAL.photo.subalpine, v)).multiplyScalar(0.78 + ((rr * 31.3) % 1) * 0.4);
              if (young) col.setRGB(col.r * 1.25, col.g * 1.5, col.b * 0.95);   // new growth is a fresh yellow-green
              const K = this.kinds[k], w = s * (0.86 + v * 0.3);
              if (full) put(K.near, x, y, z, w, s, rot, col);
              else if (near) put(K.mid, x, y, z, w, s, rot, col);
              else K.far.put(x, y, z, w, s, rot, col.r, col.g, col.b);
              // up close a picture of a trunk is not enough: a real one stands in front of it
              if (P.trunk && dist < 34 && !young && TRUNK[k]) { const T = TRUNK[k], l = k === 'giant' ? 1.1 : k === 'cedar' ? 1.25 : 0.9; col.setRGB(l * T[2], l * T[3], l * T[4]); putS(P.trunk, x, y - 0.3, z, w * T[0] * 1.25, s * T[1], w * T[0] * 1.25, rot, col); }
            } else {
              col.copy(this._pick(fir ? (y < 1000 ? PAL.douglas : PAL.hemlock) : PAL.subalpine, rr)).multiplyScalar(0.85 + rr * 0.3);
              if (winter) col.lerp(C('#dde4ec'), 0.35);
              put(full ? (fir ? P.firNear : P.spireNear) : near ? (fir ? P.firMid : P.spireMid) : (fir ? P.firFar : P.spireFar), x, y, z, s, s, rot, col);
            }
          } else if (t === T_DECID) {
            col.copy(this._pick(PAL.decid[season], rr)).multiplyScalar(0.5);
            if (season === 'autumn') col.r *= 0.8 + ((rr * 17.7) % 1) * 0.3;
            if (winter && !near) continue;    // bare twigs are lost in the distance
            put(dist < q.lod0 * 0.8 ? P.decid : near ? P.decidMid || P.decid : P.decidFar, x, y, z, s, s, rot, col);
          } else if (t === T_SNAG) {
            col.setRGB(1, 1, 1);
            put(P.snag, x, y, z, s, s, rot, col, (rr - 0.5) * 0.25);
          }
        }
      }
    }
    const scannedFar = SC ? [...SC.rock.flat(), ...SC.log].flatMap((v) => v.lod) : [];
    for (const k of kinds) k.far.end();
    const all = [P.firNear, P.firNear2, P.spireNear, P.firMid, P.spireMid, P.firFar, P.spireFar, ...kinds.flatMap((k) => [k.near, k.mid]), P.decid, P.decidMid, P.decidFar, P.trunk, P.snag, P.log, ...P.shrub, ...P.rock, ...scannedFar].filter(Boolean);
    for (const mesh of all) this._commit(mesh, counts.get(mesh) || 0);
    this.colliders = colliders;
    this.version = (this.version || 0) + 1;   // tells the far shadow map to look again
    this.instanceCount = [...counts.values()].reduce((a, b) => a + b, 0);
  }

  * _rebuildGrass(focus) {
    this.lastG.copy(focus);
    const season = this.season;
    const R = this.q.grassR, cr = Math.ceil(R / GCELL);
    const fcx = Math.floor(focus.x / GCELL), fcz = Math.floor(focus.z / GCELL);
    const G = this.pools.grass, Fm = this.pools.flower;
    const col = this._tmpColor;
    let gi = 0, fi = 0;
    const write = (mesh, i, x, y, z, s, rot, color) => {
      const a = mesh.instanceMatrix.array, o = i * 16;
      const c = Math.cos(rot), sn = Math.sin(rot);
      a[o] = c * s * 1.3; a[o + 1] = 0; a[o + 2] = -sn * s * 1.3; a[o + 3] = 0;
      a[o + 4] = 0; a[o + 5] = s; a[o + 6] = 0; a[o + 7] = 0;
      a[o + 8] = sn * s * 1.3; a[o + 9] = 0; a[o + 10] = c * s * 1.3; a[o + 11] = 0;
      a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
      const ca = mesh.instanceColor.array;
      ca[i * 3] = color.r; ca[i * 3 + 1] = color.g; ca[i * 3 + 2] = color.b;
    };
    if (season !== 'winter') {
      const flowers = PAL.flowers[season];
      for (let dz = -cr; dz <= cr; dz++) {
        for (let dx = -cr; dx <= cr; dx++) {
          const d = this._genGrassCell(fcx + dx, fcz + dz);
          yield;
          for (let o = 0; o < d.length; o += 7) {
            const x = d[o], y = d[o + 1], z = d[o + 2];
            const dist = Math.hypot(x - focus.x, z - focus.z);
            if (dist > R) continue;
            const s = d[o + 3] * smoothstep(R, R * 0.6, dist), rot = d[o + 4], rr = d[o + 5];
            if (d[o + 6] && flowers.length && fi < Fm.instanceMatrix.count) {
              write(Fm, fi++, x, y, z, s * 1.2, rot, col.copy(this._pick(flowers, (rr - 0.86) / 0.14)));
            } else if (gi < G.instanceMatrix.count) {
              write(G, gi++, x, y, z, s, rot, col.copy(this._pick(PAL.grass[season], rr)));
            }
          }
        }
      }
    }
    this._commit(G, gi);
    this._commit(Fm, fi);
  }

  /** Push a circle (player) out of nearby trunks and boulders. */
  collide(pos, radius) {
    this._push(pos, radius, this.colliders);
    if (this.understory) this._push(pos, radius, this.understory.colliders);
  }

  _push(pos, radius, c) {
    for (let i = 0; i < c.length; i += 3) {
      const dx = pos.x - c[i], dz = pos.z - c[i + 1];
      const r = c[i + 2] + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 < r * r && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        pos.x = c[i] + (dx / d) * r;
        pos.z = c[i + 1] + (dz / d) * r;
      }
    }
  }
}
