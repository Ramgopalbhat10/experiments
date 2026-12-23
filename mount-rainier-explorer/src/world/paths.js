import { work } from '../core/work.js';
import { WET_PARS, WET_LIGHT } from '../shaders/wet.glsl.js';
import { MIRROR_GLSL } from '../shaders/mirror.glsl.js';
import * as THREE from 'three';
import { lite } from '../lite/stand.js';
import { lambert } from './materials.js';
import { ROCK_GLSL } from '../shaders/common.glsl.js';
import { boulderGeometry } from './foliage.js';
import { mulberry32, hash2 } from '../core/noise.js';

const CHUNK = 1024;
const STONE_TILE = 64, STONE_R = 140;
/** A stone goes once it is smaller than this many metres for each metre away: about two pixels. */
const STONE_PX = 0.0022;
const GRID = 128;

const TRAIL_W = [1.5, 3.2, 2.2];      // path, track, footway/steps
const ROAD_W = [4.5, 5.5, 6.5, 7.5];  // service, unclassified, tertiary, primary/secondary
const STREAM_W = [2.2, 11];           // stream, river

function key(x, z) { return `${x},${z}`; }

/** Four-sided cord along pairs of points. */
function ropeGeometry(pts, r = 0.013) {
  const n = pts.length / 6, P = new Float32Array(n * 24), N = new Float32Array(n * 24), I = new Uint32Array(n * 24);
  for (let i = 0; i < n; i++) {
    const [ax, ay, az, bx, by, bz] = pts.slice(i * 6, i * 6 + 6), l = Math.hypot(bx - ax, bz - az) || 1, sx = -(bz - az) / l, sz = (bx - ax) / l;
    for (let k = 0; k < 8; k++) {
      const a = (k & 3) * Math.PI / 2 + Math.PI / 4, c = Math.cos(a), u = Math.sin(a), o = (i * 8 + k) * 3, end = k > 3;
      N.set([sx * c, u, sz * c], o);
      P.set([(end ? bx : ax) + sx * c * r, (end ? by : ay) + u * r, (end ? bz : az) + sz * c * r], o);
      if (k < 4) { const b = i * 8, m = (k + 1) & 3; I.set([b + k, b + m, b + k + 4, b + m, b + m + 4, b + k + 4], (i * 4 + k) * 6); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  return g.setIndex(new THREE.BufferAttribute(I, 1));
}

/**
 * Trails, roads and streams from OpenStreetMap. Keeps a spatial index for
 * proximity queries (vegetation avoids trails, HUD shows the trail you're on)
 * and streams draped ribbon meshes in 1 km chunks around the player.
 */
export class PathNetwork {
  constructor(features, hf, atmo, blood, { detail = null, props = null } = {}) {
    this.detail = detail;
    // scanned grey rocks line the trails when they're available
    this.stoneParts = props?.byAsset.rock_moss_set_02 || null;
    this.stoneMat = this.stoneParts ? props.material('rock_moss_set_02') : null;
    this.hf = hf;
    this.atmo = atmo;
    this.lines = [];
    const add = (list, type, widthOf) => {
      for (const f of list) {
        if (f.p.length < 4) continue;
        const paved = type === 'trail' && /^(asphalt|paved|concrete)/.test(f.s || '');
        this.lines.push({ type, name: f.n || '', kind: f.k || 0, paved, pts: (f.p = Float32Array.from(f.p)), w: paved ? 2.1 : widthOf(f) });
      }
    };
    add(features.trails, 'trail', (f) => TRAIL_W[f.k] ?? 1.5);
    add(features.roads, 'road', (f) => ROAD_W[f.k] ?? 4.5);
    add(features.streams, 'stream', (f) => STREAM_W[f.k] ?? 2.2);

    this._index();
    this.group = new THREE.Group();
    this.group.name = 'paths';
    this.chunks = new Map();
    this.queue = [];
    this.exclude = [];   // zones where stream ribbons are replaced by set pieces
    this._makeMaterials();
    this._bakeProximity(blood);
  }

  /** Which pieces of path pass through each GRID cell (`cell` finds a cell's span in `parts`: line, piece, line, piece...) and lie in each chunk. */
  _index() {
    const L = this.lines, spans = (fn) => L.forEach((ln, li) => {
      const p = ln.pts, m = ln.w + 2;
      for (let s = 0; s < p.length / 2 - 1; s++) {
        const x0 = p[s * 2], z0 = p[s * 2 + 1], x1 = p[s * 2 + 2], z1 = p[s * 2 + 3];
        fn(li, s, Math.floor((Math.min(x0, x1) - m) / GRID), Math.floor((Math.max(x0, x1) + m) / GRID), Math.floor((Math.min(z0, z1) - m) / GRID), Math.floor((Math.max(z0, z1) + m) / GRID));
      }
    });
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; spans((li, s, a, b, c, d) => { x0 = Math.min(x0, a); x1 = Math.max(x1, b); z0 = Math.min(z0, c); z1 = Math.max(z1, d); });
    const W = x1 - x0 + 1, H = z1 - z0 + 1, at = new Uint32Array(W * H + 1); this.box = [x0, z0, W, H];
    spans((li, s, a, b, c, d) => { for (let j = c - z0; j <= d - z0; j++) for (let i = a - x0; i <= b - x0; i++) at[j * W + i] += 2; });
    for (let i = 0, n = 0; i <= W * H; i++) { n += at[i]; at[i] = n; }   // (where each cell ends; filling it from the back leaves where it begins)
    const parts = new Uint16Array(at[W * H]);
    for (let li = L.length - 1; li >= 0; li--) {
      const p = L[li].pts, m = L[li].w + 2;
      for (let s = p.length / 2 - 2; s >= 0; s--) {
        const ax = p[s * 2], az = p[s * 2 + 1], bx = p[s * 2 + 2], bz = p[s * 2 + 3];
        for (let j = Math.floor((Math.min(az, bz) - m) / GRID) - z0, je = Math.floor((Math.max(az, bz) + m) / GRID) - z0; j <= je; j++)
          for (let i = Math.floor((Math.min(ax, bx) - m) / GRID) - x0, ie = Math.floor((Math.max(ax, bx) + m) / GRID) - x0; i <= ie; i++) { const o = (at[j * W + i] -= 2); parts[o] = li; parts[o + 1] = s; }
      }
    }
    this.cells = at; this.parts = parts;
    this.chunkSegs = new Map();   // CHUNK cell -> [line, first piece, last piece, ...]
    L.forEach((ln, li) => {
      const p = ln.pts;
      for (let s = 0; s < p.length / 2 - 1; s++) {
        const k = key(Math.floor((p[s * 2] + p[s * 2 + 2]) / 2 / CHUNK), Math.floor((p[s * 2 + 1] + p[s * 2 + 3]) / 2 / CHUNK)); let a = this.chunkSegs.get(k); if (!a) this.chunkSegs.set(k, (a = []));
        const n = a.length; if (n && a[n - 3] === li && a[n - 1] === s - 1) a[n - 1] = s; else a.push(li, s, s);
      }
    });
  }
  /** Number of the GRID cell at (gx, gz); -1 where nothing passes. */
  cell(gx, gz) { const [x0, z0, W, H] = this.box, i = gx - x0, j = gz - z0; return i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i; }

  /**
   * A coarse "how close to a trail" field over the whole park (1 near a trail, fading out over ~250 m), worked out in
   * Blood. The autumn meadow colour follows the trails, since they are laid through the showiest subalpine meadows.
   */
  _bakeProximity(blood, size = 1024) {
    const L = this.lines.filter((l) => l.type !== 'stream'), seg = new Float32Array(L.reduce((n, l) => n + (l.pts.length / 2 - 1) * 5, 0)), near = new Uint8Array(size * size); let o = 0;
    for (const { pts: p, type } of L) for (let s = 0; s + 3 < p.length; s += 2) { seg[o++] = p[s]; seg[o++] = p[s + 1]; seg[o++] = p[s + 2]; seg[o++] = p[s + 3]; seg[o++] = type === 'trail' ? 1 : 0.55; }
    blood.call('park_near', [seg, blood.out(near)], size, this.hf.half);
    this.prox = near; this.proxSize = size;
    const tex = new THREE.DataTexture(near, size, size, THREE.RedFormat, THREE.UnsignedByteType);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    this.trailTex = tex;
  }

  /** 0..1: how close (x, z) is to a trail, from the coarse proximity field. */
  trailNear(x, z) {
    const n = this.proxSize, hf = this.hf;
    const i = Math.floor(((x + hf.half) / hf.size) * n), j = Math.floor(((z + hf.half) / hf.size) * n);
    if (i < 0 || j < 0 || i >= n || j >= n) return 0;
    return this.prox[j * n + i] / 255;
  }

  /** Distance to the nearest trail centre-line, searching neighbouring grid cells too. */
  trailDist(x, z, maxD = 40) {
    let bd = maxD;
    const gx = Math.floor(x / GRID), gz = Math.floor(z / GRID);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx && Math.abs(x - (gx + (dx > 0 ? 1 : 0)) * GRID) > maxD) continue;
        if (dz && Math.abs(z - (gz + (dz > 0 ? 1 : 0)) * GRID) > maxD) continue;
        const c = this.cell(gx + dx, gz + dz); if (c < 0) continue;
        for (let i = this.cells[c], e = this.cells[c + 1]; i < e; i += 2) {
          const ln = this.lines[this.parts[i]];
          if (ln.type === 'stream') continue;
          const p = ln.pts, s = this.parts[i + 1] * 2;
          const d = segDist(x, z, p[s], p[s + 1], p[s + 2], p[s + 3]) - ln.w / 2;
          if (d < bd) bd = d;
        }
      }
    }
    return Math.max(0, bd);
  }

  _makeMaterials() {
    // far off, a ribbon thinner than a pixel breaks into dots, and lowland forest hides it anyway
    const THIN = `{
        float px_ = 1.0 / max(fwidth(vRib.x), 1e-4), far_ = length(vWorldPos - cameraPosition);
        diffuseColor.a *= smoothstep(0.6, 2.4, px_) * (1.0 - smoothstep(700.0, 1500.0, far_) * (1.0 - smoothstep(1500.0, 1700.0, vWorldPos.y)));
      }`;
    // roads and trails lie up to a third of a metre above the ground they cover, and are what a boot's shadow falls on:
    // unlike the streams they put themselves in the depth picture
    const SOLID = `${THIN}\n        if (diffuseColor.a < 0.04) discard;`;
    const common = {
      vertexPars: 'attribute vec2 aRib; varying vec2 vRib;',
      vertexBegin: 'vRib = aRib;',
      fragmentPars: 'varying vec2 vRib; uniform float uSeason;',
    };
    this.trailMat = lambert(this.atmo, { color: 0xffffff, transparent: true }, {
      ...common,
      key: 'trail', decal: true, rough: 0.82,
      pullToCamera: 0.9992,
      vertexPars: 'attribute vec2 aRib; attribute float aKind, aEnd; varying vec2 vRib; varying float vKind, vEnd;',
      vertexBegin: 'vRib = aRib; vKind = aKind; vEnd = aEnd;',
      fragmentPars: 'varying vec2 vRib; varying float vKind, vEnd; uniform float uSeason; uniform sampler2D uTrC, uTrN; vec3 gTrP = vec3(0.0);' + WET_PARS,
      uniforms: { uTrC: { value: this.detail?.trailColor || null }, uTrN: { value: this.detail?.trailNormal || null } },
      colorFragment: /* glsl */ `
        float edge = min(vRib.x, 1.0 - vRib.x);
        float n = vnoise(vec2(vRib.y * 0.8, vRib.x * 3.0));
        float grit = vnoise(vec2(vRib.y * 6.0, vRib.x * 14.0));
        if (vKind > 2.5) {
          // the paved Paradise trails: pale, sun-bleached asphalt with worn edges
          diffuseColor.rgb = mix(vec3(0.07, 0.064, 0.056), vec3(0.1, 0.09, 0.078), n * 0.6 + grit * 0.4);
          diffuseColor.rgb *= 1.0 - smoothstep(0.12, 0.0, edge) * 0.35;
          diffuseColor.a = smoothstep(0.0, 0.03, edge);
        ${SOLID}
        } else {
          // packed tread down the middle, loose soil and pebbles at the margins
          vec3 tread = mix(vec3(0.13, 0.09, 0.055), vec3(0.2, 0.14, 0.09), n);
          vec3 margin = mix(vec3(0.08, 0.055, 0.035), vec3(0.16, 0.13, 0.1), grit);
          diffuseColor.rgb = mix(margin, tread, smoothstep(0.1, 0.35, edge));
          diffuseColor.rgb *= 0.85 + 0.3 * step(0.8, grit);
          diffuseColor.a = smoothstep(0.0, 0.22 + 0.15 * n, edge) * 0.95;
        ${SOLID}
        }
        if (vEnd < 3.9) diffuseColor.a *= smoothstep(0.7, 2.6, vEnd + (vnoise(vWorldPos.xz * 0.9) - 0.5) * 2.6 + (vnoise(vWorldPos.xz * 4.7) - 0.5) * 0.9);   // where it just stops, it wears away into the ground
        #ifdef USE_DETAIL
        {
          // photo-scanned tread: normalised by its mean so the palette above holds
          float near = 1.0 - smoothstep(60.0, 160.0, length(vWorldPos - cameraPosition));
          vec3 sc = texture2D(uTrC, vWorldPos.xz / 2.2).rgb / vec3(0.3, 0.224, 0.151);
          if (vKind > 2.5) sc = vec3(0.6 + 0.4 * dot(sc, vec3(0.333)));
          diffuseColor.rgb *= mix(vec3(1.0), sc, near * 0.85);
          vec4 tm = texture2D(uTrN, vWorldPos.xz / 2.2); vec2 tn = tm.xy * 2.0 - 1.0; gRough = mix(gRough, tm.a, near);
          gTrP = vec3(tn.x, 0.0, -tn.y) * near * (vKind > 2.5 ? 0.25 : 0.8);
        }
        #endif
        // boots wear a hollow down the middle, and it holds the rain
        wetGround(vWorldPos, (vKind > 2.5 ? 0.35 : 1.0) * smoothstep(0.12, 0.4, edge), normalize((vec4(vNormal, 0.0) * viewMatrix).xyz).y, length(vWorldPos - cameraPosition), diffuseColor.rgb);
        if (uSeason > 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.77, 0.83) * (0.85 + 0.25 * vnoise(vWorldPos.xz * 3.0)), 0.94 * smoothstep(480.0, 860.0, vWorldPos.y));
      `,
      normalFragment: `
        #ifdef USE_DETAIL
          normal = normalize(normal + (viewMatrix * vec4(gTrP * (1.0 - gPuddle), 0.0)).xyz);
        #endif
      `,
      lightsEnd: `{ vec3 nW_ = normalize((vec4(normal, 0.0) * viewMatrix).xyz); float canopy_ = 0.45; ${WET_LIGHT} }`,
    });
    if (this.detail) this.trailMat.defines = { USE_DETAIL: '' };
    this.edgeMat = lambert(this.atmo, { vertexColors: true, flatShading: true }, {
      key: 'edgestone', surface: 'rock', vertexPars: 'attribute float aFoliage;',
      colorVertex: `
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb = color.rgb * instanceColor.rgb;
        #endif`,
      fragmentPars: ROCK_GLSL,
      colorFragment: 'diffuseColor.rgb = rockSurface(diffuseColor.rgb, vWorldPos, 0.35, 0.0);',
    });
    this.stoneGeo = boulderGeometry(33);
    this.postMat = lambert(this.atmo, { color: new THREE.Color('#6a5a48') }, { key: 'post' });
    // rope as thick as a thumb, never thinner than the screen can show
    this.ropeMat = lambert(this.atmo, { color: new THREE.Color('#8a7757') }, { key: 'rope',
      vertexBegin: 'transformed += normal * max(0.0, distance((modelMatrix * vec4(position, 1.0)).xyz, cameraPosition) * 0.0005 - 0.013);' });
    this.roadMat = lambert(this.atmo, { color: 0xffffff, transparent: true }, {
      ...common,
      key: 'road', decal: true, rough: 0.8,
      pullToCamera: 0.9993,
      vertexPars: 'attribute vec2 aRib; attribute float aKind, aEnd; varying vec2 vRib; varying float vKind, vEnd;',
      vertexBegin: 'vRib = aRib; vKind = aKind; vEnd = aEnd;',
      fragmentPars: 'varying vec2 vRib; varying float vKind, vEnd; uniform float uSeason; uniform sampler2D uTrC, uTrN; vec3 gTrP = vec3(0.0);',
      uniforms: { uTrC: { value: this.detail?.trailColor || null }, uTrN: { value: this.detail?.trailNormal || null } },
      colorFragment: /* glsl */ `
        float edge = min(vRib.x, 1.0 - vRib.x);
        float n = vnoise(vRib * vec2(6.0, 0.5));
        vec3 asphalt = mix(vec3(0.05, 0.05, 0.055), vec3(0.07, 0.07, 0.075), n);
        vec3 gravel = mix(vec3(0.085, 0.078, 0.07), vec3(0.12, 0.108, 0.094), n);
        vec3 c = vKind > 1.5 ? asphalt : gravel;
        float paint = 1.0 - smoothstep(60.0, 250.0, length(vWorldPos - cameraPosition));
        if (vKind > 1.5 && paint > 0.0) {
          float cx = abs(vRib.x - 0.5);
          float yellow = step(cx, 0.022) * step(0.006, cx);
          float white = step(0.44, cx) * step(cx, 0.46);
          c = mix(c, vec3(0.85, 0.65, 0.12), yellow * paint);
          c = mix(c, vec3(0.8), white * paint);
        }
        #ifdef USE_DETAIL
        {
          // scanned grit, desaturated into aggregate and worn tar
          float near = 1.0 - smoothstep(50.0, 180.0, length(vWorldPos - cameraPosition));
          vec3 sc = texture2D(uTrC, vWorldPos.xz / 3.1).rgb / vec3(0.3, 0.224, 0.151);
          float g = dot(sc, vec3(0.3, 0.45, 0.25));
          vec3 grit = vKind > 1.5 ? vec3(0.55 + 0.45 * g) : mix(vec3(g), sc, 0.45);
          c *= mix(vec3(1.0), grit, near);
          vec4 tm = texture2D(uTrN, vWorldPos.xz / 3.1); vec2 tn = tm.xy * 2.0 - 1.0; gRough = mix(gRough, tm.a, near);
          gTrP = vec3(tn.x, 0.0, -tn.y) * near * (vKind > 1.5 ? 0.2 : 0.6);
        }
        #endif
        if (uSeason > 1.5) c = mix(c, vec3(0.8, 0.82, 0.88), (0.5 + 0.4 * vnoise(vWorldPos.xz * vec2(0.9, 0.7)) * vnoise(vWorldPos.zx * 2.7)) * smoothstep(480.0, 860.0, vWorldPos.y));
        diffuseColor.rgb = c;
        diffuseColor.a = smoothstep(0.0, 0.06, edge);
        if (vEnd < 3.9) diffuseColor.a *= smoothstep(0.7, 2.6, vEnd + (vnoise(vWorldPos.xz * 0.9) - 0.5) * 2.6 + (vnoise(vWorldPos.xz * 4.7) - 0.5) * 0.9);   // where it just stops, it wears away into the ground
        // only the paved roads are ploughed: the drives and tracks go under the snow till spring
        if (uSeason > 1.5 && vKind < 1.5) diffuseColor.a *= 1.0 - smoothstep(560.0, 860.0, vWorldPos.y);
        ${SOLID}
      `,
      normalFragment: `
        #ifdef USE_DETAIL
          normal = normalize(normal + (viewMatrix * vec4(gTrP, 0.0)).xyz);
        #endif
      `,
    });
    if (this.detail) this.roadMat.defines = { USE_DETAIL: '' };
    this.streamMat = lambert(this.atmo, { color: 0xffffff, transparent: true, depthWrite: false }, {
      ...common,
      key: 'stream', decal: true, rough: 0.3,
      pullToCamera: 0.9991,
      vertexPars: `${common.vertexPars} attribute float aKind; varying vec3 vRibN; varying float vRibW;`,
      vertexBegin: `${common.vertexBegin} vRibN = normal; vRibW = aKind;`,
      uniforms: { uRvC: { value: this.detail?.riverColor || null } },
      fragmentPars: `${common.fragmentPars} varying vec3 vRibN; varying float vRibW; uniform vec3 uAmbient; uniform sampler2D uRvC; vec3 gSky = vec3(0.0), gTo = vec3(0.0); float gCut = 0.0, gGlit = 0.0;\n${MIRROR_GLSL}`,
      colorFragment: /* glsl */ `
        vec2 q = vec2((vRib.x - 0.5) * vRibW, vRib.y);     // metres: across, along the current
        float t = uTime, camD = length(vWorldPos - cameraPosition), near = 1.0 - smoothstep(40.0, 200.0, camD);
        float grade = clamp((1.0 - normalize(vRibN).y) * 9.0, 0.0, 1.0);
        // the channel narrows, widens and swings from bank to bank
        float hw = vRibW * ${(0.5 / 1.9).toFixed(4)} * (0.62 + 0.75 * vnoise(vec2(q.y * 0.21, 3.0)));
        float mid_ = (vnoise(vec2(q.y * 0.13, 11.0)) - 0.5) * vRibW * 0.3;
        float rag = (vnoise(vWorldPos.xz * 1.7) - 0.5) * 0.5 + (vnoise(vWorldPos.xz * 5.3) - 0.5) * 0.22 + (vnoise(vWorldPos.xz * 15.0) - 0.5) * 0.09 * near;
        float ed = hw - abs(q.x - mid_) + rag;              // metres in from the waterline (negative: on the bank)
        float dep = smoothstep(0.0, 0.75 + 0.12 * vRibW, ed) * mix(0.42, 0.16, grade);
        // ripples: long ones that ride the current, a fine chop where it hurries
        float sp = 0.9 + 1.5 * grade;
        vec2 a1 = vec2(q.x * 2.2, q.y * 0.9 - t * sp), a2 = vec2(q.x * 5.5 + 7.0, q.y * 2.3 - t * sp * 1.9), a3 = vec2(q.x * 14.0, q.y * 6.0 - t * sp * 3.6);
        float n1 = vnoise(a1), n2 = vnoise(a2), n3 = vnoise(a3);
        vec2 rip = vec2(vnoise(a1 + vec2(0.35, 0.0)) - n1, vnoise(a1 + vec2(0.0, 0.35)) - n1) * 0.32
          + vec2(vnoise(a2 + vec2(0.35, 0.0)) - n2, vnoise(a2 + vec2(0.0, 0.35)) - n2) * (0.2 + 0.3 * grade)
          + vec2(vnoise(a3 + vec2(0.35, 0.0)) - n3, vnoise(a3 + vec2(0.0, 0.35)) - n3) * 0.22 * (1.0 - smoothstep(4.0, 22.0, camD));
        // the bed: river gravel, bent by the ripples above it, sunlight netted across it
        vec2 bq = vWorldPos.xz / 1.6 + rip * dep * 0.55;
        vec3 bed = texture2D(uRvC, bq).rgb * 0.82 + texture2D(uRvC, bq * 0.37 + 0.4).rgb * 0.18;
        bed = mix(vec3(dot(bed, vec3(0.333))), bed, 0.8);
        bed *= 0.45 + 0.9 * smoothstep(0.05, 0.3, bed.g);
        float net = 1.0 - abs(vnoise(vWorldPos.xz * 4.2 + vec2(t * 0.5, -t * 0.35) + rip * 2.0) + vnoise(vWorldPos.xz * 4.9 - vec2(t * 0.42, t * 0.3)) - 1.0);
        vec3 wet = bed * mix(0.72, 0.36, smoothstep(-0.42, 0.02, ed));
        vec3 c = bed * 0.44 * (0.72 + 0.75 * pow(net, 7.0) * near) * exp(-dep * vec3(3.0, 1.7, 2.3)) + vec3(0.006, 0.0125, 0.0105) * smoothstep(0.05, 0.4, dep);
        // broken water: below each stone, along the edge of the stones, and wherever it steepens
        // a net of fine threads drawn out by the current, filled in with bubbles where it is roughest
        vec2 fq = vec2(q.x + (n1 - 0.5) * 0.35, q.y - t * sp * 0.8);
        float th1 = 1.0 - abs(vnoise(fq * vec2(5.0, 1.9)) + vnoise(fq * vec2(6.1, 2.3) + 19.0) - 1.0), th2 = 1.0 - abs(vnoise(fq * vec2(13.0, 5.2) + 5.0) + vnoise(fq * vec2(15.0, 6.1) + 41.0) - 1.0);
        float bub = vnoise(fq * vec2(34.0, 22.0)) * 0.6 + vnoise(fq * vec2(71.0, 48.0)) * 0.4;
        float lace = pow(th1, 5.0) * 0.6 + pow(th2, 4.0) * 0.4;
        // (riffles stay where the stones are; only the threads in them run)
        float riff = smoothstep(0.5, 0.85, vnoise(vec2(q.x * 1.3 + 5.0, q.y * 0.42 + 40.0)) * 0.7 + vnoise(vec2(q.x * 3.1, q.y * 1.4 + 9.0)) * 0.3 + grade * 0.3), rim = smoothstep(0.14, 0.02, ed) * 0.45;
        float white = max(riff * (0.6 + 0.4 * grade), rim);
        float foam = white * smoothstep(0.3, 0.8, lace * (0.45 + 0.9 * mix(0.5, bub, near)) + white * 0.2 * bub) * smoothstep(0.0, 0.05, ed);
        vec3 V = normalize(cameraPosition - vWorldPos), N = normalize(normalize(vRibN) + vec3(rip.x, 0.0, rip.y) * near);
        float fr = 0.02 + 0.98 * pow(1.0 - max(dot(V, N), 0.0), 5.0);
        vec3 Rf = reflect(-V, N);
        // in the forest a stream mirrors its dark banks; only what looks steeply up finds the sky
        float hi_ = smoothstep(1450.0, 1650.0, vWorldPos.y), wood = 1.0 - smoothstep(mix(0.26, 0.05, hi_), mix(0.85, 0.36, hi_), Rf.y + 0.12 * (n1 - 0.5));
        gSky = mix(skyMirror(vec3(Rf.x, abs(Rf.y), Rf.z), 0.1), uAmbient * mix(vec3(0.035, 0.05, 0.032), vec3(0.06, 0.058, 0.05), hi_), wood * 0.9);
        gSky = mix(gSky, vec3(dot(gSky, vec3(0.3, 0.55, 0.15))), mix(0.65, 0.35, hi_));
        gTo = Rf; gCut = fr * 0.8;
        gGlit = pow(max(dot(Rf, uSunDir), 0.0), 700.0) * (0.02 + fr) * 90.0 * near;     // the sun on the ripples
        // down a rock step it is no longer a stream but a few white threads
        float step_ = smoothstep(0.86, 0.7, normalize(vRibN).y);
        float thr_ = smoothstep(0.42, 0.72, vnoise(vec2(q.x * 4.0 + 3.0 * vnoise(vec2(q.y * 0.35, 4.0)), q.y * 0.45 - t * 2.4)) * 0.6 + vnoise(vec2(q.x * 11.0, q.y * 1.2 - t * 4.5)) * 0.4);
        foam = mix(foam, thr_, step_);
        c = mix(c, vec3(0.62, 0.65, 0.65), foam * 0.86);
        float water = smoothstep(-0.015, 0.03, ed);
        gCut *= water * (1.0 - foam) * (1.0 - 0.85 * step_); gGlit *= water * (1.0 - foam); gSheen = 1.0 - water;
        c = mix(wet, c, water);
        // the margin: washed gravel thinning out into the turf
        float bank = smoothstep(-0.62, -0.12, ed + (vnoise(vWorldPos.xz * 3.1) - 0.5) * 0.5) * smoothstep(0.0, 0.07, min(vRib.x, 1.0 - vRib.x));
        diffuseColor.rgb = c;
        diffuseColor.a = max(bank * 0.94, water) * mix(1.0, 0.12 + 0.88 * thr_, step_);
        if (uSeason > 1.5) diffuseColor.a *= mix(1.0, smoothstep(0.02, 0.12, ed), smoothstep(480.0, 860.0, vWorldPos.y));   // snow to the water's edge
        ${THIN}
      `,
      lightsEnd: `{
        vec4 met_ = gCut > 0.004 ? screenMirror(vWorldPos, gTo) : vec4(0.0);
        reflectedLight.indirectSpecular += mix(gSky, met_.rgb, met_.a) * gCut;
        reflectedLight.directSpecular += directionalLights[0].color * (gGlit * min(sunSeen, 1.0) * sunThru_);
      }`,
    });
  }

  /** Nearest trail/road (type filter optional) within maxD. */
  nearest(x, z, maxD = 20, types = null) {
    const a = this.parts, c = this.cell(Math.floor(x / GRID), Math.floor(z / GRID));
    if (c < 0) return null;
    let best = null, bd = maxD;
    for (let i = this.cells[c], e = this.cells[c + 1]; i < e; i += 2) {
      const ln = this.lines[a[i]];
      if (types && !(typeof types === 'function' ? types(ln) : types.includes(ln.type))) continue;
      const p = ln.pts, s = a[i + 1] * 2;
      const d = segDist(x, z, p[s], p[s + 1], p[s + 2], p[s + 3]) - ln.w / 2;
      if (d < bd) { bd = d; best = ln; }
    }
    return best ? { line: best, dist: Math.max(0, bd) } : null;
  }

  /** What feet stand on where the ground is at y: the trail or road drawn over it, if there is one. */
  surfaceAt(x, z, y) {
    const a = this.parts, c = lite.on ? -1 : this.cell(Math.floor(x / GRID), Math.floor(z / GRID)), hf = this.hf;   // (without a graphics card they are painted on the ground)
    if (c < 0) return y;
    let top = y;
    for (let i = this.cells[c], e = this.cells[c + 1]; i < e; i += 2) {
      const ln = this.lines[a[i]], p = ln.pts, s = a[i + 1] * 2, hw = ln.w / 2;
      if (ln.type === 'stream' || (ln.type === 'road' && ln.kind < 1.5 && y > 700 && this.atmo.season === 'winter')) continue;
      const ax = p[s], az = p[s + 1], ex = p[s + 2] - ax, ez = p[s + 3] - az, l = Math.hypot(ex, ez) || 1, tx = ex / l, tz = ez / l;
      const t = Math.max(0, Math.min(l, (x - ax) * tx + (z - az) * tz)), cx = ax + tx * t, cz = az + tz * t, edge = hw - Math.hypot(x - cx, z - cz);
      if (edge <= 0) continue;
      const lx = cx - tz * hw, lz = cz + tx * hw, rx = cx + tz * hw, rz = cz - tx * hw, road = ln.type === 'road';
      if (road && hf.baseHeightAt(cx, cz) - hf.heightAt(cx, cz) > 2) continue;   // (a bridge has its own deck)
      const [hl, hr] = road ? graded(hf, cx, cz, lx, lz, rx, rz) : [hf.heightAt(lx, lz), hf.heightAt(rx, rz)];
      const u = Math.max(0, Math.min(1, 0.5 + ((x - cx) * tz - (z - cz) * tx) / ln.w)), k = Math.min(1, edge / (road ? 0.45 : ln.w * 0.25));
      const tip = road ? 1 : Math.min(1, (s ? 9 : t) / 2.5, (s + 4 < p.length ? 9 : l - t) / 2.5);   // (a trail's ends lie on the ground)
      top = Math.max(top, y + (hl + (hr - hl) * u + LIFT * tip - y) * k);
    }
    return Math.min(top, y + 0.7);
  }

  /** Distance to the nearest trail/road/stream edge (for vegetation placement). */
  clearance(x, z) {
    const r = this.nearest(x, z, 12);
    return r ? r.dist : 12;
  }

  update(focus, radius = 2) {
    const cx = Math.floor(focus.x / CHUNK), cz = Math.floor(focus.z / CHUNK);
    if (this.at !== cx * 1e4 + cz || this.reach !== radius) {
      this.at = cx * 1e4 + cz;
      this.reach = radius;
      this.queue.length = 0;
      for (let dz = -radius; dz <= radius; dz++) for (let dx = -radius; dx <= radius; dx++) {
        const k = key(cx + dx, cz + dz);
        if (!this.chunks.has(k) && this.chunkSegs.has(k)) this.queue.push([Math.hypot(dx, dz), k]);
      }
      this.queue.sort((p, q) => q[0] - p[0]);   // closest last: taken first
    }
    while ((this.job || this.queue.length) && work.more()) {
      if (!this.job) {
        const k = this.queue.pop()[1];
        if (this.chunks.has(k)) continue;
        this.job = { k, it: this._buildChunk(k) };
      }
      const r = this.job.it.next();
      if (r.done) { this.group.add(r.value); this.chunks.set(this.job.k, r.value); this.job = null; this.seen = null; }
    }
    // what shows depends only on where the hiker is, so look again every couple of steps
    const seen = this.seen;
    if (seen && seen.season === this.atmo.season && Math.hypot(seen.x - focus.x, seen.y - focus.y, seen.z - focus.z) < 1.5) return;
    this.seen = { x: focus.x, y: focus.y, z: focus.z, season: this.atmo.season };
    // edge stones, posts and ropes are sub-pixel beyond the neighbouring chunks
    const fx = focus.x / CHUNK - 0.5, fz = focus.z / CHUNK - 0.5;
    for (const [k, grp] of this.chunks) {
      const [x, z] = k.split(',').map(Number);
      const near = Math.max(Math.abs(x - fx), Math.abs(z - fz)) < 1.3;
      for (const o of grp.children) {
        if (!o.userData.detail) continue;
        const t = o.userData.tile;
        // the winter snowpack lies metres deep over the edging stones and the rope fences
        const away = t ? Math.max(0, Math.hypot(t.x - focus.x, t.z - focus.z) - STONE_TILE * 0.71) : 0;
        o.visible = near && !((t || o.userData.fence) && this.atmo.season === 'winter' && focus.y > 800) && away < STONE_R;
        // they are stored largest first, so the small ones drop out as the tile recedes
        if (t && o.visible) { const s = t.sizes, least = away * STONE_PX; let n = s.length; if (s[n - 1] < least) { let lo = 0; while (lo < n) { const m = (lo + n) >> 1; if (s[m] >= least) lo = m + 1; else n = m; } } o.count = n; if (!n) o.visible = false; }
      }
      if (Math.max(Math.abs(x - cx), Math.abs(z - cz)) > radius + 1) {
        grp.traverse((o) => o.geometry && o.geometry.dispose());
        this.group.remove(grp);
        this.chunks.delete(k);
      }
    }
  }

  /** Trails, roads and creeks of one chunk; yields between lines. */
  * _buildChunk(k) {
    const grp = new THREE.Group();
    const segs = this.chunkSegs.get(k);
    const buckets = { trail: new RibbonBuilder(), road: new RibbonBuilder(), stream: new RibbonBuilder() };
    // a trail stops at the road's edge and carries on across it
    buckets.trail.skip = (x, z) => !!this.nearest(x, z, 0.3, ['road']);
    // and a gravel spur at the asphalt
    const paved = (l) => l.type === 'road' && l.kind > 1.5;
    buckets.road.skip = (x, z, kind) => kind < 1.5 && !!this.nearest(x, z, -0.7, paved);
    const edges = { stones: [], posts: [], rope: [] };
    for (let q = 0; q < segs.length; q += 3) {
      const ln = this.lines[segs[q]];
      const flush = () => {
        const s0 = segs[q + 1], s1 = segs[q + 2] + 1;
        const pts = ln.pts.subarray(s0 * 2, s1 * 2 + 2);
        if (ln.type === 'stream' && this.exclude.length) {
          // split around waterfall set pieces
          let cur = [];
          const emit = () => { if (cur.length >= 4) buckets.stream.add(Float32Array.from(cur), ln.w, this.hf, ln.w, 'stream'); cur = []; };
          for (let i = 0; i < pts.length - 2; i += 2) {
            const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3], L = Math.hypot(bx - ax, bz - az);
            // only the pieces near a set piece need cutting finely
            const close = this.exclude.some((e) => Math.hypot((ax + bx) / 2 - e.x, (az + bz) / 2 - e.z) < e.r + L / 2);
            const n = close ? Math.max(1, Math.ceil(L / 1.5)) : 1;
            for (let j = 0; j < n + (i === pts.length - 4 ? 1 : 0); j++) {
              const x = ax + (bx - ax) * j / n, z = az + (bz - az) * j / n;
              if (close && this.exclude.some((e) => Math.hypot(x - e.x, z - e.z) < e.r)) emit();
              else cur.push(x, z);
            }
          }
          emit();
          this._bedStones(pts, ln, edges);
          return;
        }
        if (ln.type === 'stream') this._bedStones(pts, ln, edges);
        const last = ln.pts.length / 2 - 1, open = (i) => ln.type !== 'stream' && !this.nearest(ln.pts[i * 2], ln.pts[i * 2 + 1], 1.5, (l) => l !== ln && l.type !== 'stream');
        buckets[ln.type].add(pts, ln.w, this.hf, ln.type === 'road' ? ln.kind : ln.type === 'stream' ? ln.w : ln.paved ? 3 : 0, ln.type, [s0 === 0 && open(0), s1 === last && open(last)], [s0 === 0, s1 === last]);
        if (ln.type === 'trail') this._edges(pts, ln, edges);
      };
      flush();
      yield;
    }
    const mats = { trail: this.trailMat, road: this.roadMat, stream: this.streamMat };
    const order = { stream: 1, road: 2, trail: 3 };
    for (const t of Object.keys(buckets)) {
      const g = buckets[t].build();
      yield;
      if (!g) continue;
      const m = new THREE.Mesh(g, mats[t]);
      m.renderOrder = order[t];
      m.receiveShadow = true;
      grp.add(m);
    }
    // edge stones, posts and rope lines
    if (edges.stones.length && this.stoneParts) {
      // one instanced mesh per rock shape and tile (three shapes to a tile), each stone picking a
      // shape by its random; tiles away from the hiker are switched off, since
      // a hand-sized stone is sub-pixel a couple of hundred metres out
      const parts = this.stoneParts, n = edges.stones.length / 6;
      const buckets = new Map();
      for (let i = 0; i < n; i++) {
        const tx = Math.floor(edges.stones[i * 6] / STONE_TILE), tz = Math.floor(edges.stones[i * 6 + 2] / STONE_TILE);
        const pi = (hash2(tx, tz) + (Math.floor(edges.stones[i * 6 + 5] * 997) % 3) * 5) % parts.length;
        const key = `${pi},${tx},${tz}`;
        let b = buckets.get(key);
        if (!b) buckets.set(key, (b = []));
        b.push(i);
      }
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
      let made = 0;
      for (const [key, list] of buckets) {
        const [pi, tx, tz] = key.split(',').map(Number);
        const p = parts[pi];
        list.sort((a, b) => edges.stones[b * 6 + 3] - edges.stones[a * 6 + 3]);
        const im = new THREE.InstancedMesh(p.lods[2] || p.lods[1], this.stoneMat, list.length);
        list.forEach((i, j) => {
          const o = i * 6, sc = edges.stones[o + 3];
          const k = (2.2 * sc) / Math.max(p.size[0], p.size[2]);
          q.setFromAxisAngle(_up, edges.stones[o + 4]);
          m4.compose(_v.set(edges.stones[o], edges.stones[o + 1] - p.size[1] * k * 0.1, edges.stones[o + 2]), q, _s.set(k, k * 0.8, k));
          im.setMatrixAt(j, m4);
          const g = 0.8 + edges.stones[o + 5] * 0.3;
          im.setColorAt(j, c.setRGB(g, g, g * 0.97));
        });
        // small enough that their shadows aren't worth a second pass
        im.castShadow = false;
        im.receiveShadow = true;
        im.computeBoundingSphere();
        im.userData.detail = true;
        im.userData.tile = { x: (tx + 0.5) * STONE_TILE, z: (tz + 0.5) * STONE_TILE, sizes: list.map((i) => edges.stones[i * 6 + 3]) };
        grp.add(im);
        if (++made % 6 === 0) yield;
      }
    } else if (edges.stones.length) {
      const n = edges.stones.length / 6;
      const im = new THREE.InstancedMesh(this.stoneGeo, this.edgeMat, n);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const o = i * 6, sc = edges.stones[o + 3];
        q.setFromAxisAngle(_up, edges.stones[o + 4]);
        m4.compose(_v.set(edges.stones[o], edges.stones[o + 1], edges.stones[o + 2]), q, _s.set(sc, sc * 0.6, sc));
        im.setMatrixAt(i, m4);
        const g = 0.3 + edges.stones[o + 5] * 0.22;
        im.setColorAt(i, c.setRGB(g, g * 0.95, g * 0.88));
      }
      im.castShadow = im.receiveShadow = true;
      im.computeBoundingSphere();
      im.userData.detail = true;
      grp.add(im);
    }
    if (edges.posts.length) {
      const n = edges.posts.length / 3;
      const im = new THREE.InstancedMesh(this.postGeo || (this.postGeo = new THREE.CylinderGeometry(0.05, 0.06, 1, 6).translate(0, 0.5, 0)), this.postMat, n);
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < n; i++) {
        m4.makeTranslation(edges.posts[i * 3], edges.posts[i * 3 + 1], edges.posts[i * 3 + 2]);
        im.setMatrixAt(i, m4);
      }
      im.castShadow = true;
      im.computeBoundingSphere();
      im.userData.detail = im.userData.fence = true;
      grp.add(im);
      const rope = new THREE.Mesh(ropeGeometry(edges.rope), this.ropeMat);
      rope.userData.detail = rope.userData.fence = true;
      grp.add(rope);
    }
    return grp;
  }

  /** Cobbles and small boulders along a creek: most on its margins, some standing in the water. */
  _bedStones(pts, ln, out) {
    const hf = this.hf, rnd = mulberry32(hash2(Math.round(pts[0]) + 7, Math.round(pts[1])));
    for (let i = 0; i < pts.length - 2; i += 2) {
      const dx = pts[i + 2] - pts[i], dz = pts[i + 3] - pts[i + 1], L = Math.hypot(dx, dz);
      for (let d = 0; d < L; d += 0.4) {
        if (rnd() > 0.7) continue;
        // they gather in bars
        if (Math.sin((pts[i] + dx * d / L) * 0.5) * Math.sin((pts[i + 1] + dz * d / L) * 0.37 + 1) < -0.15 && rnd() > 0.3) continue;
        const side = rnd() < 0.5 ? -1 : 1, off = side * ln.w * (0.1 + 0.62 * Math.sqrt(rnd()));
        const x = pts[i] + dx * d / L - dz / L * off, z = pts[i + 1] + dz * d / L + dx / L * off;
        if (this.exclude.some((e) => Math.hypot(x - e.x, z - e.z) < e.r) || hf.bridges?.deckAt(x, z, 0.3) != null) continue;
        const sc = 0.055 + 0.34 * rnd() ** 5, turn = rnd() * 6.28, tone = rnd();
        if (this.nearest(x, z, 0.4, ['road'])) continue;
        out.stones.push(x, hf.heightAt(x, z) + 0.14 - sc * 0.2, z, sc, turn, tone);
      }
    }
  }

  /** Rocks lining the tread; paved trails also get the Paradise post-and-rope lines. */
  _edges(pts, ln, out) {
    const hf = this.hf;
    const rnd = mulberry32(hash2(Math.round(pts[0]), Math.round(pts[1])));
    const step = ln.paved ? 0.9 : 2.2;
    let carry = 0, sincePost = 0, prevPost = [null, null];
    const crossing = (l) => l !== ln && l.type !== 'stream';
    for (let i = 0; i < pts.length / 2 - 1; i++) {
      const x0 = pts[i * 2], z0 = pts[i * 2 + 1], x1 = pts[i * 2 + 2], z1 = pts[i * 2 + 3];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 1e-3) continue;
      const tx = (x1 - x0) / L, tz = (z1 - z0) / L;
      for (let d = carry; d < L; d += step) {
        const x = x0 + tx * d, z = z0 + tz * d;
        if (hf.bridges?.deckAt(x, z, 1) != null) { prevPost = [null, null]; continue; }
        for (const side of [-1, 1]) {
          if (!ln.paved && rnd() > 0.45) continue;
          const off = ln.w / 2 + 0.12 + rnd() * (ln.paved ? 0.15 : 0.6);
          const sx = x - tz * off * side, sz = z + tx * off * side;
          const sc = ln.paved ? 0.18 + rnd() * 0.14 : 0.12 + rnd() * 0.3, turn = rnd() * 6.28, tone = rnd();
          if (this.nearest(sx, sz, 0.4, crossing)) continue;   // none on the road it crosses, or on another trail's tread
          out.stones.push(sx, hf.heightAt(sx, sz) - sc * 0.15, sz, sc, turn, tone);
        }
        sincePost += step;
        if (ln.paved && sincePost > 7) {
          sincePost = 0;
          for (const side of [-1, 1]) {
            const off = ln.w / 2 + 0.6;
            const px = x - tz * off * side, pz = z + tx * off * side, py = hf.heightAt(px, pz) - 0.1;
            const k = side < 0 ? 0 : 1, prev = prevPost[k], other = (l) => l !== ln && l.type !== 'stream';
            // where another path comes in the rope stops and lets it through
            if (this.nearest(px, pz, 0.6, other)) { prevPost[k] = null; continue; }
            out.posts.push(px, py, pz);
            if (prev && !this.nearest((px + prev[0]) / 2, (pz + prev[2]) / 2, 1.5, other) && Math.hypot(prev[0] - px, prev[2] - pz) < 12) {
              // rope sagging between posts
              const N = 5;
              for (let j = 0; j < N; j++) {
                const t0 = j / N, t1 = (j + 1) / N;
                const y = (t) => prev[1] + 0.85 + (py + 0.85 - prev[1] - 0.85) * t - Math.sin(t * Math.PI) * 0.18;
                out.rope.push(prev[0] + (px - prev[0]) * t0, y(t0), prev[2] + (pz - prev[2]) * t0,
                  prev[0] + (px - prev[0]) * t1, y(t1), prev[2] + (pz - prev[2]) * t1);
              }
            }
            prevPost[k] = [px, py, pz];
          }
        }
      }
      carry = (carry + Math.ceil((L - carry) / step) * step) - L;
    }
  }
}

