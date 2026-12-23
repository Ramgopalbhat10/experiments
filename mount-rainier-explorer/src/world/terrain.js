import { WET_PARS, WET_LIGHT } from '../shaders/wet.glsl.js';
import * as THREE from 'three';
import { stylize } from './materials.js';
import { HEIGHT_GLSL, NOISE_GLSL } from '../shaders/common.glsl.js';
import { MOSAIC_GLSL, mosaicTexture } from './mosaic.js';

/**
 * Geometry-clipmap terrain: nested square grids centred on the camera, each
 * twice the spacing of the one inside it. Heights are fetched in the vertex
 * shader (bicubic), vertices morph toward the coarser grid near each ring's
 * edge (CDLOD style) so there are no cracks, and each ring discards the
 * fragments covered by its inner neighbour.
 */
function gridGeometry(N) {
  // (N+1)^2 grid in grid units, plus a skirt ring (y = -1) hanging below the
  // perimeter so sub-pixel seams between rings never show the sky.
  const pos = [];
  for (let z = 0; z <= N; z++) for (let x = 0; x <= N; x++) pos.push(x - N / 2, 0, z - N / 2);
  const idx = [];
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const a = z * (N + 1) + x, b = a + 1, c = a + N + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const ring = [];
  for (let x = 0; x < N; x++) ring.push(x);
  for (let z = 0; z < N; z++) ring.push(z * (N + 1) + N);
  for (let x = N; x > 0; x--) ring.push(N * (N + 1) + x);
  for (let z = N; z > 0; z--) ring.push(z * (N + 1));
  const base = pos.length / 3;
  for (const i of ring) pos.push(pos[i * 3], -1, pos[i * 3 + 2]);
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], b = ring[(k + 1) % ring.length];
    const sa = base + k, sb = base + ((k + 1) % ring.length);
    idx.push(a, sa, b, b, sa, sb); // faces inward: the camera is always inside the ring
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

