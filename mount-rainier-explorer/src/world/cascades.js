import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lambert } from './materials.js';
import { mosaicTexture } from './mosaic.js';
import { mulberry32, hash2, smoothstep, clamp, fbm, valueNoise } from '../core/noise.js';

/*
 * Waterfall set pieces. The 20 m elevation grid smears a 20–100 m cliff into a
 * gentle slope, so each named fall replaces a patch of the terrain about 100 m
 * across with half-metre geometry:
 *   1. a gorge cut back to the lip along the real creek line: a stepped
 *      headwall and ragged side walls (heightfield.patches makes the same shape
 *      solid for the hiker, the plants and the camera),
 *   2. the wall broken into jointed andesite blocks and drawn with the
 *      terrain's own material, so rock, moss, scree and meadow run on across
 *      the patch's edge without a seam,
 *   3. thin strands of water traced down that surface, which braid, split
 *      round the blocks and land in a plunge pool,
 *   4. a footbridge wherever a trail crosses the creek just above the lip.
 */

const _c = new THREE.Color();
const NEAR = 1500, DROP_AT = 2400;
const mix = (a, b, t) => a + (b - a) * t;
const h3 = (x, y, z) => hash2(hash2(x, y) & 0x7fffffff, z) / 4294967296;
// softened minimum, so side walls run round into the headwall
const smin = (a, b, k) => { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return mix(b, a, h) - k * h * (1 - h); };

/** Points round a scanned slab's outline (it is 12.5 x 9.5 units, face towards +z). */
const SLAB_RIM = [[-5, -1], [-4.6, 3], [-2, 4], [1.5, 4.1], [4.6, 3], [5, -1]];

/** Drop the torn fringe of a scan: slivers, edge-on tails and crumbs that hang off the main sheet. */
function trimScan(g) {
  if (g.userData.trimmed) return g.userData.trimmed;
  const P = g.attributes.position, I = g.index, n = I.count / 3, keep = new Uint8Array(n), weld = new Map(), id = new Int32Array(P.count), par = [];
  for (let i = 0; i < P.count; i++) {
    const key = `${P.getX(i).toFixed(2)},${P.getY(i).toFixed(2)},${P.getZ(i).toFixed(2)}`;
    if (!weld.has(key)) { weld.set(key, par.length); par.push(par.length); }
    id[i] = weld.get(key);
  }
  const find = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3();
  for (let t = 0; t < n; t++) {
    const [a, b, c] = [I.getX(t * 3), I.getX(t * 3 + 1), I.getX(t * 3 + 2)];
    A.fromBufferAttribute(P, a); B.fromBufferAttribute(P, b); C.fromBufferAttribute(P, c);
    const m = Math.max(A.distanceTo(B), B.distanceTo(C), C.distanceTo(A));
    N.subVectors(B, A).cross(C.clone().sub(A)); const ar = N.length() / 2; N.normalize();
    const cx = (A.x + B.x + C.x) / 3, cy = (A.y + B.y + C.y) / 3, rim = Math.max(Math.abs(cx) / 6.2, Math.abs(cy) / 4.7);
    if (m * m / (ar + 1e-9) > 16 && m > 0.6) continue;
    if (rim > 0.8 && (N.z < 0.12 || m > 1.6)) continue;
    keep[t] = 1;
    par[find(id[a])] = find(id[b]); par[find(id[b])] = find(id[c]);
  }
  const size = new Map();
  for (let t = 0; t < n; t++) if (keep[t]) { const q = find(id[I.getX(t * 3)]); size.set(q, (size.get(q) || 0) + 1); }
  const most = Math.max(...size.values()), out = [];
  for (let t = 0; t < n; t++) if (keep[t] && size.get(find(id[I.getX(t * 3)])) > most * 0.2) out.push(I.getX(t * 3), I.getX(t * 3 + 1), I.getX(t * 3 + 2));
  const r = new THREE.BufferGeometry();
  for (const k in g.attributes) r.setAttribute(k, g.attributes[k]);
  r.setIndex(out);
  return (g.userData.trimmed = r);
}