const _up = new THREE.Vector3(0, 1, 0), _v = new THREE.Vector3(), _s = new THREE.Vector3();

function segDist(px, pz, x0, z0, x1, z1) {
  const dx = x1 - x0, dz = z1 - z0;
  const l2 = dx * dx + dz * dz || 1e-6;
  let t = ((px - x0) * dx + (pz - z0) * dz) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = x0 + dx * t - px, ez = z0 + dz * t - pz;
  return Math.sqrt(ex * ex + ez * ez);
}

const _n = new THREE.Vector3();

// a stream's ribbon carries its gravel margins as well as the water
const BANKS = 1.9;

// how far trails and roads lie over the surveyed ground, clear of the bumps the terrain's own triangles make
const LIFT = 0.12;

/** A road's two edges: graded nearly level, on fill where a gorge has been cut under it, and never under the bank. */
function graded(hf, x, z, lx, lz, rx, rz) {
  const hl = hf.baseHeightAt(lx, lz), hr = hf.baseHeightAt(rx, rz), m = (hl + hr + 2 * hf.baseHeightAt(x, z)) / 4;
  // (a taller bank is a cutting: following it up would tip the road over)
  const lip = (h) => (h > m && h - m < 0.9 ? h : m);
  return [lip(hl), lip(hr)];
}