const TERRAIN_FRAG = /* glsl */ `
uniform highp sampler2DArray uCover;   // forest, meadow; snow, water or glacier; slope (heightfield.js)
uniform sampler2D uTrail;
uniform vec2 uHFf;
uniform vec4 uHole;
uniform vec4 uPatch[4];   // areas drawn by finer meshes instead (waterfall gorges): xz min, xz max
uniform float uSeason;
uniform float uSnowline;
uniform float uTreeFar;
uniform vec3 uLightColor;

vec3 srgb(vec3 c) { return pow(c, vec3(2.2)); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

#ifdef USE_RELIEF
uniform sampler2D uRelief;
uniform float uReliefCell;
#endif
#ifdef USE_SAT
uniform sampler2D uSat;
uniform float uSatGain, uSatMix;
#endif

// --- photo-scanned ground detail ---------------------------------------------
vec3 gP = vec3(0.0);   // world-space normal perturbation from the detail maps
float gFst = 0.0;      // forest cover here
float gVeg = 0.0;      // low plants here
float gRock = 0.0;     // bare rock here
float gSnowSpec = 0.0; // how much of this ground is snow or ice (for the sun's sheen and glints)
float gAO = 1.0;       // crevice shading that also dims the sky light
// c = colour as a ratio to the layer's own mean, p = normal nudge, l = height-ish luminance ratio, r = roughness
struct Det { vec3 c; vec3 p; float l; float r; };
const Det DET0 = Det(vec3(1.0), vec3(0.0), 1.0, 0.8);
#ifdef USE_DETAIL
uniform highp sampler2DArray uDetC;
uniform highp sampler2DArray uDetN;
// layers are sampled inside branches, so the footprint is passed in explicitly
vec3 gDx, gDy;
vec3 detMean(float layer) { return max(textureLod(uDetC, vec3(0.5, 0.5, layer), 12.0).rgb, vec3(0.015)); }
Det detOut(vec3 a, vec3 p, float r, float layer, float keep) {
  vec3 k = a / detMean(layer);
  float l = dot(k, vec3(0.3, 0.59, 0.11));
  return Det(mix(vec3(l), k, keep), p, l, r);   // the scans' own tints stay out of Rainier's palette
}
Det detPlanar(vec3 wp, float layer, float scale, float bump, float keep) {
  vec2 uv = wp.xz / scale, dx = gDx.xz / scale, dy = gDy.xz / scale;
  // two copies, rotated and scaled against each other and swapped by a slow
  // noise, so the tiling never lines up
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8) * 0.63;
  float m = smoothstep(0.35, 0.65, vnoise(wp.xz * 1.3 / scale + layer * 7.0));
  vec3 a = vec3(0.0); vec4 n = vec4(0.0);
  if (m < 0.99) { a += textureGrad(uDetC, vec3(uv, layer), dx, dy).rgb * (1.0 - m); n += textureGrad(uDetN, vec3(uv, layer), dx, dy) * (1.0 - m); }
  if (m > 0.01) {
    a += textureGrad(uDetC, vec3(r * uv + 0.37, layer), r * dx, r * dy).rgb * m;
    vec4 q = textureGrad(uDetN, vec3(r * uv + 0.37, layer), r * dx, r * dy) * 2.0 - 1.0;
    q.xy = q.xy * mat2(0.8, -0.6, 0.6, 0.8);
    n += (q * 0.5 + 0.5) * m;
  }
  vec2 t = n.xy * 2.0 - 1.0;
  return detOut(a, vec3(t.x, 0.0, -t.y) * bump, n.a / ((m < 0.99 ? 1.0 - m : 0.0) + (m > 0.01 ? m : 0.0)), layer, keep);
}
Det detTri(vec3 wp, vec3 n, float layer, float scale, float bump, float keep) {
  vec3 bw = pow(abs(n), vec3(5.0));
  bw /= (bw.x + bw.y + bw.z);
  vec3 a = vec3(0.0), p = vec3(0.0); float r = 0.0;
  vec3 q = wp / scale, dx = gDx / scale, dy = gDy / scale;
  if (bw.x > 0.03) { a += textureGrad(uDetC, vec3(q.zy, layer), dx.zy, dy.zy).rgb * bw.x; vec3 g = textureGrad(uDetN, vec3(q.zy, layer), dx.zy, dy.zy).xyw; vec2 t = g.xy * 2.0 - 1.0; p += vec3(0.0, t.y, t.x) * bw.x; r += g.z * bw.x; }
  if (bw.y > 0.03) { a += textureGrad(uDetC, vec3(q.xz, layer), dx.xz, dy.xz).rgb * bw.y; vec3 g = textureGrad(uDetN, vec3(q.xz, layer), dx.xz, dy.xz).xyw; vec2 t = g.xy * 2.0 - 1.0; p += vec3(t.x, 0.0, -t.y) * bw.y; r += g.z * bw.y; }
  if (bw.z > 0.03) { a += textureGrad(uDetC, vec3(q.xy, layer), dx.xy, dy.xy).rgb * bw.z; vec3 g = textureGrad(uDetN, vec3(q.xy, layer), dx.xy, dy.xy).xyw; vec2 t = g.xy * 2.0 - 1.0; p += vec3(t.x, t.y, 0.0) * bw.z; r += g.z * bw.z; }
  float all = max(step(0.03, bw.x) * bw.x + step(0.03, bw.y) * bw.y + step(0.03, bw.z) * bw.z, 0.01);
  return detOut(a / all, p * bump, r / all, layer, keep);
}
#endif

${MOSAIC_GLSL}

// 2D cellular noise: x = distance to nearest feature, y = its random id
vec2 cells(vec2 p) {
  vec2 ci = floor(p);
  float bd = 9.0, id = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = ci + vec2(float(i), float(j));
    vec2 o = vec2(hash12(c), hash12(c + 17.3));
    float d = length(p - c - o);
    if (d < bd) { bd = d; id = hash12(c * 1.37 + 5.1); }
  }
  return vec2(bd, id);
}

// Rainier's rock: stacked andesite flows. Bands follow the contour with a slow
// dip, broken up along their length; x = tone (0 dark .. 1 pale), y = ledge
// (1 on the treads where snow and rubble lie, 0 on the risers).
vec2 strata(vec3 wp, float fw) {
  float dip = wp.y + 42.0 * (vnoise(wp.xz * 0.0021) + 0.5 * vnoise(wp.xz * 0.0067)) + dot(wp.xz, vec2(0.018, -0.011));
  float s = 0.0, l = 0.0, w = 0.0;
  // three bed thicknesses, each dropped once it is thinner than a pixel
  for (int i = 0; i < 3; i++) {
    float T = i == 0 ? 58.0 : i == 1 ? 21.0 : 7.0;
    float k = (i == 0 ? 0.45 : i == 1 ? 0.33 : 0.22) * (1.0 - smoothstep(0.22, 0.6, fw / T));
    if (k <= 0.0) continue;
    float u = dip / T + float(i) * 3.7, id = floor(u), f = u - id;
    float along = vnoise(vec2(dot(wp.xz, vec2(0.7, 0.7)) / (T * 5.0) + id * 13.1, id * 7.7));
    s += k * mix(hash12(vec2(id, float(i))), along, 0.55);
    l += k * smoothstep(0.45, 0.95, f + (along - 0.5) * 0.5);
    w += k;
  }
  return w > 0.0 ? vec2(mix(0.5, s / w, min(1.0, w * 1.6)), mix(0.4, l / w, min(1.0, w * 1.6))) : vec2(0.5, 0.4);
}

// The mountain's own drainage: gullies, flutes and ribs running down the fall
// line at every scale finer than the height data. Streaks come from smearing a
// noise along the slope (a short line integral), so they always point downhill.
// Returns the slope across the fall line (xy, world xz) and a height (-1..1).
float smear(vec2 p, vec2 f, float s, float ln, int ch) {
  float v = 0.0;
  for (int i = -2; i <= 2; i++) {
    vec4 t = texture2D(uMosaic, (p + f * (float(i) * ln)) / s);
    v += ch == 0 ? t.r : t.g;
  }
  return v * 0.2;
}
vec3 gullies(vec2 p, vec2 f, float fw, float steep) {
  vec2 x = vec2(-f.y, f.x);
  vec3 o = vec3(0.0);
  float ka = 1.0 - smoothstep(9.0, 34.0, fw), kb = 1.0 - smoothstep(2.0, 9.0, fw);
  if (ka > 0.0) {
    float a = smear(p + x * 7.0, f, 780.0, 34.0, 0), b = smear(p - x * 7.0, f, 780.0, 34.0, 0);
    o += vec3(x * (b - a) * 14.0, a + b - 1.0) * ka;
  }
  if (kb > 0.0) {
    float a = smear(p + x * 1.7, f, 170.0, 9.0, 1), b = smear(p - x * 1.7, f, 170.0, 9.0, 1);
    o += vec3(x * (b - a) * 7.5, (a + b - 1.0) * 0.6) * kb;
  }
  return o * steep;
}

vec3 terrainAlbedo(vec3 wp, vec3 n, float camDist) {
  vec2 uv = (wp.xz + uHFf.x) / (2.0 * uHFf.x);
  vec4 cov = vec4(texture(uCover, vec3(uv, 0.0)).rg, texture(uCover, vec3(uv, 1.0)).rg);
  float glacier = max(0.0, 1.0 - 2.0 * cov.a);
  cov.a = max(0.0, cov.a * 2.0 - 1.0);
  float slope = 1.0 - n.y;
  float h = wp.y;
  vec3 ddx = dFdx(wp), ddy = dFdy(wp);
  float lx = length(ddx), ly = length(ddy);
  float fw = sqrt(lx * ly), fmin = min(lx, ly);
  float n1 = fbm3(wp.xz * 0.004);
  float n2 = vnoise(wp.xz * 0.03);
  float n3 = mix(0.5, vnoise(wp.xz * 0.35), 1.0 - smoothstep(0.6, 2.0, fw));
  float hj = h + (n1 - 0.5) * 220.0;
  float autumn = step(0.5, uSeason) * step(uSeason, 1.5);

  // --- what grows or lies here ------------------------------------------------
  float alpine = smoothstep(1900.0, 2250.0, hj);
  float veg = smoothstep(0.08, 0.55, cov.g) * (1.0 - alpine * 0.75);
  float fst = smoothstep(0.12, 0.5, cov.r);
  gFst = fst;
  // subalpine parkland (Paradise, Sunrise): the satellite's "forest" up here is
  // clumps of fir in a sea of shrubs, so the ground between is meadow
  float park = smoothstep(1420.0, 1580.0, hj) * (1.0 - alpine);
  veg = max(veg, fst * park * 0.95);
  fst *= 1.0 - park * 0.85;
  float valley = 1.0 - smoothstep(0.12, 0.3, slope);
  float riv = smoothstep(0.62, 0.9, cov.a + (n3 - 0.5) * 0.25) * valley;
  float aSoil = smoothstep(1700.0, 1150.0, h) * 0.7;
  float aRock = smoothstep(0.36, 0.56, slope + (n1 - 0.5) * 0.25 + (n3 - 0.5) * 0.12);
  float aVeg = veg * (1.0 - smoothstep(0.38, 0.56, slope + (n3 - 0.5) * 0.12));
  gVeg = aVeg * (1.0 - fst);
  aRock = max(aRock * (1.0 - aVeg) * (1.0 - fst * 0.75), smoothstep(0.52, 0.7, slope) * (1.0 - fst * 0.6));

#ifdef USE_PATCH
  // gorge walls are rock whatever the 20 m land cover says
  fst *= 1.0 - smoothstep(0.24, 0.42, slope);
  aRock = max(aRock, smoothstep(0.3, 0.46, slope + (n3 - 0.5) * 0.1));
#endif
  // --- the sky's view of it: rock ribs through the ice, moraines, stands -------
  vec3 sat = vec3(0.0);
  float satW = 0.0, sl = 0.5, satRock = 0.0;
#ifdef USE_SAT
  if (uv.x > 0.0 && uv.y > 0.0 && uv.x < 1.0 && uv.y < 1.0) {
    sat = texture2D(uSat, uv).rgb * uSatGain;
    satW = 1.0;
    sl = luma(sat);
    // dark, or warm-toned short of snow-white: rock. Blue-grey shadowed snow stays snow.
    satRock = max(1.0 - smoothstep(0.26, 0.5, sl), 0.8 * (1.0 - smoothstep(0.55, 0.8, sl)) * smoothstep(0.08, 0.2, sat.r - sat.b));
  }
#endif

  // --- rock -------------------------------------------------------------------
  // each kind of ground is worked out only where some of it shows: most pixels are one kind
  bool stony = aRock > 0.002 || h > 1500.0;
  vec2 st = stony ? strata(wp, fmin * 0.7 + fw * 0.3) : vec2(0.5, 0.4);
  float cone = smoothstep(1850.0, 2350.0, h);
  float patchy = !stony && (aVeg > 0.995 || fst > 0.995) ? 0.5 : smoothstep(0.3, 0.75, fbm3(vec2(wp.x * 0.003 + h * 0.004, wp.z * 0.003)));
  // grey and tan andesite low down; purple-brown, rust and charcoal on the volcano
  vec3 rock = mix(srgb(vec3(0.34, 0.32, 0.30)), srgb(vec3(0.60, 0.55, 0.48)), st.x * 0.75 + patchy * 0.25);
  vec3 coneRock = mix(srgb(vec3(0.205, 0.178, 0.178)), srgb(vec3(0.44, 0.365, 0.335)), st.x);
  coneRock = mix(coneRock, coneRock * vec3(1.18, 0.92, 0.82), patchy * 0.7);
  rock = mix(rock, coneRock, cone);
  // rubble and scree: the same stone broken up, paler, sorted into fall-line streaks
  vec2 fall2 = normalize(n.xz + 1e-4);
  float steepK = smoothstep(0.03, 0.2, slope) * smoothstep(1250.0, 1600.0, h) * (1.0 - fst);
  vec3 gl = steepK > 0.01 ? gullies(wp.xz, fall2, fw, steepK) : vec3(0.0);
  float gully = clamp(0.5 + gl.z * 0.9, 0.0, 1.0);
  vec3 talus = mix(srgb(vec3(0.37, 0.35, 0.33)), srgb(vec3(0.47, 0.44, 0.40)), n2);
  talus = mix(talus, srgb(vec3(0.35, 0.28, 0.26)), smoothstep(0.35, 0.7, patchy) * (0.35 + 0.4 * cone));
  // fines wash out pale down the gullies, coarse dark blocks stay on the ribs
  talus *= 0.66 + 0.68 * gully;
  vec3 soil = srgb(vec3(0.36, 0.29, 0.21)) * (0.85 + 0.3 * n3);

  // --- plants -----------------------------------------------------------------
  Mosaic mo;
  if (aVeg > 0.002) mo = mosaicAt(wp.xz, h, uSeason, fw);
  else mo = Mosaic(0.0, 0.0, vec3(0.0));
  float band = smoothstep(1150.0, 1350.0, hj) * (1.0 - smoothstep(1880.0, 2080.0, hj));
  vec3 meadow = mo.col;
  // outside the shrub band: cured grass, heather and bare pumice
  vec3 tundra = mix(srgb(vec3(0.46, 0.41, 0.30)), srgb(vec3(0.33, 0.34, 0.22)), mo.heath * 0.7 + 0.3 * n2);
  vec3 lowland = uSeason < 0.5 ? srgb(vec3(0.24, 0.33, 0.12)) : mix(srgb(vec3(0.44, 0.38, 0.19)), srgb(vec3(0.31, 0.33, 0.15)), n2);
  meadow = mix(meadow, hj > 1600.0 ? tundra : lowland, (1.0 - band) * 0.8);
  if (uSeason < 0.5) {
    float fl = smoothstep(0.66, 0.82, vnoise(wp.xz * 0.09)) * (1.0 - smoothstep(0.5, 4.0, fw)) * band;
    meadow = mix(meadow, mix(srgb(vec3(0.85, 0.28, 0.5)), srgb(vec3(0.5, 0.42, 0.85)), step(0.5, vnoise(wp.xz * 0.02 + 4.0))), fl * 0.2);
  }
  // under the plants near the hiker: thatch and leaf litter in their shade;
  // from afar the slope is plant tops and the shadows between them
  float under = 1.0 - smoothstep(25.0, 160.0, camDist);
  vec3 litter = mix(srgb(vec3(0.33, 0.27, 0.18)), srgb(vec3(0.27, 0.17, 0.13)), mo.huck);
  float clump = mix(1.0, 0.55 + 0.75 * smoothstep(0.25, 0.7, vnoise(wp.xz * 0.9)), (1.0 - smoothstep(0.25, 0.9, fmin)) * (0.35 + 0.4 * mo.huck));
  meadow = mix(meadow * clump * 0.86, mix(litter, meadow, 0.42) * 0.8, under);

  vec3 canopy = mix(srgb(vec3(0.075, 0.15, 0.10)), srgb(vec3(0.12, 0.20, 0.12)), n1);
  canopy = mix(canopy, srgb(vec3(0.13, 0.19, 0.12)), smoothstep(1300.0, 1800.0, h) * 0.6);
  // needle duff and moss under the conifers
  vec3 duff = mix(srgb(vec3(0.27, 0.205, 0.145)), srgb(vec3(0.225, 0.2, 0.12)), smoothstep(0.35, 0.75, n2)) * (0.75 + 0.4 * n3);
  // the low woods are damp: moss takes the floor
  float damp = fst * (1.0 - smoothstep(1150.0, 1500.0, h));
  if (damp > 0.0 && camDist > 5.0) {
    // seen from a way off it is fern and sorrel: lit crowns with dark between them
    float fv = 1.0 - smoothstep(0.35, 1.0, fmin * 1.15);
    vec2 fc = fv > 0.0 ? cells(wp.xz * 1.15) : vec2(0.5);
    float fa = mix(0.62, (1.25 - fc.x) * (0.7 + 0.5 * fc.y), fv);
    vec3 fern = mix(vec3(0.022, 0.04, 0.011), vec3(0.04, 0.056, 0.014), n1) * fa * 1.25;
    duff = mix(duff, fern, damp * mix(0.35, 0.92, smoothstep(8.0, 40.0, camDist)));
  }
  vec3 forest = mix(duff, canopy, smoothstep(uTreeFar * 0.55, uTreeFar * 0.95, camDist));

  vec3 gravel = mix(srgb(vec3(0.44, 0.42, 0.39)), srgb(vec3(0.33, 0.33, 0.32)), n2) * (0.85 + 0.3 * n3);

  // --- scanned detail, only for what is actually here ---------------------------
  vec3 P = vec3(0.0);
  float rgh = 0.86;
  float near = 1.0 - smoothstep(110.0, 240.0, camDist);
#ifdef USE_DETAIL
  gDx = ddx; gDy = ddy;
  float wRock = aRock;
  Det dRock = DET0;
  if (wRock > 0.02 && camDist < 2600.0) {
    // cliffs keep their joints and ledges far longer than turf does: a big copy
    // of the scan carries them out to a couple of kilometres
    float kn = 1.0 - smoothstep(90.0, 260.0, camDist), kf = 1.0 - smoothstep(1300.0, 2600.0, camDist);
    Det big = detTri(wp, n, 2.0, 27.0, 1.1, 0.12);
    dRock = big;
    dRock.c = mix(vec3(1.0), big.c, 0.8 * kf); dRock.p *= kf; dRock.r = mix(0.8, big.r, kf);
    if (kn > 0.0) {
      Det sm = detTri(wp, n, 2.0, 5.3, 1.0, 0.12);
      dRock.c *= mix(vec3(1.0), sm.c, kn * 0.85);
      dRock.p = dRock.p * 0.7 + sm.p * kn;
      dRock.l = mix(big.l, sm.l, kn * 0.6); dRock.r = mix(dRock.r, sm.r, kn * 0.7);
    }
    rock *= dRock.c;
  }
  float talusW = (1.0 - aRock) * (1.0 - aVeg) * (1.0 - fst);
  if (near > 0.0) {
    if (talusW > 0.02) {
      Det t = detPlanar(wp, 3.0, 3.4, 1.0, 0.35), so = detPlanar(wp, 4.0, 2.6, 0.8, 0.5);
      talus *= mix(vec3(1.0), t.c, near); soil *= mix(vec3(1.0), so.c, near);
      // stones stand proud of the soil that fills between them
      aSoil = mix(aSoil, smoothstep(0.35, 0.65, aSoil + (1.0 - t.l) * 0.45), near);
      P = mix(t.p, so.p, aSoil) * near; rgh = mix(rgh, mix(t.r, so.r, aSoil), near);
    }
    if (aVeg > 0.02) {
      Det m = detPlanar(wp, 0.0, 2.1, 0.8, 0.25);
      meadow *= mix(vec3(1.0), m.c * (0.55 + 0.45 * m.l), near);
      P = mix(P, m.p * near, aVeg); rgh = mix(rgh, mix(0.8, m.r, near), aVeg);
    }
    if (fst > 0.02) {
      // moss where it is damp, needles in the hollows between its cushions; one hides the other, so
      // only what shows is read
      float mw = 0.0;
      vec3 mc = vec3(0.0), mp = vec3(0.0); float mr = 0.8;
      if (damp > 0.02 && camDist < 60.0) {
        mw = smoothstep(0.75, 0.9, n.y) * damp * smoothstep(0.38, 0.6, vnoise(wp.xz * 0.55) * 0.5 + vnoise(wp.xz * 1.9) * 0.3 + 0.2) * (1.0 - smoothstep(18.0, 60.0, camDist));
        if (mw > 0.01) {
          Det ms = detPlanar(wp, 7.0, 0.85, 1.1, 1.0);
          mw = clamp(mw + (ms.l - 1.0) * 0.5 * mw * (1.0 - mw), 0.0, 1.0);
          mc = mix(vec3(0.022, 0.034, 0.009), vec3(0.044, 0.05, 0.012), vnoise(wp.xz * 0.8 + 5.0)) * ms.c;
          mp = ms.p; mr = ms.r;
        }
      }
      if (mw < 0.97) {
        Det f = detPlanar(wp, 1.0, 2.6, 0.9, 0.22);
        forest *= mix(vec3(1.0), f.c, near);
        P = mix(P, f.p * near, fst); rgh = mix(rgh, f.r, fst * near);
      }
      forest = mix(forest, mc, mw);
      P = mix(P, mp * near, mw * fst); rgh = mix(rgh, mr, mw * fst * near);
    }
    if (riv > 0.02) {
      Det g = detPlanar(wp, 6.0, 2.2, 0.9, 0.4);
      gravel *= mix(vec3(1.0), g.c, near);
      // bars sorted by the floods: sand, grit and cobble, damp near the channel
      gravel *= 0.62 + 0.5 * smoothstep(0.3, 0.7, vnoise(wp.xz * 0.11) * 0.6 + vnoise(wp.xz * 0.45) * 0.4) + 0.14 * (vnoise(wp.xz * 3.1) - 0.5);
      P = mix(P, g.p * near, riv); rgh = mix(rgh, g.r, riv * near);
    }
  }
#endif
  vec3 c = mix(talus, soil, aSoil);
  // moss and turf catch on ledges and in the joints of the lower cliffs
  float moss = (1.0 - cone) * smoothstep(0.42, 0.75, st.y * 0.5 + n2 * 0.4 + (n.y - 0.45) * 0.6) * (0.35 + 0.65 * veg);
  rock = mix(rock, mix(srgb(vec3(0.42, 0.37, 0.13)), srgb(vec3(0.27, 0.32, 0.11)), n3), moss * 0.75);
  c = mix(c, meadow, aVeg);
  c = mix(c, forest, fst);
  c = mix(c, rock, aRock);
#ifdef USE_DETAIL
  P = mix(P, dRock.p, aRock); rgh = mix(rgh, dRock.r, aRock);
#endif

  // River gravel bars (braided glacial rivers are wide and grey; in a canyon the river runs over rock)
  c = mix(c, srgb(vec3(0.30, 0.27, 0.2)), smoothstep(0.15, 0.4, cov.a) * (1.0 - riv) * 0.2 * valley);
  c = mix(c, gravel, riv * 0.85);

  // --- snow & ice -------------------------------------------------------------
  vec3 snowCol = srgb(vec3(0.93, 0.95, 0.985));
  float seasonal = smoothstep(uSnowline - 120.0 + (n1 - 0.5) * 400.0, uSnowline + 150.0, h);
  // satellite snow patches survive the summer only up high (perennial snowfields)
  float perennial = uSeason < 0.5 ? smoothstep(1500.0, 1750.0, hj) : smoothstep(2000.0, 2300.0, hj);
  float snow = max(smoothstep(0.3, 0.75, cov.b + (n2 - 0.5) * 0.35) * perennial, seasonal);
  if (uSeason > 1.5) snow = max(snow, smoothstep(0.45, 0.25, slope) * smoothstep(uSnowline - 200.0, uSnowline + 200.0, h));
  float white = max(snow, glacier);
  // Rock shows where the imagery saw it, where it is too steep to hold snow, and
  // the snowline between them follows the ledges: white on the treads, dark on
  // the risers. That banding is what makes the mountain read as Rainier.
  float ledge = st.y - 0.45;
  float bare = 0.0;
  if (h > 1500.0) {
    float bareAt = satRock * 1.05 + smoothstep(0.18, 0.5, slope) * 0.85 + 0.1 + (0.5 - fbm3(wp.xz * 0.011)) * 0.5 + (0.5 - fbm3(vec3(wp.x, wp.y * 0.6, wp.z).xz * 0.047 + wp.y * 0.021)) * 0.42 - ledge * 0.2 - gl.z * 0.9;   // snow lies in the gullies, ribs blow clear
    bare = smoothstep(0.5, 0.76, bareAt) * smoothstep(1500.0, 1900.0, h) * (uSeason > 1.5 ? smoothstep(0.35, 0.6, slope) * 0.6 : 1.0);
  }
  bare *= 1.0 - 0.8 * smoothstep(4050.0, 4250.0, h);
  vec3 bareRock = mix(rock, talus * mix(1.0, 0.8, cone), (1.0 - smoothstep(0.12, 0.35, slope)) * 0.7);
  c = mix(c, bareRock, bare * white * smoothstep(1500.0, 1900.0, h));
  snow *= 1.0 - bare;
  glacier *= 1.0 - bare;
  // Glaciers: late-season firn up high, bare grey-blue ice lower down, and
  // crevasse fields wherever the ice steepens (icefalls, the Nisqually and
  // Cowlitz headwalls) as long cracks across the flow, blue in their depths.
  vec3 ice = snowCol;
  float debris = 0.0;
  if (glacier > 0.001) {
  float steep = smoothstep(0.03, 0.12, slope);
  float field = steep * smoothstep(0.32, 0.56, fbm3(wp.xz * 0.004 + 4.1));
  float along = dot(wp.xz, fall2), across = dot(wp.xz, vec2(-fall2.y, fall2.x));
  // one crack per 14 x 60 m cell, staggered en echelon, each a slightly bowed slot a few metres wide
  vec2 cc = vec2(along / 14.0 + 0.6 * vnoise(wp.xz * 0.02), across / 60.0);
  cc.y += 0.5 * mod(floor(cc.x), 2.0);
  vec2 ci = floor(cc), cf = fract(cc);
  float r1 = hash12(ci), r2 = hash12(ci + 3.7), r3 = hash12(ci + 9.1);
  float du = abs(cf.x - (0.3 + 0.4 * r1) - sin(cf.y * 3.1416 + r2 * 6.0) * 0.14);
  float len = 0.34 + 0.16 * r3, wide = (0.05 + 0.09 * r2) * (1.0 - smoothstep(len - 0.2, len, abs(cf.y - 0.5)));
  float aa = clamp(fw / 14.0, 0.02, 0.4);
  float crack = (1.0 - smoothstep(wide - aa * 0.5, wide + aa, du)) * step(0.12, r3) * step(0.001, wide);
  float crev = field * mix(0.16, crack, 1.0 - smoothstep(1.5, 5.5, fw));
  float lowIce = 1.0 - smoothstep(2100.0, 2700.0, hj);
  // wind and melt texture on the firn, and dust in late summer
  float sast = fbm3(vec2(along * 0.012, across * 0.05));
  vec3 firn = mix(snowCol, srgb(vec3(0.82, 0.83, 0.83)), (1.0 - smoothstep(2700.0, 3700.0, h)) * smoothstep(0.35, 0.65, sast) * autumn * 0.8);
  firn *= 0.9 + 0.12 * sast;
  vec3 bareIce = mix(srgb(vec3(0.66, 0.71, 0.75)), srgb(vec3(0.50, 0.49, 0.47)), smoothstep(0.4, 0.7, n2) * 0.7);
  ice = mix(firn, bareIce, lowIce);
  ice = mix(ice, srgb(vec3(0.27, 0.42, 0.55)), crev * 0.8);
  // rubble-covered snouts
  debris = max(smoothstep(1900.0, 1500.0, h) * smoothstep(0.35, 0.6, n1 + 0.2), satW * (1.0 - smoothstep(0.35, 0.62, sl)) * lowIce);
  ice = mix(ice, talus * 0.8, debris * 0.9);
  }
#ifdef USE_DETAIL
  if (near > 0.0 && max(snow, glacier) > 0.02) {
    Det s = detPlanar(wp, 5.0, 4.5, 0.35, 0.2);
    snowCol *= mix(vec3(1.0), s.c, near * 0.35); ice *= mix(vec3(1.0), s.c, near * 0.35);
    P = mix(P, s.p * near, max(snow, glacier));
  }
#endif
  rgh = mix(rgh, 0.72, max(snow, glacier));
  c = mix(c, snowCol, snow);
  c = mix(c, ice, glacier * 0.95);
  gSnowSpec = clamp(max(snow, glacier * (1.0 - debris)), 0.0, 1.0);

#ifdef USE_SAT
  // Beyond the scanned near field the ground takes its broad colour from the
  // Sentinel-2 mosaic (stands, moraines, river bars) while our own materials
  // keep supplying everything finer than its 10 m pixels.
  float w = smoothstep(70.0, 420.0, camDist) * satW;
  if (w > 0.0) {
    float cl = max(luma(c), 1e-3);
    float white2 = max(snow, glacier);
    // the satellite saw summer: autumn meadows keep our reds and golds, shaded by its pattern
    float keep = aVeg * (1.0 - fst) * autumn;
    vec3 target = mix(sat, c * clamp(sl / cl, 0.7, 1.35), keep);
    // rock keeps its strata and joints, leaning toward the imagery's tone
    target = mix(target, c * mix(1.0, clamp(sl / cl, 0.6, 1.5), 0.45), max(max(aRock, bare), 0.65 * (1.0 - aVeg) * smoothstep(1500.0, 1800.0, h)) * (1.0 - fst * 0.5));
    // snow is blown out in the imagery: keep ours
    target = mix(target, c, white2);
    // Its early-summer snowbanks have melted out by September: nothing bare may outshine our own ground.
    // (Swapping in our ground above some brightness instead leaves every old snowbank a white rim.)
    float tl = max(luma(target), 1e-3), top = max(cl * 1.15, 0.05);
    float melted = smoothstep(0.42, 0.65, sl) * (1.0 - white2) * autumn;
    target *= mix(1.0, min(1.0, top / tl), (1.0 - white2) * autumn);
    target = mix(target, c, melted);
    c = mix(c, target, w * uSatMix);
  }
#endif
  // Distant forest: the speckle of single crowns and the shadowed gaps between
  // them, faded out once a crown is smaller than a pixel.
  {
    float crown = 7.0;
    float vis = (1.0 - smoothstep(0.35, 0.9, fmin / crown)) * smoothstep(uTreeFar * 0.45, uTreeFar * 0.9, camDist);
    float cover = fst * (1.0 - snow) * (1.0 - glacier);
    if (vis * cover > 0.01) {
      vec2 cl = cells(wp.xz / crown);
      vec2 cl2 = cells(wp.xz / (crown * 2.3) + 5.7);
      float body = 1.0 - smoothstep(0.25, 0.75, cl.x);            // lit crown vs gap
      float big = 1.0 - smoothstep(0.35, 0.9, cl2.x);              // clumps of taller trees
      c *= mix(1.0, mix(0.42, 1.22, body) * mix(0.85, 1.12, big) * (0.9 + 0.2 * cl.y), vis * cover * 0.85);
    }
  }
  // the ledges catch light and shade even where the mesh is too coarse to have them
  float shelf = max(aRock, bare) * (1.0 - max(snow, glacier));
  c *= mix(1.0, 0.72 + 0.5 * st.y, shelf * 0.7);
  gRock = max(aRock, bare);
  gRough = rgh;
  gP = P + vec3(gl.x, 0.0, gl.y) * mix(1.0, 0.45, max(snow, glacier)) * (1.0 - aVeg * 0.6);
  return c;
}
`;