export class Cascades {
  constructor(hf, paths, atmo, props = null) {
    this.hf = hf;
    this.paths = paths;
    this.atmo = atmo;
    this.props = props;
    this.terrain = null;       // set by main.js: supplies the patch material
    this.group = new THREE.Group();
    this.group.name = 'cascades';
    this.items = [];
    this.detail = 1;   // level-of-detail reach, by quality
    this.waterMat = lambert(atmo, { color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide }, {
      key: 'cascade2',
      pullToCamera: 0.9997,
      uniforms: { uMosaic: { value: mosaicTexture() } },
      vertexPars: 'attribute vec4 aFlow; varying vec4 vFlow;',
      vertexBegin: 'vFlow = aFlow;',
      fragmentPars: 'varying vec4 vFlow; uniform sampler2D uMosaic; uniform vec3 uLightColor, uAmbient; uniform float uSeason;',
      // vFlow: x across (-1..1), y seconds along, z steepness + 2 × strand number, w width in metres
      colorFragment: /* glsl */ `
        // vFlow.y is the time the water has been on its way, so the pattern stretches
        // where it runs fast and bunches up where it slows
        float x = vFlow.x * vFlow.w * 0.5, fall = vFlow.z - 2.0 * floor(vFlow.z / 2.0 + 0.1), id = floor(vFlow.z / 2.0 + 0.1) * 0.137;
        float t = vFlow.y - uTime;
        vec4 a = texture2D(uMosaic, vec2(x * 0.11 + id, t * 0.13));
        vec4 b = texture2D(uMosaic, vec2(x * 0.33 + id * 1.7, t * 0.19 + 0.17));
        vec4 c = texture2D(uMosaic, vec2(x * 1.1 + id * 2.3, t * 0.75 + 0.41));
        float n = a.r * 0.3 + b.g * 0.38 + c.b * 0.32;
        float edge = 1.0 - smoothstep(0.2, 1.0, abs(vFlow.x) + (b.r - 0.5) * 0.9);
        // threads and clots of white with the wet rock showing between them: soft where
        // the film is thin, bright only where it breaks up
        float soft = min(0.3, fwidth(x) * 0.9);
        float body = smoothstep(0.4 - soft, 0.74 + soft * 0.5, n + (edge - 0.75) * 0.3) * smoothstep(0.02, 0.45, edge);
        // falling water is spun into fibres much finer than the strand, and torn along its length
        float fib = vnoise(vec2(x * 8.0 + id * 90.0, t * 1.7)) * 0.55 + mix(0.5, vnoise(vec2(x * 21.0 + id * 50.0, t * 4.0)), 1.0 - smoothstep(0.02, 0.07, fwidth(x))) * 0.45;
        float torn = smoothstep(0.24, 0.62, texture2D(uMosaic, vec2(x * 0.2 + id * 5.1, t * 0.24 + 0.6)).b);
        body *= mix(1.0, smoothstep(0.26, 0.66, fib + 0.12) * (0.35 + 0.65 * torn), smoothstep(0.35, 0.8, fall));
        float froth = smoothstep(0.3, 0.8, c.r * 0.5 + b.a * 0.5);
        float white = body * (0.45 + 0.55 * froth) * (0.75 + 0.35 * fall);
        diffuseColor.rgb = mix(vec3(0.07, 0.08, 0.082), vec3(0.88, 0.9, 0.91), clamp(white * 1.35, 0.0, 1.0));
        diffuseColor.a = clamp(max(body * (0.5 + 0.4 * froth), edge * 0.2), 0.0, 1.0) * smoothstep(0.0, 1.0, vFlow.y);
        if (uSeason > 1.5) { diffuseColor.rgb = mix(vec3(0.6, 0.74, 0.82), vec3(0.93), n); diffuseColor.a = edge * 0.95; }`,
      // spray scatters light every way: no dark side
      lightsEnd: 'reflectedLight.directDiffuse *= 0.5; reflectedLight.indirectDiffuse += diffuseColor.rgb * (uLightColor * terrainShadowAt(vWorldPos) * 0.07 + uAmbient * 0.1);',
    });
    // the haze of broken water that hangs in front of the strands and joins them into one fall
    this.veilMat = lambert(atmo, { color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide }, {
      key: 'veil',
      uniforms: { uMosaic: { value: mosaicTexture() } },
      vertexPars: 'attribute vec4 aVeil; varying vec4 vVeil;',
      vertexBegin: 'vVeil = aVeil;',
      fragmentPars: 'varying vec4 vVeil; uniform sampler2D uMosaic; uniform vec3 uLightColor, uAmbient; uniform float uSeason;',
      // vVeil: x metres across, y seconds of fall, z how much water runs here, w 0 lip .. 1 foot
      colorFragment: /* glsl */ `
        float t = vVeil.y - uTime, x = vVeil.x;
        float wav = (texture2D(uMosaic, vec2(x * 0.05, t * 0.17)).r - 0.5) * 2.2 + (texture2D(uMosaic, vec2(x * 0.21 + 0.4, t * 0.5)).g - 0.5) * 0.7;
        float a1 = texture2D(uMosaic, vec2((x + wav) * 0.085, t * 0.16)).g, a2 = texture2D(uMosaic, vec2((x + wav) * 0.31 + 0.3, t * 0.33 + 0.2)).b, a3 = vnoise(vec2((x + wav * 0.4) * 5.0 + 7.0, t * 1.5)), a4 = mix(0.5, vnoise(vec2((x + wav * 0.2) * 14.0, t * 3.1)), 1.0 - smoothstep(0.03, 0.1, fwidth(x)));
        float n = a1 * 0.52 + a2 * 0.28 + a3 * 0.12 + a4 * 0.08;
        diffuseColor.rgb = vec3(0.8, 0.83, 0.85) * mix(0.62, 1.05, smoothstep(0.3, 0.75, a4 * 0.5 + a3 * 0.5));
        diffuseColor.a = smoothstep(0.4, 0.8, n + vVeil.z * 0.2 - 0.08 + 0.14 * vVeil.w * vVeil.w) * smoothstep(0.02, 0.5, vVeil.z) * mix(0.6, 0.92, vVeil.w) * step(uSeason, 1.5);`,
      lightsEnd: 'reflectedLight.directDiffuse *= 0.6; reflectedLight.indirectDiffuse += diffuseColor.rgb * (uLightColor * terrainShadowAt(vWorldPos) * 0.07 + uAmbient * 0.1);',
    });
    this.poolMat = lambert(atmo, { color: 0xffffff, transparent: true, depthWrite: false }, {
      key: 'pool2',
      pullToCamera: 0.9997,
      uniforms: { uMosaic: { value: mosaicTexture() } },
      vertexPars: 'attribute vec2 aPool; varying vec2 vPool;',
      vertexBegin: 'vPool = aPool;',
      fragmentPars: 'varying vec2 vPool; uniform sampler2D uMosaic; uniform vec3 uLightColor, uAmbient; float gFoam = 0.0;',
      // vPool: x = 0 centre .. 1 rim, y = metres from the foot of the fall
      colorFragment: /* glsl */ `
        vec2 q = vWorldPos.xz;
        float r = texture2D(uMosaic, q / 7.0 + vec2(uTime * 0.021, uTime * 0.013)).r * 0.4 + texture2D(uMosaic, q / 2.3 - vec2(uTime * 0.05, uTime * 0.034)).g * 0.35 + texture2D(uMosaic, q / 0.9 + vec2(uTime * 0.09, -uTime * 0.05)).b * 0.25;
        // boiling white where the water lands, thinning to drifting flecks
        float hit = exp(-max(vPool.y - 0.8, 0.0) * 0.55);
        gFoam = smoothstep(0.52, 0.8, r + 0.6 * hit - 0.1) * mix(0.45, 1.0, hit);
        // clear over the stones at the rim, bottle green over the deep middle
        float deep = 1.0 - smoothstep(0.25, 0.95, vPool.x + (r - 0.5) * 0.15);
        diffuseColor.rgb = mix(mix(vec3(0.05, 0.055, 0.04), vec3(0.012, 0.03, 0.026), deep), vec3(0.8, 0.84, 0.84), gFoam);
        diffuseColor.a = (1.0 - smoothstep(0.84, 0.98, vPool.x + (r - 0.5) * 0.24)) * mix(mix(0.35, 0.9, deep), 1.0, gFoam);`,
      lightsEnd: /* glsl */ `{
        // the gorge walls stand round it: only a steep look up finds open sky, broken by ripples
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec2 q2 = vWorldPos.xz;
        vec2 rp = (texture2D(uMosaic, q2 / 1.7 + vec2(uTime * 0.11, uTime * 0.07)).rg + texture2D(uMosaic, q2 / 0.6 - vec2(uTime * 0.13, -uTime * 0.17)).ba - 1.0) * (0.22 + 0.3 * exp(-vPool.y * 0.25));
        vec3 N2 = normalize(vec3(rp.x, 1.0, rp.y)), Rf = reflect(-V, N2);
        float fr = 0.03 + 0.9 * pow(1.0 - max(dot(V, N2), 0.0), 5.0), open = smoothstep(0.5, 0.95, Rf.y + rp.x * 0.8);
        float sh_ = terrainShadowAt(vWorldPos + vec3(0.0, 8.0, 0.0));
        vec3 wall = vec3(0.17, 0.165, 0.15) * (uAmbient * 0.35 + uLightColor * 0.06 * sh_) * (0.6 + 0.8 * vnoise(q2 * 0.9 + rp * 5.0));
        // and the white of the fall itself, drawn out toward the viewer
        wall += vec3(0.5) * exp(-vPool.y * 0.28) * (uAmbient * 0.3 + uLightColor * 0.08 * sh_);
        reflectedLight.indirectDiffuse += mix(wall, skyColor(Rf), open) * fr * (1.0 - gFoam);
      }`,
    });
    const wood = (hex) => lambert(atmo, { color: new THREE.Color(hex), flatShading: true }, { key: 'bridgewood' });
    this.deckMat = wood('#7d7163');
    this.railMat = wood('#6b5f52');
    const stone = (name, srgb) => {
      const t = new THREE.TextureLoader().load(`assets/models/tex/${name}.webp`);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    // rubble masonry, darkened by damp and moss low down and where water runs off the deck
    this.stoneMat = lambert(atmo, { map: stone('rustic_stone_wall_02_c', true), normalMap: stone('rustic_stone_wall_02_n'), normalScale: new THREE.Vector2(1.2, -1.2), vertexColors: true }, {
      key: 'bridgestone',
      fragmentPars: 'varying vec2 vBr;', vertexPars: 'attribute vec2 aBr; varying vec2 vBr;', vertexBegin: 'vBr = aBr;',
      colorFragment: `
        float st_ = vnoise(vec2(vBr.x * 1.3, vBr.y * 0.16)) * 0.6 + vnoise(vBr * 2.1) * 0.4;
        diffuseColor.rgb *= 0.62 + 0.5 * st_;
        float ms_ = smoothstep(0.52, 0.75, vnoise(vBr * 0.7 + 9.0) * 0.7 + vnoise(vBr * 3.3) * 0.3 - vBr.y * 0.02);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.085, 0.03) * (0.7 + st_), ms_ * 0.75);`,
    });
    this.asphaltMat = lambert(atmo, { color: new THREE.Color(0.075, 0.075, 0.078) }, { key: 'bridgeroad' });
  }

  /** Shape one waterfall's gorge. The mesh itself is built when the hiker comes near. */
  add(fall, trace) {
    const hf = this.hf, H = fall.drop;
    if (!trace || H < 9 || !trace.poly) return null;
    const seed = hash2(Math.round(fall.x), Math.round(fall.z));
    const rnd = mulberry32(seed);
    const base = (x, z) => hf.baseHeightAt(x, z);

    // the creek line, resampled every 2 m and smoothed; s = 0 at the lip, downstream positive
    const line = [];
    for (let i = 0; i < trace.poly.length - 1; i++) {
      const [ax, az] = trace.poly[i], [bx, bz] = trace.poly[i + 1], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 2));
      for (let k = 0; k < n; k++) line.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
    }
    if (line.length < 12) return null;
    let c0 = 0, bd = Infinity;
    line.forEach(([x, z], i) => { const d = Math.hypot(x - fall.x, z - fall.z); if (d < bd) { bd = d; c0 = i; } });
    // the steepest stretch near the mapped point is where the cliff really is
    const raw = line.slice(Math.max(0, c0 - 45), c0 + 90);
    const i0 = c0 - Math.max(0, c0 - 45);
    const C = raw.map((_, i) => {
      let x = 0, z = 0, w = 0;
      for (let k = -5; k <= 5; k++) { const q = raw[clamp(i + k, 0, raw.length - 1)], g = 6 - Math.abs(k); x += q[0] * g; z += q[1] * g; w += g; }
      return [x / w, z / w];
    });
    const S = [0];
    for (let i = 1; i < C.length; i++) S.push(S[i - 1] + Math.hypot(C[i][0] - C[i - 1][0], C[i][1] - C[i - 1][1]));
    const sLip = S[Math.min(i0, S.length - 1)];
    const project = (x, z) => {
      let b = Infinity, bi = 0;
      for (let i = 0; i < C.length; i += 3) { const ex = x - C[i][0], ez = z - C[i][1], d = ex * ex + ez * ez; if (d < b) { b = d; bi = i; } }
      let best = Infinity, s = 0, side = 1;
      for (let i = Math.max(0, bi - 4); i < Math.min(C.length - 1, bi + 4); i++) {
        const ax = C[i][0], az = C[i][1], ex = C[i + 1][0] - ax, ez = C[i + 1][1] - az, l2 = ex * ex + ez * ez || 1;
        let t = ((x - ax) * ex + (z - az) * ez) / l2;
        t = clamp(t, i === 0 ? -20 : 0, i === C.length - 2 ? 20 : 1);
        const px = x - ax - ex * t, pz = z - az - ez * t, d = Math.hypot(px, pz);
        if (d < best) { best = d; s = S[i] + t * Math.sqrt(l2); side = ex * pz - ez * px > 0 ? 1 : -1; }
      }
      return [s - sLip, best * side];
    };
    const creek = (s) => {
      const q = clamp(s + sLip, 0, S[S.length - 1]);
      let i = 1;
      while (i < S.length - 1 && S[i] < q) i++;
      const t = (q - S[i - 1]) / Math.max(1e-6, S[i] - S[i - 1]);
      return [mix(C[i - 1][0], C[i][0], t), mix(C[i - 1][1], C[i][1], t)];
    };