class RibbonBuilder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.rib = [];
    this.kind = [];
    this.end = [];
    this.idx = [];
  }

  /** `loose`: does the line stop in the open at its start, at its end? `tips`: does it start or end here at all (not just this chunk's piece of it)? */
  add(pts, width, hf, kind, type, loose = [false, false], tips = [false, false]) {
    const step = type === 'road' ? (kind > 1.5 ? 4 : 1.3) : type === 'stream' ? 1.4 : 2.5;
    if (type === 'stream') { width *= BANKS; kind = width; }
    // resample the polyline
    const rs = [];
    for (let i = 0; i < pts.length / 2 - 1; i++) {
      const x0 = pts[i * 2], z0 = pts[i * 2 + 1], x1 = pts[i * 2 + 2], z1 = pts[i * 2 + 3];
      const L = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(1, Math.ceil(L / step));
      for (let j = 0; j < n; j++) rs.push(x0 + (x1 - x0) * j / n, z0 + (z1 - z0) * j / n);
    }
    rs.push(pts[pts.length - 2], pts[pts.length - 1]);
    if (type === 'stream') {
      // the mapped line is a handful of straight pieces; water never runs straight. Bends come from
      // noise in the world, so neighbouring pieces agree, and die out at the ends
      const src = rs.slice(), n = rs.length / 2;
      for (let i = 1; i < n - 1; i++) {
        const tx = src[i * 2 + 2] - src[i * 2 - 2], tz = src[i * 2 + 3] - src[i * 2 - 1], l = Math.hypot(tx, tz) || 1;
        const f = Math.min(1, i / 5, (n - 1 - i) / 5), x = src[i * 2], z = src[i * 2 + 1];
        const o = f * (Math.sin(x * 0.31 + Math.sin(z * 0.17) * 2) * 0.55 + Math.sin(z * 0.43 + x * 0.12 + 1.3) * 0.5);
        rs[i * 2] -= tz / l * o; rs[i * 2 + 1] += tx / l * o;
      }
    }
    const count = rs.length / 2;
    if (count < 2) return;
    const base = this.pos.length / 3;
    let along = 0;
    const lift = type === 'stream' ? 0.15 : LIFT, C = type === 'stream' ? 2 : 4;   // (points across)
    for (let i = 0; i < count; i++) {
      const ip = Math.max(i - 1, 0), inx = Math.min(i + 1, count - 1);
      let tx = rs[inx * 2] - rs[ip * 2], tz = rs[inx * 2 + 1] - rs[ip * 2 + 1];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      const x = rs[i * 2], z = rs[i * 2 + 1];
      if (i > 0) along += Math.hypot(x - rs[i * 2 - 2], z - rs[i * 2 - 1]);
      const hw = width / 2;
      const lx = x - tz * hw, lz = z + tx * hw, rx = x + tz * hw, rz = z - tx * hw;
      let hl = hf.heightAt(lx, lz), hr = hf.heightAt(rx, rz);
      if (type === 'stream') { const hc = hf.heightAt(x, z); hl = Math.min(hl, hc + 0.3); hr = Math.min(hr, hc + 0.3); }
      if (type === 'road') [hl, hr] = graded(hf, x, z, lx, lz, rx, rz);
      hf.normalAt(x, z, _n);
      const put = (u, y) => { this.pos.push(lx + (rx - lx) * u, y, lz + (rz - lz) * u); this.nrm.push(_n.x, _n.y, _n.z); this.rib.push(u, along); this.kind.push(kind); this.end.push(along); };
      if (C === 2) { put(0, hl + lift); put(1, hr + lift); }
      else {   // its shoulders come down to the ground (see surfaceAt)
        const q = type === 'road' ? 0.45 / width : 0.25, up = type === 'trail' && ((!i && tips[0]) || (i === count - 1 && tips[1])) ? 0 : lift;
        put(0, hf.heightAt(lx, lz) - 0.04); put(q, hl + (hr - hl) * q + up); put(1 - q, hr + (hl - hr) * q + up); put(1, hf.heightAt(rx, rz) - 0.04);
      }
      // no trail is painted down a cliff
      const nx_ = rs[inx * 2], nz_ = rs[inx * 2 + 1], cliff = type !== 'stream' && i < count - 1 && Math.abs(hf.heightAt(nx_, nz_) - hf.heightAt(x, z)) > 1.1 * Math.hypot(nx_ - x, nz_ - z);
      // nor one along a river bed under its bridge
      const mx = (x + nx_) / 2, mz = (z + nz_) / 2;
      const under = type === 'trail' ? hf.bridges?.deckAt(mx, mz, 1) != null
        // over a gorge the stone bridge has its own roadway
        : type === 'road' && hf.baseHeightAt(mx, mz) - hf.heightAt(mx, mz) > 2;
      if (i < count - 1 && !cliff && !under && !this.skip?.((x + nx_) / 2, (z + nz_) / 2, kind)) {
        for (let j = 0; j < C - 1; j++) { const a = base + i * C + j; this.idx.push(a, a + C, a + 1, a + 1, a + C, a + C + 1); }
      }
    }
    // metres from an open end, up to four
    for (let v = base; v < base + count * C; v++) this.end[v] = Math.min(4, loose[0] ? this.end[v] : 4, loose[1] ? along - this.end[v] : 4);
  }

  build() {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('aRib', new THREE.Float32BufferAttribute(this.rib, 2));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.kind, 1));
    g.setAttribute('aEnd', new THREE.Float32BufferAttribute(this.end, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