export class Terrain {
  constructor(hf, atmo, { levels = 8, N = 128, base = 4, detail = null, satellite = null } = {}) {
    this.hf = hf;
    this.levels = levels;
    this.N = N;
    this.base = base;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    this.meshes = [];
    this.focus = { value: new THREE.Vector3() };
    this.treeFar = { value: 1200 };
    const geo = gridGeometry(N);
    const shared = {
      uHeight: { value: hf.heightTex },
      uHF: { value: new THREE.Vector2(hf.half, hf.cell) },
      uHFf: { value: new THREE.Vector2(hf.half, hf.cell) },
      uCover: { value: hf.coverTex },
      uFocus: this.focus,
      uHalfN: { value: N / 2 },
      uMorphR: { value: Math.floor(N * 0.12) },
      uTreeFar: this.treeFar,
      uTrail: { value: null },
      uMosaic: { value: mosaicTexture() },
      uPatch: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(1e9, 1e9, 1e9, 1e9)) },
    };
    if (detail) {
      shared.uDetC = { value: detail.color };
      shared.uDetN = { value: detail.normal };
    }
    if (hf.detailTex) {
      shared.uRelief = { value: hf.detailTex };
      shared.uReliefCell = { value: hf.dCell };
    }
    if (satellite) {
      shared.uSat = { value: satellite };
      shared.uSatGain = { value: 1.0 };
      shared.uSatMix = { value: 1.0 };
    }
    this.shared = shared;
    this._material = (hole, patch) => {
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      mat.defines = {};
      if (detail) mat.defines.USE_DETAIL = '';
      if (satellite) mat.defines.USE_SAT = '';
      if (hf.detailTex) mat.defines.USE_RELIEF = '';
      if (patch) mat.defines.USE_PATCH = '';
      stylize(mat, atmo, {
        key: `terrain${patch ? '-patch' : ''}${detail ? '-detail' : ''}${satellite ? '-sat' : ''}${hf.detailTex ? '-relief' : ''}`,
        uniforms: { ...shared, uHole: hole },
        vertexPars: `${patch ? 'attribute float aWet; varying float vWet; varying vec3 vPN;' : ''}${HEIGHT_GLSL}
          uniform vec3 uFocus; uniform float uHalfN; uniform float uMorphR;
          #ifdef USE_RELIEF
          uniform sampler2D uRelief; uniform float uReliefCell;
          // fine relief (m); coarse rings read a mip level matched to their spacing
          float reliefAt(vec2 w, float spacing) {
            vec2 uv = (w + uHF.x) / (2.0 * uHF.x);
            if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 0.0;
            return (textureLod(uRelief, uv, max(0.0, log2(spacing / uReliefCell))).r * 255.0 - 128.0) * 0.1;
          }
          #endif`,
        vertexEnd: patch ? 'vPN = normalize(mat3(modelMatrix) * normal); vWet = aWet;' : '',
        vertexBegin: patch ? '' : /* glsl */ `
          float sp = modelMatrix[0][0];
          vec2 ctr = vec2(modelMatrix[3][0], modelMatrix[3][2]);
          vec2 grid = position.xz;
          vec2 wxz = ctr + grid * sp;
          vec2 dd = abs(wxz - uFocus.xz) / sp;
          float m = clamp((max(dd.x, dd.y) - (uHalfN - 1.0 - uMorphR)) / uMorphR, 0.0, 1.0);
          grid -= fract(grid * 0.5) * 2.0 * m;
          wxz = ctr + grid * sp;
          float hgt = heightAt(wxz);
          #ifdef USE_RELIEF
            hgt += reliefAt(wxz, sp);
          #endif
          transformed = vec3(grid.x, hgt + position.y * sp * 1.5, grid.y);
        `,
        fragmentPars: (patch ? 'varying float vWet; varying vec3 vPN;\n' : '') + 'uniform vec4 uShore;\n' + TERRAIN_FRAG + WET_PARS,
        normalFragment: /* glsl */ `
          vec2 tuv = (vWorldPos.xz + uHFf.x) / (2.0 * uHFf.x);
          vec3 tn; tn.xz = texture(uCover, vec3(tuv, 2.0)).rg * 2.0 - 1.0;
          tn.y = sqrt(max(0.02, 1.0 - dot(tn.xz, tn.xz)));
          // dither the 8-bit normals: on smooth snow their steps show as contour lines
          tn.xz += (vec2(hash12(gl_FragCoord.xy), hash12(gl_FragCoord.yx + 7.1)) - 0.5) * (2.0 / 255.0);
          tn = normalize(tn);
          #ifdef USE_RELIEF
          {
            // the lidar relief's slope: gullies, moraines, rock steps, at a scale matched to distance
            float rl = max(0.0, log2(length(vWorldPos - cameraPosition) * 0.0016));
            float e = uReliefCell * exp2(rl);
            vec2 du = vec2(e / (2.0 * uHFf.x), 0.0);
            float hx = (textureLod(uRelief, tuv + du.xy, rl).r - textureLod(uRelief, tuv - du.xy, rl).r) * 25.5 / (2.0 * e);
            float hz = (textureLod(uRelief, tuv + du.yx, rl).r - textureLod(uRelief, tuv - du.yx, rl).r) * 25.5 / (2.0 * e);
            tn = normalize(vec3(tn.x - hx * tn.y, tn.y, tn.z - hz * tn.y));
          }
          #endif
          #ifdef USE_PATCH
          {
            // the wall's broken faces catch the light one by one
            vec3 fN = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
            if (dot(fN, vPN) < 0.0) fN = -fN;
            tn = normalize(mix(normalize(vPN), fN, 0.6 * gRock));
          }
          #endif
          tn = normalize(tn + gP);
          normal = normalize((viewMatrix * vec4(tn, 0.0)).xyz);
        `,
        canopy: 'gFst',
        lightsEnd: /* glsl */ `
          #ifdef USE_PATCH
          if (vWet > 0.01) {
            // wet stone: nearly black, with the sky and the sun sliding over it
            vec3 Vw = normalize(cameraPosition - vWorldPos), Nw = normalize((vec4(normal, 0.0) * viewMatrix).xyz + vPN * 1.5);
            vec3 R = reflect(-Vw, Nw);
            float fr = 0.04 + 0.96 * pow(1.0 - max(dot(Nw, Vw), 0.0), 5.0);
            vec3 sky = skyColor(normalize(vec3(R.x, abs(R.y) + 0.05, R.z))) * smoothstep(-0.15, 0.5, R.y);
            sky = mix(sky, vec3(dot(sky, vec3(0.3, 0.55, 0.15))), 0.65);
            vec4 met_ = screenMirror(vWorldPos, R);
            reflectedLight.indirectDiffuse += mix(sky, met_.rgb, met_.a) * fr * 0.5 * vWet;
          }
          #endif
          { vec3 nW_ = normalize((vec4(normal, 0.0) * viewMatrix).xyz); float canopy_ = gFst; ${WET_LIGHT} }
          if (gSnowSpec > 0.01) {
            // snow and ice: close up, glints off single crystals
            vec3 Vw = normalize(cameraPosition - vWorldPos);
            vec3 Nw = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
            float nh = max(dot(Nw, normalize(Vw + uSunDir)), 0.0);
            float nearG = 1.0 - smoothstep(30.0, 300.0, length(vWorldPos - cameraPosition));
            // one crystal per cell, a point about a pixel across; cells double with distance so they never swarm
            float gd = length(vWorldPos - cameraPosition), gl = max(floor(log2(max(gd, 0.5) * 0.9)), -1.0);
            vec2 gq = vWorldPos.xz * (42.0 / exp2(gl)), gc = floor(gq);
            float gh = hash12(gc + gl * 17.0);
            float gr = length(gq - gc - 0.25 - 0.5 * vec2(fract(gh * 91.7), fract(gh * 37.3)));
            float glint = step(0.985, gh) * smoothstep(0.24, 0.05, gr) * pow(nh, 8.0) * 22.0 * nearG
              * smoothstep(0.2, 0.9, sin(gh * 4000.0 + dot(cameraPosition, vec3(3.1, 2.3, 2.7))) );
            reflectedLight.directDiffuse *= 1.0 + gSnowSpec * glint * 3.2;
          }`,
        colorFragment: /* glsl */ `
          #ifndef USE_PATCH
          for (int i = 0; i < 4; i++) if (all(greaterThan(vWorldPos.xz, uPatch[i].xy)) && all(lessThan(vWorldPos.xz, uPatch[i].zw))) discard;
          #endif
          if (uHole.x < uHole.z && all(greaterThan(vWorldPos.xz, uHole.xy)) && all(lessThan(vWorldPos.xz, uHole.zw))) discard;
          {
            vec2 tuv2 = (vWorldPos.xz + uHFf.x) / (2.0 * uHFf.x);
            vec3 tn2; tn2.xz = texture(uCover, vec3(tuv2, 2.0)).rg * 2.0 - 1.0;
            tn2.y = sqrt(max(0.02, 1.0 - dot(tn2.xz, tn2.xz)));
            tn2 = normalize(tn2);
            #ifdef USE_RELIEF
            {
              // ledges and gullies the 20 m normals miss, so rock lands on the steep parts
              float e = uReliefCell * max(1.0, length(vWorldPos - cameraPosition) * 0.0012);
              float rl = log2(e / uReliefCell);
              vec2 du = vec2(e / (2.0 * uHFf.x), 0.0);
              float hx = (textureLod(uRelief, tuv2 + du.xy, rl).r - textureLod(uRelief, tuv2 - du.xy, rl).r) * 25.5 / (2.0 * e);
              float hz = (textureLod(uRelief, tuv2 + du.yx, rl).r - textureLod(uRelief, tuv2 - du.yx, rl).r) * 25.5 / (2.0 * e);
              tn2 = normalize(vec3(tn2.x - hx * tn2.y, tn2.y, tn2.z - hz * tn2.y));
            }
            #endif
            #ifdef USE_PATCH
              vec3 gfN = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
              tn2 = normalize(normalize(vPN) + (dot(gfN, vPN) < 0.0 ? -gfN : gfN) * 0.8);
            #endif
            diffuseColor.rgb = terrainAlbedo(vWorldPos, tn2, length(vWorldPos - cameraPosition));
            {
              // the lake's margin: a dark wet line the ripples keep, then washed gravel grading into turf
              float up_ = vWorldPos.y - uShore.w, near_ = 1.0 - smoothstep(uShore.z * 0.95, uShore.z, distance(vWorldPos.xz, uShore.xy));
              if (near_ > 0.0 && up_ < 1.2 && up_ > -3.0 && uSeason < 1.5) {
                float n_ = vnoise(vWorldPos.xz * 0.9) * 0.6 + vnoise(vWorldPos.xz * 4.3) * 0.4;
                vec2 gp = vWorldPos.xz * 6.0 + vec2(vnoise(vWorldPos.xz * 2.3), vnoise(vWorldPos.zx * 2.3 + 5.0)) * 5.0, gi = floor(gp), gf = fract(gp) - 0.5;
                float peb = hash12(gi), pd = length(gf + (vec2(hash12(gi + 3.1), hash12(gi + 7.7)) - 0.5) * 0.7) / (0.1 + 0.36 * peb * peb);
                float stone = (1.0 - smoothstep(0.7, 1.0, pd)) * (1.0 - smoothstep(8.0, 30.0, length(vWorldPos - cameraPosition)));
                vec3 grav = vec3(0.1, 0.092, 0.078) * (0.6 + 0.6 * n_);
                grav = mix(grav, vec3(0.125, 0.12, 0.11) * (0.5 + 0.8 * hash12(gi + 1.3)), stone * 0.7);
                diffuseColor.rgb = mix(diffuseColor.rgb, grav, near_ * (1.0 - smoothstep(0.2, 0.62, up_ + (n_ - 0.5) * 0.5)) * 0.9);
                diffuseColor.rgb *= mix(1.0, 0.4, near_ * (1.0 - smoothstep(0.04, 0.2, up_ + (n_ - 0.5) * 0.12)));
              }
            }
            #ifndef USE_PATCH
              if (gSnowSpec < 0.3) wetGround(vWorldPos, 0.35 * gFst, tn2.y * (1.0 - 0.06 * max(gVeg, gFst)), length(vWorldPos - cameraPosition), diffuseColor.rgb);
              // moss, turf and litter soak it up: they darken but do not shine
              gRough = mix(gRough, max(gRough, 0.78), max(gFst, gVeg) * (1.0 - gPuddle));
            #endif
            #ifdef USE_PATCH
            {
              // jointed andesite: blocks of every size, each at its own angle, with dark cracks between
              float am_ = max(gRock, 0.6) * smoothstep(0.86, 0.6, vPN.y);
              if (am_ > 0.01) {
                vec2 wq = abs(vPN.x) > abs(vPN.z) ? vWorldPos.zy : vWorldPos.xy;
                wq += (vec2(vnoise(wq * 0.35), vnoise(wq * 0.35 + 9.0)) - 0.5) * 2.2 + (vec2(vnoise(wq * 1.7), vnoise(wq * 1.7 + 5.0)) - 0.5) * 0.4;
                for (int o_ = 0; o_ < 2; o_++) {
                  vec2 sc_ = o_ == 0 ? vec2(0.42, 0.62) : vec2(1.25, 1.7), cq = wq * sc_ + float(o_) * 17.0, ci = floor(cq), cf = fract(cq);
                  float d1 = 9.0, d2 = 9.0; vec2 id_ = ci;
                  for (int j_ = -1; j_ <= 1; j_++) for (int i_ = -1; i_ <= 1; i_++) {
                    vec2 g_ = vec2(float(i_), float(j_)), h_ = vec2(hash12(ci + g_), hash12(ci + g_ + 31.7));
                    vec2 r_ = abs(g_ + h_ * 0.8 + 0.1 - cf); float dd = max(r_.x, r_.y) + 0.35 * min(r_.x, r_.y);
                    if (dd < d1) { d2 = d1; d1 = dd; id_ = ci + g_; } else d2 = min(d2, dd);
                  }
                  float fp_ = fwidth(cq.x) + fwidth(cq.y), fade_ = 1.0 - smoothstep(0.25, 0.9, fp_);
                  float crack_ = 1.0 - smoothstep(0.03, 0.13 + fp_ * 0.5, d2 - d1), tone_ = hash12(id_ + 3.3);
                  float k_ = am_ * fade_ * (o_ == 0 ? 1.0 : 0.65);
                  diffuseColor.rgb *= mix(1.0, (0.62 + 0.66 * tone_) * mix(1.0, 0.28, crack_), k_);
                  gP += (vec3(hash12(id_ + 7.1), hash12(id_ + 5.9), hash12(id_ + 1.7)) - 0.5) * 1.1 * k_;
                }
              }
            }
              diffuseColor.rgb *= mix(vec3(1.0), vec3(0.3, 0.31, 0.32), vWet * (0.35 + 0.65 * gRock));
            #endif
          }
        `,
      });
      return mat;
    };
    for (let i = 0; i < levels; i++) {
      const hole = { value: new THREE.Vector4(1, 1, -1, -1) };
      const mat = this._material(hole, false);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 20 + i;     // under the plants, nearest ring first: hidden ground is never shaded
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.matrixAutoUpdate = true;
      mesh.userData.hole = hole;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  /** The same ground material for a free-standing mesh (attributes: normal, aWet). */
  patchMaterial() {
    return (this._patchMat ||= this._material({ value: new THREE.Vector4(1, 1, -1, -1) }, true));
  }

  /** Cut these rectangles out of the clipmap: finer meshes stand there instead. */
  setPatches(list) {
    this.shared.uPatch.value.forEach((v, i) => {
      const p = list[i];
      if (p) v.set(p.x0 + 0.25, p.z0 + 0.25, p.x1 - 0.25, p.z1 - 0.25); else v.set(1e9, 1e9, 1e9, 1e9);
    });
  }

  update(focus) {
    this.focus.value.copy(focus);
    const N = this.N;
    let prev = null;
    for (let i = 0; i < this.levels; i++) {
      const s = this.base * 2 ** i;
      const snap = 2 * s;
      const cx = Math.round(focus.x / snap) * snap;
      const cz = Math.round(focus.z / snap) * snap;
      const m = this.meshes[i];
      m.position.set(cx, 0, cz);
      m.scale.set(s, 1, s);
      const hole = m.userData.hole.value;
      if (prev) {
        const e = prev.ext - 0.05;
        hole.set(prev.cx - e, prev.cz - e, prev.cx + e, prev.cz + e);
      } else {
        hole.set(1, 1, -1, -1);
      }
      prev = { cx, cz, ext: (N / 2) * s };
    }
  }
}