    const [lx, lz] = creek(0), h0 = base(lx, lz);
    const W = clamp(trace.width * 2.4 + H * 0.24, 10, 30);          // width of the headwall
    const batter = H > 60 ? 0.13 : H > 35 ? 0.17 : 0.22;             // horizontal run per metre of wall
    const bottomH = h0 - H, run0 = Math.max(2.5, H * batter);
    // the gorge runs on until the valley floor has fallen to meet it
    let exit = 118;
    for (let s = 24; s < 118; s += 4) { const [x, z] = creek(s); if (base(x, z) < bottomH + 1.5) { exit = s; break; } }
    exit = clamp(exit, 34, Math.min(118, S[S.length - 1] - sLip - 2));
    const floorAt = (s) => {
      const f = bottomH - Math.max(0, s - run0) * 0.05;
      const [x, z] = creek(s), e = smoothstep(exit * 0.62, exit, s);
      return e > 0 ? mix(f, Math.min(f + 40, base(x, z)), e) : f;
    };
    const floorLUT = Float32Array.from({ length: 64 }, (_, i) => floorAt(i * 2));
    const poolR = W * 0.34 + 1.4, poolS = run0 + poolR * 0.75, sc = clamp(H / 22, 0.85, 1.7);
    const nLedge = clamp(Math.round(H / 4.2), 3, 12);
    const ox = (seed % 997) * 3.1, oz = (seed % 787) * 2.3;

    // trails and roads near the gorge keep the ground under them
    const TN = 64, tx0 = lx - 150, tz0 = lz - 150, tc = 300 / TN, trail = new Float32Array((TN + 1) * (TN + 1));
    for (let j = 0; j <= TN; j++) for (let i = 0; i <= TN; i++) trail[j * (TN + 1) + i] = this.paths.trailDist(tx0 + i * tc, tz0 + j * tc);
    const trailAt = (x, z) => {
      const fx = clamp((x - tx0) / tc, 0, TN - 1e-3), fz = clamp((z - tz0) / tc, 0, TN - 1e-3), i = Math.floor(fx), j = Math.floor(fz), a = fx - i, b = fz - j, o = j * (TN + 1) + i;
      return mix(mix(trail[o], trail[o + 1], a), mix(trail[o + TN + 1], trail[o + TN + 2], a), b);
    };

    /** depth fraction (0 rim .. 1 gorge floor), plus where we are along and across the creek */
    const out = { y: 0, s: 0, d: 0, p: 0 };
    const shape = (x, z, b) => {
      const [s, d] = project(x, z), ad = Math.abs(d);
      out.s = s; out.d = d; out.p = 0; out.y = b;
      if (s < -60 || s > exit + 6) return out;
      const n1 = fbm(x * 0.11 + ox, z * 0.11 + oz, 3) - 0.45, n2 = fbm(x * 0.031 + oz, z * 0.031 + ox, 2) - 0.4;
      const f = floorLUT[clamp(Math.floor(Math.max(0, s) / 2), 0, 62)];
      const f1 = floorLUT[clamp(Math.floor(Math.max(0, s) / 2) + 1, 0, 63)];
      const fl = mix(f, f1, clamp(Math.max(0, s) / 2 % 1, 0, 1));
      const depth = b - fl;
      if (s > -4 && depth > 0) {
        const hw = W * 0.5 + clamp(s, 0, 40) * 0.2 + n2 * 9 * smoothstep(2, 14, s);
        const side = hw + run0 * 0.3 - ad;
        const keep = mix(60, trailAt(x, z) - 2.2 + n1 * 1.5, smoothstep(W * 0.3, W * 0.62, ad));
        const wall = smin(s + n1 * 3.2 * smoothstep(1.5, 5, ad) + (ad / W) * 1.5, side + n1 * 4.5, 4), q = smin(keep, wall, 3);
        // where a trail stops the cut, its flank falls away as a broken slope, not a sawn wall
        const flank = smoothstep(0, 7, wall - keep);
        // the side walls lie back a little more than the headwall
        const run = Math.max(2.2, depth * mix(batter, batter * 1.1 + 0.3, smoothstep(2, 14, s) * smoothstep(W * 0.3, W * 0.6, ad)) * (1 + 2.1 * flank));
        const t = clamp(q / run, 0, 1);
        if (t > 0) {
          const lt = t * nLedge + (n1 * 1.3 + 0.25 * n2), li = Math.floor(lt), lf = lt - li;
          const stepped = clamp((li + smoothstep(0.3, 0.92, lf)) / nLedge, 0, 1);
          const p = clamp(mix(t, stepped, 0.62 * smoothstep(0, 0.12, t) * (1 - smoothstep(0.93, 1, t))), 0, 1);
          out.p = p;
          out.y = b - depth * p;
          // blocks and rubble banked against the foot of the side walls
          const bank = (1 - smoothstep(0, W * 0.42, Math.max(0, side - run * 0.8))) * smoothstep(W * 0.28, W * 0.5, ad) * p;
          out.y += bank * Math.min(depth * 0.16, 4) * (0.6 + n1);
        }
      }
      // the creek's own channel above the lip, and the plunge pool below
      const ch = (1 - smoothstep(W * 0.16, W * 0.16 + 2.6, ad)) * smoothstep(-55, -30, s) * (1 - smoothstep(0.5, 3, s));
      out.y -= ch * 0.75;
      const pe = Math.hypot((s - poolS) / (poolR * 0.95), d / (poolR * 1.15));
      out.y -= (1 - smoothstep(0.55, 1.05, pe)) * 1.3;
      return out;
    };