/**
 * Baked sun-occlusion for the whole park: a GPU pass marches every texel
 * toward the sun through the heightfield. Re-run when the sun moves.
 */
export class TerrainShadow {
  constructor(renderer, hf, atmo, size = 1024) {
    this.renderer = renderer;
    this.atmo = atmo;
    this.rt = new THREE.WebGLRenderTarget(size, size, {
      type: THREE.UnsignedByteType,
      format: THREE.RedFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uHeight: { value: hf.heightTex },
        uHF: { value: new THREE.Vector2(hf.half, hf.cell) },
        uSun: { value: new THREE.Vector3() },
        uRes: { value: size },
      },
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        ${NOISE_GLSL}
        ${HEIGHT_GLSL}
        uniform vec3 uSun; uniform float uRes;
        void main() {
          vec2 uv = gl_FragCoord.xy / uRes;
          vec2 p = uv * 2.0 * uHF.x - uHF.x;
          float h0 = heightBilinear(p) + 3.0;
          float horiz = length(uSun.xz);
          vec2 dir = uSun.xz / max(horiz, 1e-4);
          float tanEl = uSun.y / max(horiz, 1e-4);
          float vis = 1.0;
          float t = 25.0;
          for (int i = 0; i < 110; i++) {
            vec2 q = p + dir * t;
            if (abs(q.x) > uHF.x || abs(q.y) > uHF.x) break;
            float diff = h0 + t * tanEl - heightBilinear(q);
            vis = min(vis, clamp(diff / (t * 0.045 + 6.0) + 0.5, 0.0, 1.0));
            if (vis <= 0.0) break;
            t = t * 1.055 + 12.0;
          }
          gl_FragColor = vec4(vec3(vis), 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.last = new THREE.Vector3(0, -1, 0);
    atmo.uniforms.uTerrainShadow.value = this.rt.texture;
  }

  update(force = false) {
    const d = this.atmo.lightDir;
    if (!force && d.angleTo(this.last) < 0.004) return;
    this.last.copy(d);
    this.mat.uniforms.uSun.value.copy(d);
    const r = this.renderer;
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.rt);
    r.render(this.scene, this.cam);
    r.setRenderTarget(prev);
  }
}