    // axis-aligned bounds of everything the gorge touches
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let s = -14; s <= exit; s += 3) {
      const [x, z] = creek(s), m = s < 0 ? W * 0.6 + 6 : W * 0.5 + s * 0.2 + run0 * 1.5 + 9;
      x0 = Math.min(x0, x - m); x1 = Math.max(x1, x + m); z0 = Math.min(z0, z - m); z1 = Math.max(z1, z + m);
    }
    const patch = {
      x0, z0, x1, z1,
      height: (x, z, b) => {
        const e = smoothstep(0, 9, Math.min(x - x0, x1 - x, z - z0, z1 - z));
        return e <= 0 ? b : mix(b, shape(x, z, b).y, e);
      },
    };
    hf.patches.push(patch);

    const [bx, bz] = creek(poolS);
    const [ux, uz] = creek(4), [vx, vz] = creek(-4), dl = Math.hypot(ux - vx, uz - vz) || 1;
    const dir = [(ux - vx) / dl, (uz - vz) / dl];
    this._bridge(trace, lx, lz, dir[0], dir[1], W, h0);
    this.paths.exclude?.push({ x: (lx + bx) / 2, z: (lz + bz) / 2, r: poolS * 0.5 + 5 });
    const item = {
      name: fall.name, x: lx, z: lz, h0, H, W, patch, shape, creek, project, seed, sc, run0, poolS, poolR, bottomH, exit, dir,
      bottom: [bx, bottomH - 0.1, bz], root: null, job: null,
    };
    this.items.push(item);
    return item;
  }

  /** Build an item's meshes a few milliseconds at a time. */
  * _build(it) {
    const { patch, shape, W, H, sc, project, creek, seed } = it, hf = this.hf;
    const rnd = mulberry32(seed ^ 0x51ab);
    const wx = patch.x1 - patch.x0, wz = patch.z1 - patch.z0, step = Math.max(0.46, Math.max(wx, wz) / 235);
    const nx = Math.ceil(wx / step), nz = Math.ceil(wz / step), row = nx + 1, count = row * (nz + 1);
    const P = new Float32Array(count * 3), wet = new Float32Array(count), inset = new Float32Array(count);
    const hAt = (x, z) => patch.height(x, z, hf.baseHeightAt(x, z));
    // a coarse height image steers the grid: rows and columns crowd onto the walls,
    // where a plain grid would leave metres between vertices
    const X = new Float32Array(count), Z = new Float32Array(count), Y = new Float32Array(count);
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) { const o = j * row + i; X[o] = patch.x0 + (i / nx) * wx; Z[o] = patch.z0 + (j / nz) * wz; Y[o] = hAt(X[o], Z[o]); }
      if (j % 6 === 5) yield;
    }
    const sampleY = (x, z) => {
      const fx = clamp((x - patch.x0) / wx * nx, 0, nx - 1e-3), fz = clamp((z - patch.z0) / wz * nz, 0, nz - 1e-3), i = Math.floor(fx), j = Math.floor(fz), a = fx - i, b = fz - j, o = j * row + i;
      return mix(mix(Y[o], Y[o + 1], a), mix(Y[o + row], Y[o + row + 1], a), b);
    };
    const cur = Y.slice(), hx = wx / nx, hz = wz / nz;
    for (let pass = 0; pass < 36; pass++) {
      for (let j = 1; j < nz; j++) for (let i = 1; i < nx; i++) {
        const o = j * row + i, y = cur[o];
        const w1 = 0.35 + Math.abs(cur[o - 1] - y), w2 = 0.35 + Math.abs(cur[o + 1] - y), w3 = 0.35 + Math.abs(cur[o - row] - y), w4 = 0.35 + Math.abs(cur[o + row] - y), w = w1 + w2 + w3 + w4;
        X[o] += 0.85 * ((X[o - 1] * w1 + X[o + 1] * w2 + X[o - row] * w3 + X[o + row] * w4) / w - X[o]);
        Z[o] += 0.85 * ((Z[o - 1] * w1 + Z[o + 1] * w2 + Z[o - row] * w3 + Z[o + row] * w4) / w - Z[o]);
        cur[o] = sampleY(X[o], Z[o]);
      }
      if (pass % 2) yield;
    }
    for (let o = 0; o < count; o++) {
      const x = X[o], z = Z[o], b = hf.baseHeightAt(x, z), e = smoothstep(0, 9, Math.min(x - patch.x0, patch.x1 - x, z - patch.z0, patch.z1 - z));
      const q = shape(x, z, b), y = mix(b, q.y, e), ad = Math.abs(q.d);
      P[o * 3] = x; P[o * 3 + 1] = y; P[o * 3 + 2] = z;
      inset[o] = e;
      wet[o] = e * Math.max(
        (1 - smoothstep(W * 0.2, W * 0.42, ad + (valueNoise(x * 0.4, z * 0.4) - 0.5) * 3)) * smoothstep(-6, 0, q.s) * (1 - smoothstep(it.poolS + it.poolR, it.poolS + it.poolR + 9, q.s)),
        (1 - smoothstep(1.5, 3.4, ad)) * smoothstep(-50, -30, q.s) * 0.9);
      if (o % 2048 === 2047) yield;
    }
    // loose stones roughen the bed and the wet lip; the walls get real rock below
    const Q = P.slice();
    for (let o = 0; o < count; o++) if (inset[o] >= 0.5) Q[o * 3 + 1] += (h3(Math.floor(P[o * 3] / 0.8), 7, Math.floor(P[o * 3 + 2] / 0.8)) - 0.5) * 0.45 * wet[o];
    const idx = new Uint32Array(nx * nz * 6);
    let t = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      // split each quad along its flatter diagonal, so ledges keep a clean edge
      if (Math.abs(Q[a * 3 + 1] - Q[d * 3 + 1]) < Math.abs(Q[b * 3 + 1] - Q[c * 3 + 1])) { idx[t++] = a; idx[t++] = c; idx[t++] = d; idx[t++] = a; idx[t++] = d; idx[t++] = b; }
      else { idx[t++] = a; idx[t++] = c; idx[t++] = b; idx[t++] = b; idx[t++] = c; idx[t++] = d; }
    }
    // a small lip below the border hides hairline cracks against the terrain grid
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) if (i === 0 || j === 0 || i === nx || j === nz) Q[(j * row + i) * 3 + 1] -= 1.2;
    yield;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(Q, 3));
    g.setAttribute('aWet', new THREE.BufferAttribute(wet, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    yield;
    const root = new THREE.Group();
    const wall = new THREE.Mesh(g, this.terrain.patchMaterial());
    wall.castShadow = wall.receiveShadow = true;
    root.add(wall);
    const surf = (x, z, o) => {
      const y = hAt(x, z), e = 0.6, gx = (hAt(x + e, z) - hAt(x - e, z)) / (2 * e), gz = (hAt(x, z + e) - hAt(x, z - e)) / (2 * e), l = Math.hypot(gx, 1, gz);
      o[0] = x; o[1] = y; o[2] = z; o[3] = -gx / l; o[4] = 1 / l; o[5] = -gz / l;
      return o;
    };
    const o = [0, 0, 0, 0, 0, 0];
    const at = (s, d) => { const [x, z] = creek(s), [ax, az] = creek(s + 0.5), [cx, cz] = creek(s - 0.5), l = Math.hypot(ax - cx, az - cz) || 1; return [x - (az - cz) / l * d, z + (ax - cx) / l * d]; };
    const [dx, dz] = it.dir, ux = -dz, uz = dx;   // headwall frame: along the flow, and across it

    // --- rock: overlapping scanned slabs, set into the walls ---------------------------
    const slabs = [];
    const lib = this.props?.byAsset, kinds = lib?.namaqualand_cliff_02 || [];
    if (kinds.length) {
      const k = clamp(0.52 + H / 75, 0.62, 1.35), sp = 5.0 * k;
      const slab = (x, z, y, nearFall) => {
        const e = 1.6 * k, gx = hAt(x + e, z) - hAt(x - e, z), gz = hAt(x, z + e) - hAt(x, z - e), g = Math.hypot(gx, gz);
        if (g / (2 * e) < 0.62) return;
        const nx_ = -gx / g, nz_ = -gz / g, back = Math.atan2(2 * e, g);   // how far the wall leans back
        if (it.view && Math.hypot(x - it.view[0], z - it.view[1]) < 7 + 3 * k) return;   // elbow room at the overlook
        // near a trail, only rock that stays under its edge or well over the hiker's head
        if (this.paths.trailDist(x, z) < 3.6 * k + 1 && (y > hAt(x - nx_ * 4 * k, z - nz_ * 4 * k) - 1.5 * k || y < hAt(x + nx_ * 3.4 * k, z + nz_ * 3.4 * k) + 2.4 + 1.5 * k)) return;
        const p = kinds[Math.floor(rnd() * kinds.length)]; let s = k * (0.85 + rnd() * 0.45);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-back * 0.9, Math.atan2(nx_, nz_) + (rnd() - 0.5) * 0.35, (rnd() - 0.5) * 0.5, 'YXZ'));
        let sink = (rnd() * 0.75 - 0.15) * k;
        // rock the fall keeps wet is nearly black; the walls either side dry to pale grey
        const lat = Math.abs((x - it.x) * ux + (z - it.z) * uz), fwd = (x - it.x) * dx + (z - it.z) * dz;
        const soak = (1 - smoothstep(W * 0.2, W * 0.52, lat + (valueNoise(y * 0.3, x * 0.2) - 0.5) * W * 0.25)) * (1 - smoothstep(it.poolR + 2, it.poolR + 9, fwd));
        // weathered faces are pale, seeps run down them in dark streaks, and freshly broken bays are darker again
        const sl = (x - it.x) * ux + (z - it.z) * uz;
        const seep = smoothstep(0.52, 0.8, valueNoise(sl * 0.17 + it.x, y * 0.03 + 5)), bay = smoothstep(0.35, 0.75, valueNoise(sl * 0.07 + 40, y * 0.09 + it.z));
        const tone = (0.66 + rnd() * 0.3) * mix(1.06, 0.7, bay) * mix(1, 0.56, seep) * mix(1, 0.45, soak), squat = rnd() < 0.5 ? 1 : 0.85, v = new THREE.Vector3();
        // the whole outline has to be backed by ground: slide it down, then shrink it, until no corner hangs in the air
        for (let tries = 0; tries < 9; tries++) {
          const m = new THREE.Matrix4().compose(new THREE.Vector3(x - nx_ * sink, y - 0.3 * k, z - nz_ * sink), q, new THREE.Vector3(s * squat, s, s));
          let bare = 0;
          for (const [cx, cy] of SLAB_RIM) { v.set(cx, cy, -0.6).applyMatrix4(m); if (hAt(v.x - nx_ * 0.9 * k, v.z - nz_ * 0.9 * k) < v.y - 0.25 * k) bare++; }
          if (!bare) { slabs.push({ p, m, tone }); return; }
          if (tries % 3 === 0) y -= 1.3 * s; else if (tries % 3 === 1) s *= 0.76; else sink += 0.55 * k;
        }
      };
      // headwall, bottom to top
      for (let y = it.bottomH + 0.25 * sp; y < it.h0 - 0.3 * sp; y += sp * 0.9) {
        for (let u = -W * 0.62; u <= W * 0.62; u += sp) {
          const uu = u + (rnd() - 0.5) * sp * 0.4, yy = y + (rnd() - 0.5) * sp * 0.3;
          if (yy > it.h0 - 0.85 * sp && Math.abs(uu) < W * 0.24) continue;   // keep the lip open for the creek
          for (let s = it.run0 + 3; s > -5; s -= 0.25) { const [x, z] = [it.x + dx * s + ux * uu, it.z + dz * s + uz * uu]; if (hAt(x, z) > yy) { slab(x, z, yy, true); break; } }
        }
      }
      yield;
      // side walls, out to where the gorge opens
      for (const side of [-1, 1]) {
        for (let s = it.run0 * 0.25; s < it.exit * 0.94; s += sp) {
          const [rx, rz] = at(s, side * (W * 0.5 + s * 0.2 + it.run0 * 1.5 + 7)), top = hAt(rx, rz), [fx, fz] = at(s, 0), foot = hAt(fx, fz);
          for (let y = foot + 0.2 * sp; y < top - 0.12 * sp; y += sp * 0.92) {
            const ss = s + (rnd() - 0.5) * sp * 0.5, yy = y + (rnd() - 0.5) * sp * 0.4;
            for (let d = W * 0.2; d < W * 0.5 + 50; d += 0.4) { const [x, z] = at(ss, side * d); if (hAt(x, z) > yy) { slab(x, z, yy, false); break; } }
          }
        }
        yield;
      }
      // and any natural cliff around it that the cut left bare
      const key3 = (x, y, z) => `${Math.round(x / sp)},${Math.round(y / sp)},${Math.round(z / sp)}`, have = new Set();
      for (const q of slabs) { const e = q.m.elements; have.add(key3(e[12], e[13], e[14])); }
      const B = it.patch, step = sp * 0.5;
      for (let x = B.x0 - 14; x < B.x1 + 14 && slabs.length < 2000; x += step) {
        for (let z = B.z0 - 14; z < B.z1 + 14; z += step) {
          const px = x + (rnd() - 0.5) * step, pz = z + (rnd() - 0.5) * step, h = hAt(px, pz);
          const gx = hAt(px + 2, pz) - h, gz = hAt(px, pz + 2) - h;
          if (gx * gx + gz * gz < 1.9) continue;
          // tall faces show several slabs over one step on the ground
          for (let y = h; y < h + Math.hypot(gx, gz) * step * 0.5; y += sp) {
            const id = key3(px, y, pz);
            if (have.has(id)) continue;
            have.add(id);
            slab(px, pz, y, false);
          }
        }
        if (Math.round((x - B.x0) / step) % 6 === 0) yield;
      }
      const col = new THREE.Color();
      it.slabs = [];
      for (const p of kinds) {
        const list = slabs.filter((q) => q.p === p);
        if (!list.length) continue;
        const fall = new Float32Array(list.length * 4), fw = new Float32Array(list.length * 3);
        list.forEach((q, i) => { fall.set([it.x, it.z, dx, dz], i * 4); fw.set([W, it.h0, H], i * 3); });
        const lods = p.lods.map((raw) => {
          const src = trimScan(raw);
          const geo = new THREE.BufferGeometry();
          for (const n of ['position', 'normal', 'uv']) geo.setAttribute(n, src.attributes[n]);
          geo.setIndex(src.index);
          geo.setAttribute('aFall', new THREE.InstancedBufferAttribute(fall, 4));
          geo.setAttribute('aFallW', new THREE.InstancedBufferAttribute(fw, 3));
          const im = new THREE.InstancedMesh(geo, this.props.material(p.asset), list.length);
          list.forEach((q, i) => { im.setMatrixAt(i, q.m); im.setColorAt(i, col.setScalar(q.tone)); });
          im.castShadow = im.receiveShadow = true;
          im.computeBoundingSphere();
          im.count = 0;
          root.add(im);
          return im;
        });
        it.slabs.push({ list: list.map((q) => ({ m: q.m, tone: q.tone, c: new THREE.Vector3().setFromMatrixPosition(q.m) })), lods });
        yield;
      }
      it.lodAt = null;
    }

    // --- the headwall as the water sees it: how far the rock stands out, by u and height
    const cell = clamp(H / 170, 0.13, 0.3), uw = W * 0.62, nu = Math.ceil(uw * 2 / cell), nv = Math.ceil((H + 4) / cell), yTop = it.h0 + 1.5;
    const front = new Float32Array(nu * nv).fill(-1e3);
    for (let v = 0; v < nv; v++) {
      const y = yTop - v * cell;
      for (let i = 0; i < nu; i++) {
        const u = -uw + i * cell;
        let s = v ? Math.max(-4, front[(v - 1) * nu + i]) : -4;
        while (s < it.run0 + 4 && hAt(it.x + dx * s + ux * u, it.z + dz * s + uz * u) > y) s += 0.2;
        front[v * nu + i] = s;
      }
      if (v % 6 === 5) yield;
    }
    {
      const va = new THREE.Vector3(), tri = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (const q of slabs) {
        const c = new THREE.Vector3().setFromMatrixPosition(q.m), a = (c.x - it.x) * dx + (c.z - it.z) * dz, b = (c.x - it.x) * ux + (c.z - it.z) * uz;
        if (Math.abs(b) > uw + 7 || a > it.run0 + 9) continue;
        const src = q.p.lods[1], pa = src.attributes.position, I = src.index.array, pr = new Float32Array(pa.count * 3);
        for (let i = 0; i < pa.count; i++) {
          va.fromBufferAttribute(pa, i).applyMatrix4(q.m);
          const rx = va.x - it.x, rz = va.z - it.z;
          pr[i * 3] = (rx * ux + rz * uz + uw) / cell; pr[i * 3 + 1] = (yTop - va.y) / cell; pr[i * 3 + 2] = rx * dx + rz * dz;
        }
        for (let i = 0; i < I.length; i += 3) {
          for (let c2 = 0; c2 < 3; c2++) for (let k2 = 0; k2 < 3; k2++) tri[c2][k2] = pr[I[i + c2] * 3 + k2];
          const [A, B, C] = tri, den = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
          if (Math.abs(den) < 1e-6) continue;
          const x0 = Math.max(0, Math.ceil(Math.min(A[0], B[0], C[0]))), x1 = Math.min(nu - 1, Math.floor(Math.max(A[0], B[0], C[0])));
          const y0 = Math.max(0, Math.ceil(Math.min(A[1], B[1], C[1]))), y1 = Math.min(nv - 1, Math.floor(Math.max(A[1], B[1], C[1])));
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const l1 = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / den, l2 = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / den, l3 = 1 - l1 - l2;
            if (l1 < -0.01 || l2 < -0.01 || l3 < -0.01) continue;
            const f = l1 * A[2] + l2 * B[2] + l3 * C[2], o2 = y * nu + x;
            if (f > front[o2]) front[o2] = f;
          }
        }
        yield;
      }
    }
    const frontAt = (u, y) => {
      const fx = clamp((u + uw) / cell, 0, nu - 1.001), fy = clamp((yTop - y) / cell, 0, nv - 1.001), i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j, q = j * nu + i;
      return mix(mix(front[q], front[q + 1], a), mix(front[q + nu], front[q + nu + 1], a), b);
    };

    // --- water: each strand feels its way down the rock, leaping where it is undercut
    const vc = 0.55, vnu = Math.ceil(uw * 2 / vc), vnv = Math.ceil((H + 2) / vc) + 1, dens = new Float32Array(vnu * vnv);
    const vp = [], vf = [], vi = [], strands = clamp(Math.round(W * 0.75), 7, 16), poolY = it.bottomH - 0.3;
    for (let k = 0; k < strands; k++) {
      const main = k < Math.ceil(strands * 0.4);
      let u = (rnd() + rnd() - 1) * W * (main ? 0.2 : 0.36), vel = 0;
      const wid = main ? 1.5 + rnd() * 1.3 * sc : 0.45 + rnd() * 0.7 * sc, ph = rnd() * 90, pts = [];
      // over the bed above the lip
      for (let s = main ? -7 : -2.5; s < 0.5; s += 0.3) {
        const uu = u * mix(0.45, 1, smoothstep(-7, 0, s)), x = it.x + dx * s + ux * uu, z = it.z + dz * s + uz * uu, y = hAt(x, z);
        if (y < it.h0 - 1.6) break;
        pts.push([s, uu, y + 0.14]);
      }
      const last = pts[pts.length - 1] || [0, u, it.h0 - 0.8];
      let a = last[0], out = 0.05;
      const dy = Math.max(0.09, cell * 0.8);
      for (let y = last[2] - dy; y > poolY; y -= dy) {
        // slide toward the recesses, wander a little, stay on the headwall
        const g = clamp(frontAt(u + 0.35, y - 0.25) - frontAt(u - 0.35, y - 0.25), -1, 1);
        vel = vel * 0.86 - g * dy * 0.2 + (valueNoise(y * 0.45 + ph, k * 7.7) - 0.5) * dy * 0.16;
        u = clamp(u + clamp(vel, -dy * 0.7, dy * 0.7), -W * 0.4, W * 0.4);
        const f = frontAt(u, y);
        // off a ledge it keeps its outward speed; the rock pushes it out again
        out = f > a - 0.02 ? 0.05 : out * 0.9 - 0.004;
        a = Math.max(f, a + out * dy * 1.5 - 0.018);
        pts.push([a + 0.2, u, y]);
      }
      const np = pts.length, b0 = vp.length / 3;
      // each edge rests on its own bit of rock, so the ribbon wraps the blocks
      const wd = pts.map((p, i) => wid * (0.55 + 0.95 * valueNoise(i * dy * 0.4 + ph, 3.3)) * (1 + 0.6 * i / np));
      const edges = [-1, 1].map((e) => {
        let E = pts.map((p, i) => (p[2] < it.h0 - 1.2 ? clamp(frontAt(p[1] + e * wd[i] / 2, p[2]) + 0.06, p[0] - 0.12 * wd[i], p[0] + 0.45) : p[0]));
        for (let pass = 0; pass < 3; pass++) E = E.map((v, i) => (E[Math.max(0, i - 1)] + v * 2 + E[Math.min(np - 1, i + 1)]) / 4);
        return E;
      });
      let time = 0, speed = 1.3;
      for (let i = 0; i < np; i++) {
        const p = pts[i], q = pts[Math.max(0, i - 1)], r = pts[Math.min(np - 1, i + 1)];
        const ta = r[0] - q[0], tu = r[1] - q[1], ty = r[2] - q[2], tl = Math.hypot(ta, tu, ty) || 1, fall = clamp(-ty / tl * 1.4 - 0.3, 0, 1);
        const step = i ? Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) : 0;
        speed = clamp(speed + (fall > 0.5 ? 4.2 * fall * step / speed : (1.6 - speed) * 0.35), 1.2, 9);
        time += step / speed;
        for (const e of [0, 1]) {
          const ea = edges[e][i], eu = p[1] + (e * 2 - 1) * wd[i] / 2;
          vp.push(it.x + dx * ea + ux * eu, p[2], it.z + dz * ea + uz * eu);
          vf.push(e * 2 - 1, time, fall + 2 * k, wd[i]);
        }
        if (p[2] < it.h0) {
          const vj = Math.min(vnv - 1, Math.floor((it.h0 - p[2]) / vc));
          for (let w = -wd[i] / 2; w <= wd[i] / 2; w += vc) { const q3 = vj * vnu + clamp(Math.floor((p[1] + w + uw) / vc), 0, vnu - 1); dens[q3] += dy / vc; }
        }
        if (i) { const q2 = b0 + i * 2; vi.push(q2 - 2, q2 - 1, q2, q2 - 1, q2 + 1, q2); }
      }
      yield;
    }
    yield;
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3));
    wg.setAttribute('aFlow', new THREE.Float32BufferAttribute(vf, 4));
    wg.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(vp.length).map((_, i) => (i % 3 === 0 ? dx * 0.75 : i % 3 === 1 ? 0.66 : dz * 0.75)), 3));
    wg.setIndex(vi);
    wg.computeBoundingSphere();
    const water = new THREE.Mesh(wg, this.waterMat);
    water.renderOrder = 7;
    water.receiveShadow = true;
    root.add(water);

    // the veil: a loose curtain hung just proud of the rock, thick where the strands crowd
    {
      let D = dens.map((v) => Math.min(v, 2));
      const blur = (F, ku, kv) => { const o2 = new Float32Array(F.length); for (let j = 0; j < vnv; j++) for (let i = 0; i < vnu; i++) { let a = 0, w = 0; for (let q = -kv; q <= kv; q++) for (let p = -ku; p <= ku; p++) { const g = 1 / (1 + p * p + q * q * 0.3); a += (F[clamp(j + q, 0, vnv - 1) * vnu + clamp(i + p, 0, vnu - 1)]) * g; w += g; } o2[j * vnu + i] = a / w; } return o2; };
      D = blur(D, 2, 3);
      const F = new Float32Array(vnu * vnv);
      for (let j = 0; j < vnv; j++) for (let i = 0; i < vnu; i++) F[j * vnu + i] = frontAt(-uw + (i + 0.5) * vc, it.h0 - j * vc);
      const F2 = blur(F, 2, 3), qp = [], qv = [], qi = [];
      let time = 0, speed = 1.5;
      for (let j = 0; j < vnv; j++) {
        const drop = j * vc, w = clamp(drop / H, 0, 1);
        for (let i = 0; i < vnu; i++) {
          const u = -uw + (i + 0.5) * vc, q = j * vnu + i, a = Math.max(F2[q], F[q]) * 0.5 + F2[q] * 0.5 + 0.42 + 0.35 * w;
          qp.push(it.x + dx * a + ux * u, it.h0 - drop + 0.1, it.z + dz * a + uz * u);
          qv.push(u, time, clamp(D[q] * (1.15 + 0.5 * w), 0, 1) * smoothstep(0, 1.5, drop) * (i === 0 || i === vnu - 1 ? 0 : 1), w);
          if (i && j) qi.push(q - vnu - 1, q - 1, q, q - vnu - 1, q, q - vnu);
        }
        speed = Math.min(8, speed + 3.2 * vc / speed); time += vc / speed;
      }
      const qg = new THREE.BufferGeometry();
      qg.setAttribute('position', new THREE.Float32BufferAttribute(qp, 3));
      qg.setAttribute('aVeil', new THREE.Float32BufferAttribute(qv, 4));
      qg.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(qp.length).map((_, i) => (i % 3 === 0 ? dx * 0.75 : i % 3 === 1 ? 0.66 : dz * 0.75)), 3));
      qg.setIndex(qi);
      const veil = new THREE.Mesh(qg, this.veilMat);
      veil.renderOrder = 8;
      veil.receiveShadow = true;
      root.add(veil);
    }

    // plunge pool: a level sheet filling the hollow at the foot
    {
      const pp = [], pa = [], pi = [], R = 9, A = 40, [fx, fz] = creek(it.run0);
      for (let r = 0; r <= R; r++) for (let a = 0; a < A; a++) {
        const th = (a / A) * Math.PI * 2, rr = (r / R) * it.poolR * 1.35;
        const x = it.bottom[0] + Math.cos(th) * rr, z = it.bottom[2] + Math.sin(th) * rr;
        pp.push(x, it.bottomH - 0.32, z);
        pa.push(r / R, Math.hypot(x - fx, z - fz));
        if (r < R) { const q = r * A + a, q1 = r * A + (a + 1) % A; pi.push(q, q1, q + A, q1, q1 + A, q + A); }
      }
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
      pg.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pp.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      pg.setAttribute('aPool', new THREE.Float32BufferAttribute(pa, 2));
      pg.setIndex(pi);
      const pool = new THREE.Mesh(pg, this.poolMat);
      pool.renderOrder = 6;
      pool.receiveShadow = true;
      root.add(pool);
    }

    // --- fallen blocks along the foot, the creek bed and the lip -------------------
    const by = this.props?.byAsset, fams = by ? [by.namaqualand_boulder_03, by.boulder_01, by.rock_moss_set_02, by.rock_moss_set_01] : [];
    const parts = fams.filter(Boolean).flat();
    if (parts.length) {
      const put = new Map();
      const place = (s, d, size) => {
        const p = parts[Math.floor(rnd() * parts.length)], [x, z] = at(s, d);
        surf(x, z, o);
        if (o[4] < 0.55) return;
        const k = size / Math.max(p.size[0], p.size[2]);
        const m = new THREE.Matrix4().compose(new THREE.Vector3(o[0], o[1] - p.size[1] * k * 0.28, o[2]),
          new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.7, rnd() * 6.28, (rnd() - 0.5) * 0.7)), new THREE.Vector3(k, k * (0.8 + rnd() * 0.4), k));
        const w = (1 - smoothstep(W * 0.2, W * 0.45, Math.abs(d))) * (s > -6 && s < it.poolS + it.poolR + 5 ? 1 : 0.5);
        (put.get(p) || put.set(p, []).get(p)).push([m, mix(0.62 + rnd() * 0.24, 0.24, w)]);
      };
      const spread = (n, f) => { for (let i = 0; i < n; i++) f(); };
      const big = () => (0.35 + Math.pow(rnd(), 2.4) * 2.6) * Math.sqrt(sc);
      spread(Math.round(30 + W * 3), () => place(it.run0 * 0.9 + rnd() * rnd() * 26, (rnd() - 0.5) * 2 * (W * 0.62 + 3), big()));
      spread(26, () => { const sd = rnd() < 0.5 ? -1 : 1; place(it.run0 + rnd() * Math.min(40, it.exit * 0.6), sd * (W * 0.38 + rnd() * W * 0.4), big()); });
      spread(34, () => place(-rnd() * 22, (rnd() + rnd() - 1) * (W * 0.3 + 3), 0.3 + rnd() * rnd() * 1.5));
      const col = new THREE.Color();
      for (const [p, list] of put) {
        const im = new THREE.InstancedMesh(p.lods[1] || p.lods[0], this.props.material(p.asset), list.length);
        list.forEach(([m, c], i) => { im.setMatrixAt(i, m); im.setColorAt(i, col.setRGB(c, c * 0.99, c * 0.97)); });
        im.castShadow = im.receiveShadow = true;
        im.computeBoundingSphere();
        root.add(im);
      }
    }
    it.root = root;
    this.group.add(root);
  }

  _bridge(trace, lx, lz, dx, dz, W, h0) {
    const paths = this.paths, hf = this.hf;
    const stream = trace.poly;
    if (!stream) return;
    let best = null;
    const G = 128;
    for (let i = 0; i < stream.length - 1; i++) {
      const [ax, az] = stream[i], [bx, bz] = stream[i + 1];
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (Math.hypot(mx - lx, mz - lz) > 90) continue;
      const seen = new Set();
      for (let gz = Math.floor(Math.min(az, bz) / G); gz <= Math.floor(Math.max(az, bz) / G); gz++) {
        for (let gx = Math.floor(Math.min(ax, bx) / G); gx <= Math.floor(Math.max(ax, bx) / G); gx++) {
          const cell = paths.grid.get(`${gx},${gz}`);
          if (!cell) continue;
          for (let k = 0; k < cell.length; k += 2) {
            const ln = paths.lines[cell[k]], s = cell[k + 1];
            if (ln.type === 'stream' || seen.has(cell[k] * 1e5 + s)) continue;
            seen.add(cell[k] * 1e5 + s);
            const p = ln.pts;
            const hit = segHit(ax, az, bx, bz, p[s * 2], p[s * 2 + 1], p[s * 2 + 2], p[s * 2 + 3]);
            if (!hit) continue;
            const along = (hit[0] - lx) * dx + (hit[1] - lz) * dz;
            if (along > 12 || along < -80) continue;
            const d = Math.hypot(hit[0] - lx, hit[1] - lz);
            if (!best || d < best.d) best = { d, x: hit[0], z: hit[1], tx: p[s * 2 + 2] - p[s * 2], tz: p[s * 2 + 3] - p[s * 2 + 1], road: ln.type === 'road', along };
          }
        }
      }
    }
    if (!best) return;
    const tl = Math.hypot(best.tx, best.tz) || 1;
    const tx = best.tx / tl, tz = best.tz / tl;
    const span = best.along > -6 ? W + 8 : 12;
    const e1 = hf.heightAt(best.x - tx * span / 2, best.z - tz * span / 2);
    const e2 = hf.heightAt(best.x + tx * span / 2, best.z + tz * span / 2);
    const deckY = Math.max(e1, e2, hf.heightAt(best.x, best.z) + 1.5) + 0.35;
    const g = new THREE.Group();
    const width = best.road ? 8 : 2.2;
    const mat = this.deckMat;
    if (best.road) g.add(...this._masonry(span, width, hash2(Math.round(best.x), Math.round(best.z))));
    else {
      g.add(new THREE.Mesh(new THREE.BoxGeometry(span, 0.3, width), mat));
      // planks, log rails on posts, and beams underneath (the Skyline Trail bridges)
      for (let i = 0; i < span / 0.35; i++) {
        const pl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, width), i % 3 ? this.deckMat : this.railMat);
        pl.position.set(-span / 2 + 0.18 + i * 0.35, 0.18, 0);
        g.add(pl);
      }
      for (const s of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, span, 7).rotateZ(Math.PI / 2), this.railMat);
        rail.position.set(0, 1.05, s * (width / 2 - 0.05));
        g.add(rail);
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, span + 1, 8).rotateZ(Math.PI / 2), this.railMat);
        beam.position.set(0, -0.3, s * (width / 2 - 0.3));
        g.add(beam);
        for (let i = 0; i <= Math.floor(span / 2.5); i++) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.1, 6), this.railMat);
          post.position.set(-span / 2 + i * 2.5, 0.55, s * (width / 2 - 0.05));
          g.add(post);
        }
      }
    }
    g.position.set(best.x, deckY - (best.road ? 0 : 0.2), best.z);
    g.rotation.y = -Math.atan2(tz, tx);
    g.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    this.group.add(g);
  }

  /**
   * A park-road bridge as the Civilian builders made them: one arch of dressed
   * wedge stones, rubble walls above it, and a solid parapet with raised stones.
   */
  _masonry(span, width, seed) {
    const rnd = mulberry32(seed), parts = [];
    const add = (geo, tint = 1, warm = 0) => {
      const gq = geo.index ? geo.toNonIndexed() : geo;
      gq.computeVertexNormals();
      const P = gq.attributes.position, N = gq.attributes.normal, uv = new Float32Array(P.count * 2), br = new Float32Array(P.count * 2), c = new Float32Array(P.count * 3);
      for (let i = 0; i < P.count; i++) {
        const x = P.getX(i), y = P.getY(i), z = P.getZ(i), ax = Math.abs(N.getX(i)), ay = Math.abs(N.getY(i)), az = Math.abs(N.getZ(i));
        const [u, v] = az > ax && az > ay ? [x, y] : ay > ax ? [x, z] : [z, y];
        uv[i * 2] = u / 2.4 + tint * 3.1; uv[i * 2 + 1] = v / 2.4 + tint * 1.7;
        br[i * 2] = x + z * 0.7; br[i * 2 + 1] = y;
        const k = 0.9 * tint;
        c[i * 3] = k * (1 + warm); c[i * 3 + 1] = k * 1.06; c[i * 3 + 2] = k * (1.22 - warm);
      }
      gq.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); gq.setAttribute('aBr', new THREE.BufferAttribute(br, 2)); gq.setAttribute('color', new THREE.BufferAttribute(c, 3));
      parts.push(gq);
    };
    const L = span / 2 + 4, half = span / 2 - 2.2, rise = Math.min(half * 0.92, 6.5), top = -1.15, foot = top - rise - 7;
    const arc = (t, o = 0) => [Math.cos(t) * (half + o), top - rise + Math.sin(t) * (rise + o)];
    const face = new THREE.Shape();
    face.moveTo(-L, 0.15); face.lineTo(L, 0.15); face.lineTo(L, foot); face.lineTo(half, foot);
    for (let i = 0; i <= 40; i++) face.lineTo(...arc(i / 40 * Math.PI));
    face.lineTo(-half, foot); face.lineTo(-L, foot);
    add(new THREE.ExtrudeGeometry(face, { depth: width, bevelEnabled: false }).translate(0, 0, -width / 2));
    // the arch ring, proud of the wall on both faces
    const n = Math.max(15, Math.round(Math.PI * (half + rise) / 2 / 0.62) | 1);
    for (const side of [-1, 1]) for (let i = 0; i < n; i++) {
      const t0 = (i + 0.03) / n * Math.PI, t1 = (i + 0.97) / n * Math.PI, d = (i === (n - 1) / 2 ? 1.15 : 0.78 + rnd() * 0.2);
      const w = new THREE.Shape();
      w.moveTo(...arc(t0, -0.05)); w.lineTo(...arc((t0 + t1) / 2, -0.05)); w.lineTo(...arc(t1, -0.05)); w.lineTo(...arc(t1, d)); w.lineTo(...arc(t0, d));
      add(new THREE.ExtrudeGeometry(w, { depth: 0.45, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.04, bevelSegments: 1 }).translate(0, 0, side > 0 ? width / 2 - 0.3 : -width / 2 - 0.15), 0.8 + rnd() * 0.42, (rnd() - 0.5) * 0.1);
    }
    for (const side of [-1, 1]) {
      const z = side * (width / 2 - 0.1);
      add(new THREE.BoxGeometry(L * 2, 0.22, 0.62).translate(0, 0.02, side * (width / 2 + 0.02)), 0.9);   // string course under the parapet
      add(new THREE.BoxGeometry(L * 2, 0.62, 0.46).translate(0, 0.44, z), 1.02);
      // coping, with a raised block every few metres
      for (let x = -L; x < L;) {
        const w = 0.7 + rnd() * 0.5, up = Math.abs((x + w / 2 + 50) % 3.4 - 1.7) < 0.55;
        add(new THREE.BoxGeometry(w - 0.03, up ? 0.42 : 0.2, 0.54 + rnd() * 0.05).rotateY((rnd() - 0.5) * 0.02).translate(x + w / 2, 0.75 + (up ? 0.21 : 0.1), z), 0.85 + rnd() * 0.35, (rnd() - 0.5) * 0.08);
        x += w;
      }
    }
    const walls = new THREE.Mesh(mergeGeometries(parts), this.stoneMat);
    const road = new THREE.Mesh(new THREE.BoxGeometry(L * 2, 0.12, width - 0.8).translate(0, 0.2, 0), this.asphaltMat);
    return [walls, road];
  }

  /** Give every slab the detail its own distance calls for. */
  _slabLod(it, eye) {
    (it.lodAt ||= new THREE.Vector3()).copy(eye);
    for (const { list, lods } of it.slabs) {
      const n = [0, 0, 0];
      for (const q of list) {
        const d = q.c.distanceTo(eye), l = d < 34 * this.detail ? 0 : d < 120 * this.detail ? 1 : 2, im = lods[l];
        im.setMatrixAt(n[l], q.m);
        im.setColorAt(n[l]++, _c.setScalar(q.tone));
      }
      lods.forEach((im, l) => { im.count = n[l]; im.visible = n[l] > 0; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; });
    }
  }

  /**
   * Where to stand to look at a fall: on firm ground near the rim or down in the
   * gorge, facing the headwall, with the mountain above it if it can be had.
   * Returns [x, z, lookX, lookZ] or null.
   */
  viewpoint(fall, summit, paths) {
    const it = this.items.find((q) => Math.hypot(q.x - fall.x, q.z - fall.z) < 30);
    if (!it) return null;
    const hf = this.hf, my = it.h0 - it.H * 0.45, [mx, mz] = [it.x + it.dir[0] * it.run0 * 0.5, it.z + it.dir[1] * it.run0 * 0.5];
    const ideal = clamp(it.H * 1.15 + 14, 26, 85);
    let best = null, bs = -Infinity;
    const spots = [];
    for (let r = ideal * 0.6; r < ideal * 1.6; r += 3) for (let a = -1.25; a <= 1.25; a += 0.07) spots.push([r, a]);
    // the creek's own banks, for falls hidden round a bend of a narrow gorge
    if (it.creek) for (let s = it.run0 + 14; s < it.exit; s += 3) for (const d of [-7, -4.5, 4.5, 7]) {
      const [ax, az] = it.creek(s), [bx, bz] = it.creek(s + 2), l = Math.hypot(bx - ax, bz - az) || 1;
      spots.push([0, 0, ax - (bz - az) / l * d, az + (bx - ax) / l * d]);
    }
    {
      for (const spot of spots) {
        let [r, a, x, z] = spot;
        const bank = x !== undefined;
        if (bank) { const ex = x - mx, ez = z - mz; r = Math.hypot(ex, ez) || 1; a = Math.atan2(it.dir[0] * ez - it.dir[1] * ex, it.dir[0] * ex + it.dir[1] * ez); }
        const c = Math.cos(a), sn = Math.sin(a), vx = it.dir[0] * c - it.dir[1] * sn, vz = it.dir[1] * c + it.dir[0] * sn;
        if (!bank) { x = mx + vx * r; z = mz + vz * r; }
        const slope = hf.slopeAt(x, z);
        if (slope > (bank ? 0.3 : 0.2) || (!bank && hf.waterAt(x, z) > 0.3)) continue;
        const hy = hf.heightAt(x, z), ey = hy + 1.7;
        // elbow room: not wedged against a wall or teetering on its edge
        let room = true;
        for (let k = 0; k < 8 && room; k++) { const w = k * 0.785, rr = bank ? 3.6 : 6, g = hf.heightAt(x + Math.cos(w) * rr, z + Math.sin(w) * rr) - hy; if (g > 2.6 || g < -7) room = false; }
        if (!room) continue;
        // rays to three heights of the fall, each with room either side for the rock that stands proud of the walls
        let see = 0;
        const lat = [-vz * 2.8, vx * 2.8];
        for (const ty of [it.h0 + 0.5, my, it.bottomH + it.H * 0.15]) for (const k of [-1, 0, 1]) {
          let ok = 1;
          for (let i = 1; i < 30 && ok; i++) {
            const t = i / 32, w = k * Math.min(1, t * 6), px = x + (mx - x) * t + lat[0] * w, pz = z + (mz - z) * t + lat[1] * w;
            if (hf.heightAt(px, pz) > ey + (ty - ey) * t + 0.4) ok = 0;
          }
          see += ok / 3;
        }
        const sx = summit.x - x, sz = summit.z - z, sl = Math.hypot(sx, sz), line = -(vx * sx + vz * sz) / sl;
        const path = paths.trailDist ? Math.min(20, paths.trailDist(x, z)) : 10;
        // is the mountain itself in the picture, above the fall?
        let peak = 0;
        if (line > 0.8) {
          peak = 1;
          const top = hf.heightAt(summit.x, summit.z) - 60;
          for (let i = 1; i < 60 && peak; i++) { const t = (i / 60) ** 2 * 0.85; if (hf.heightAt(x + sx * t, z + sz * t) > ey + (top - ey) * t + 2) peak = 0; }
        }
        const score = see * 4 + peak * (3 + (line - 0.8) * 20) - Math.abs(a) * 0.9 - slope * 4 - Math.abs(r - ideal) / ideal + (line > 0.8 ? (line - 0.8) * 7 : 0) - path * 0.03 - Math.max(0, my - ey) / it.H * 1.2;
        if (score > bs) { bs = score; best = [x, z, mx, mz]; }
      }
    }
    return (it.view = best);
  }

  /** The terrain was rebuilt (quality change): take its new material. */
  rebind(terrain) {
    this.terrain = terrain;
    for (const it of this.items) if (it.root) it.root.children[0].material = terrain.patchMaterial();
  }

  /** Stream the detailed patches in around the hiker and hide the coarse terrain under them. */
  update(camera, focus = camera.position) {
    if (!this.terrain) return;
    const live = [];
    for (const it of this.items) {
      const d = Math.hypot(it.x - focus.x, it.z - focus.z);
      if (d < NEAR && !it.root) {
        it.job ||= this._build(it);
        // standing right at it (just arrived): finish now; otherwise a few milliseconds a frame
        const t0 = performance.now(), budget = d < 260 ? 1e9 : 5;
        while (performance.now() - t0 < budget) if (it.job.next().done) { it.job = null; break; }
      } else if (d > DROP_AT && it.root) {
        this.group.remove(it.root);
        it.root.traverse((o) => { if (o.isInstancedMesh) o.dispose(); else o.geometry?.dispose(); });
        it.root = null;
      }
      if (it.root) live.push([d, it]);
    }
    live.sort((a, b) => a[0] - b[0]);
    live.forEach(([d, it], i) => {
      it.root.visible = i < 4;
      if (it.slabs && i < 4 && !(it.lodAt?.distanceToSquared(camera.position) < Math.max(9, d * d * 0.003))) this._slabLod(it, camera.position);
    });
    this.terrain.setPatches(live.slice(0, 4).map(([, it]) => it.patch));
  }
}

function segHit(ax, az, bx, bz, cx, cz, ex, ez) {
  const d = (bx - ax) * (ez - cz) - (bz - az) * (ex - cx);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((cx - ax) * (ez - cz) - (cz - az) * (ex - cx)) / d;
  const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / d;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [ax + (bx - ax) * t, az + (bz - az) * t];
}
