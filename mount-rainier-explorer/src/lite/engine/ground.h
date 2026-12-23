// What the ground looks like at a point: a port of the terrain shader (world/terrain.js, world/mosaic.js).
#pragma once
#include "world.h"
struct Layers {                             // scanned ground: 8 layers, colour (8-bit sqrt) and normal xy + roughness, with mips
  enum { N = 512, LV = 10 }; u8 *c[8][LV], *n[8][LV]; f3 mean[8];
  void init(const u8 *rgb, const u8 *nrm, u8 *lin) { // lin: scratch
    for (int l = 0; l < 8; l++) {
      c[l][0] = alloc(N * N * 4); n[l][0] = alloc(N * N * 4);
      for (int i = 0; i < N * N; i++) { const u8 *p = rgb + (l * N * N + i) * 3, *q = nrm + (l * N * N + i) * 4; u8 *o = c[l][0] + i * 4, *m = n[l][0] + i * 4;
        for (int k = 0; k < 3; k++) o[k] = lin[p[k]]; o[3] = 255; m[0] = q[0]; m[1] = q[1]; m[2] = q[3]; m[3] = 255; }
      for (int v = 1; v < LV; v++) { int s = N >> v, w = s * 2; c[l][v] = alloc(s * s * 4); n[l][v] = alloc(s * s * 4);
        for (int j = 0; j < s; j++) for (int i = 0; i < s; i++) for (int k = 0; k < 3; k++) { const u8 *p = c[l][v - 1] + (j * 2 * w + i * 2) * 4 + k, *q = n[l][v - 1] + (j * 2 * w + i * 2) * 4 + k; int o = (j * s + i) * 4 + k;
          float a = p[0], b = p[4], d = p[w * 4], e = p[w * 4 + 4]; c[l][v][o] = (u8)(sqf((a * a + b * b + d * d + e * e) * 0.25f) + 0.5f); n[l][v][o] = (q[0] + q[4] + q[w * 4] + q[w * 4 + 4] + 2) >> 2; } }
      const u8 *p = c[l][LV - 1]; mean[l] = maxf(f3{p[0] * p[0] / 65025.f, p[1] * p[1] / 65025.f, p[2] * p[2] / 65025.f}, 0.015f);
    }
  }
  void tap(int l, int lv, float u, float v, float *o) const {  // rgb (linear), nx, ny (-1..1), rough
    int s = N >> lv; float x = fract(u) * s - 0.5f, y = (1 - fract(v)) * s - 0.5f, ix = flr(x), iy = flr(y), a = x - ix, b = y - iy; int m = s - 1, i0 = (int)ix & m, i1 = (i0 + 1) & m, j0 = (int)iy & m, j1 = (j0 + 1) & m;
    int k[4] = {(j0 * s + i0) * 4, (j0 * s + i1) * 4, (j1 * s + i0) * 4, (j1 * s + i1) * 4}; float w[4] = {(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b}, r[6] = {0, 0, 0, 0, 0, 0};
    for (int t = 0; t < 4; t++) { const u8 *p = c[l][lv] + k[t], *q = n[l][lv] + k[t]; for (int e = 0; e < 3; e++) { r[e] += p[e] * w[t]; r[e + 3] += q[e] * w[t]; } }
    for (int e = 0; e < 3; e++) o[e] = r[e] * r[e] * (1.f / 65025); o[3] = r[3] * (2.f / 255) - 1; o[4] = r[4] * (2.f / 255) - 1; o[5] = r[5] * (1.f / 255);
  }
};
struct Det { f3 c, p; float l, r; };
INL void cells(float x, float y, float &d, float &id) {
  float cx = flr(x), cy = flr(y), bd = 9; int bi = 0, bj = 0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { int a = (int)cx + i, b = (int)cy + j; float dx = x - a - lat(a, b), dy = y - b - lat(a + 91, b + 37), q = dx * dx + dy * dy; if (q < bd) { bd = q; bi = a; bj = b; } }
  d = sqf(bd); id = lat(bi + 53, bj + 11);
}
struct Ground {
  const World *W; const Layers *L;
  Det out(const float *a, f3 p, int l, float keep) const { f3 m = L->mean[l], k = {a[0] / m.x, a[1] / m.y, a[2] / m.z}; float q = k.x * 0.3f + k.y * 0.59f + k.z * 0.11f; return {mix(v3(q), k, keep), p, q, a[5]}; }
  static int lvl(float texel, float scale) { return clampi((int)(log2f_(mx(texel * Layers::N / scale, 1e-3f)) + 0.35f), 0, Layers::LV - 1); }
  Det planar(float x, float z, int l, float scale, float bump, float keep, float texel) const {
    float u = x / scale, v = z / scale, m = smooth(0.35f, 0.65f, vnoise(x * 1.3f / scale + l * 7.f, z * 1.3f / scale + l * 7.f)), a[6], b[6]; int lv = lvl(texel, scale);
    if (m < 0.99f) L->tap(l, lv, u, v, a);
    if (m > 0.01f) { L->tap(l, imx(lv - 1, 0), 0.63f * (0.8f * u + 0.6f * v) + 0.37f, 0.63f * (-0.6f * u + 0.8f * v) + 0.37f, b); float nx = b[3] * 0.8f - b[4] * 0.6f, ny = b[3] * 0.6f + b[4] * 0.8f; b[3] = nx; b[4] = ny; if (m < 0.99f) for (int k = 0; k < 6; k++) a[k] = mix(a[k], b[k], m); else for (int k = 0; k < 6; k++) a[k] = b[k]; }
    return out(a, f3{a[3], 0, -a[4]} * bump, l, keep);
  }
  Det tri(f3 wp, f3 n, int l, float scale, float bump, float keep, float texel) const {
    float bx = n.x * n.x, by = n.y * n.y, bz = n.z * n.z; bx = bx * bx * absf(n.x); by = by * by * absf(n.y); bz = bz * bz * absf(n.z); float s = 1 / (bx + by + bz); bx *= s; by *= s; bz *= s;
    f3 q = wp / scale, p = {0, 0, 0}; float a[6] = {0, 0, 0, 0, 0, 0}, t[6], all = 0; int lv = lvl(texel, scale);
    auto add = [&](float w, f3 d) { for (int k = 0; k < 6; k++) a[k] += t[k] * w; p += d * w; all += w; };
    if (bx > 0.06f) { L->tap(l, lv, q.z, q.y, t); add(bx, {0, t[4], t[3]}); }
    if (by > 0.06f) { L->tap(l, lv, q.x, q.z, t); add(by, {t[3], 0, -t[4]}); }
    if (bz > 0.06f) { L->tap(l, lv, q.x, q.y, t); add(bz, {t[3], t[4], 0}); }
    for (int k = 0; k < 6; k++) a[k] /= all; return out(a, p * bump, l, keep);
  }
  void strata(f3 wp, float fw, float &tone, float &ledge) const {
    float dip = wp.y + 42 * (vnoise(wp.x * 0.0021f, wp.z * 0.0021f) + 0.5f * vnoise(wp.x * 0.0067f, wp.z * 0.0067f)) + wp.x * 0.018f - wp.z * 0.011f, s = 0, l = 0, w = 0; const float TT[3] = {58, 21, 7}, KK[3] = {0.45f, 0.33f, 0.22f};
    for (int i = 0; i < 3; i++) { float T = TT[i], k = KK[i] * (1 - smooth(0.22f, 0.6f, fw / T)); if (k <= 0) continue; float u = dip / T + i * 3.7f, id = flr(u), f = u - id, al = vnoise((wp.x + wp.z) * 0.7f / (T * 5) + id * 13.1f, id * 7.7f); s += k * mix(lat((int)id, i), al, 0.55f); l += k * smooth(0.45f, 0.95f, f + (al - 0.5f) * 0.5f); w += k; }
    if (w > 0) { float q = mn(1, w * 1.6f); tone = mix(0.5f, s / w, q); ledge = mix(0.4f, l / w, q); } else { tone = 0.5f; ledge = 0.4f; }
  }
  f3 gullies(float x, float z, float fx, float fz, float fw, float steep) const {
    float px = -fz, pz = fx, t[4]; f3 o = {0, 0, 0}; float ka = 1 - smooth(9, 34, fw), kb = 1 - smooth(2, 9, fw);
    auto smear = [&](float X, float Z, float s, float ln, int ch) { float v = 0; for (int i = -2; i <= 2; i++) { W->mos((X + fx * i * ln) / s, (Z + fz * i * ln) / s, t); v += t[ch]; } return v * 0.2f; };
    if (ka > 0) { float a = smear(x + px * 7, z + pz * 7, 780, 34, 0), b = smear(x - px * 7, z - pz * 7, 780, 34, 0); o += f3{px * (b - a) * 14, pz * (b - a) * 14, a + b - 1} * ka; }
    if (kb > 0) { float a = smear(x + px * 1.7f, z + pz * 1.7f, 170, 9, 1), b = smear(x - px * 1.7f, z - pz * 1.7f, 170, 9, 1); o += f3{px * (b - a) * 7.5f, pz * (b - a) * 7.5f, (a + b - 1) * 0.6f} * kb; }
    return o * steep;
  }
  // the subalpine plant mosaic
  void mosaicAt(float x, float z, float h, float fw, float &huck, float &heath, f3 &col) const {
    float l[4], a[4], b[4], c[4]; W->mos(x / 1130 + 0.37f, z / 1130 + 0.37f, l); W->mos(x / 131, z / 131, a); W->mos((x * 0.8f - z * 0.6f) / 47 + 0.21f, (x * 0.6f + z * 0.8f) / 47 + 0.21f, b);
    if (fw < 1.5f) W->mos((x * 0.6f + z * 0.8f) / 12.7f + 0.63f, (z * 0.6f - x * 0.8f) / 12.7f + 0.63f, c); else c[0] = c[1] = c[2] = c[3] = 0.5f;
    float hi = smooth(1800, 2020, h + (a[2] - 0.5f) * 160), lo = 1 - smooth(1230, 1400, h), e = 0.025f + mn(fw * 0.02f + mx(fw - 0.3f, 0) * 0.07f, 0.2f), t = 0.585f + (0.5f - l[0]) * 0.16f + hi * 0.12f + lo * 0.1f;
    huck = smooth(t - e, t + e, a[0] * 0.42f + b[0] * 0.36f + c[0] * 0.22f); float th = 0.63f - hi * 0.13f; heath = smooth(th - e, th + e, a[1] * 0.4f + b[1] * 0.36f + c[1] * 0.24f) * (1 - huck);
    float tone = b[2] * 0.55f + c[2] * 0.45f; f3 bush, hc, gr;
    if (W->season == 0) { bush = mix(f3{0.045f, 0.082f, 0.024f}, f3{0.082f, 0.116f, 0.036f}, tone); hc = {0.042f, 0.06f, 0.022f}; gr = mix(f3{0.12f, 0.19f, 0.04f}, f3{0.2f, 0.23f, 0.065f}, b[3]); }
    else { bush = mix(f3{0.072f, 0.03f, 0.021f}, f3{0.112f, 0.036f, 0.023f}, smooth(0.3f, 0.85f, tone + (l[1] - 0.5f) * 0.4f)); bush = mix(bush, f3{0.19f, 0.086f, 0.026f}, smooth(0.66f - e, 0.7f + e, b[1] * 0.6f + c[3] * 0.4f)); hc = mix(f3{0.042f, 0.06f, 0.022f}, f3{0.085f, 0.074f, 0.034f}, c[2] * 0.6f);
      float g = a[3] * 0.45f + b[3] * 0.55f + (l[2] - 0.5f) * 0.3f; gr = mix(f3{0.105f, 0.118f, 0.036f}, f3{0.19f, 0.11f, 0.043f}, smooth(0.28f, 0.56f, g)); gr = mix(gr, f3{0.225f, 0.155f, 0.07f}, mx(smooth(0.58f, 0.84f, g), hi * 0.7f)); }
    col = mix(mix(gr, hc, heath), bush, huck) * (0.82f + 0.36f * c[3]);
  }
  struct Out { f3 c; f3 n; float fst, snow, veg; };
  // fw: size of the texel being painted; dist: how far off it is usually seen
  OUTL Out at(f3 wp, f3 n, f3 ns, const float *cov, f3 sat3, float fw, float dist) const {
    float x = wp.x, z = wp.z, h = wp.y, slope = 1 - ns.y, n1 = fbm3(x * 0.004f, z * 0.004f), n2 = vnoise(x * 0.03f, z * 0.03f), n3 = fw < 2 ? mix(0.5f, vnoise(x * 0.35f, z * 0.35f), 1 - smooth(0.6f, 2, fw)) : 0.5f, hj = h + (n1 - 0.5f) * 220, autumn = W->season == 1, glacier = cov[4];
    float alpine = smooth(1900, 2250, hj), veg = smooth(0.08f, 0.55f, cov[1]) * (1 - alpine * 0.75f), fst = smooth(0.12f, 0.5f, cov[0]), park = smooth(1420, 1580, hj) * (1 - alpine); veg = mx(veg, fst * park * 0.95f); fst *= 1 - park * 0.85f;
    float valley = 1 - smooth(0.12f, 0.3f, slope), riv = smooth(0.62f, 0.9f, cov[3] + (n3 - 0.5f) * 0.25f) * valley, aSoil = smooth(1700, 1150, h) * 0.7f, aRock = smooth(0.36f, 0.56f, slope + (n1 - 0.5f) * 0.25f + (n3 - 0.5f) * 0.12f), aVeg = veg * (1 - smooth(0.38f, 0.56f, slope + (n3 - 0.5f) * 0.12f));
    aRock = mx(aRock * (1 - aVeg) * (1 - fst * 0.75f), smooth(0.52f, 0.7f, slope) * (1 - fst * 0.6f));
    float sl = luma(sat3), satRock = mx(1 - smooth(0.26f, 0.5f, sl), 0.8f * (1 - smooth(0.55f, 0.8f, sl)) * smooth(0.08f, 0.2f, sat3.x - sat3.z)), cone = smooth(1850, 2350, h);
    bool stony = aRock > 0.002f || h > 1500; float st = 0.5f, ledge = 0.4f; if (stony) strata(wp, fw, st, ledge);
    float patchy = !stony && (aVeg > 0.995f || fst > 0.995f) ? 0.5f : smooth(0.3f, 0.75f, fbm3(x * 0.003f + h * 0.004f, z * 0.003f));
    f3 rock = mix(SRGB(0.34, 0.32, 0.30), SRGB(0.60, 0.55, 0.48), st * 0.75f + patchy * 0.25f), cr = mix(SRGB(0.205, 0.178, 0.178), SRGB(0.44, 0.365, 0.335), st); cr = mix(cr, cr * f3{1.18f, 0.92f, 0.82f}, patchy * 0.7f); rock = mix(rock, cr, cone);
    float fl = 1 / sqf(n.x * n.x + n.z * n.z + 1e-8f), fx = n.x * fl, fz = n.z * fl, steepK = smooth(0.03f, 0.2f, slope) * smooth(1250, 1600, h) * (1 - fst); f3 gl = steepK > 0.01f ? gullies(x, z, fx, fz, fw, steepK) : v3(0); float gully = sat(0.5f + gl.z * 0.9f);
    f3 talus = mix(SRGB(0.37, 0.35, 0.33), SRGB(0.47, 0.44, 0.40), n2); talus = mix(talus, SRGB(0.35, 0.28, 0.26), smooth(0.35f, 0.7f, patchy) * (0.35f + 0.4f * cone)); talus *= 0.66f + 0.68f * gully; f3 soil = SRGB(0.36, 0.29, 0.21) * (0.85f + 0.3f * n3);
    float huck = 0, heath = 0; f3 meadow = v3(0); if (aVeg > 0.002f) mosaicAt(x, z, h, fw, huck, heath, meadow);
    float band = smooth(1150, 1350, hj) * (1 - smooth(1880, 2080, hj)); f3 tundra = mix(SRGB(0.46, 0.41, 0.30), SRGB(0.33, 0.34, 0.22), heath * 0.7f + 0.3f * n2), lowl = W->season == 0 ? SRGB(0.24, 0.33, 0.12) : mix(SRGB(0.44, 0.38, 0.19), SRGB(0.31, 0.33, 0.15), n2);
    meadow = mix(meadow, hj > 1600 ? tundra : lowl, (1 - band) * 0.8f);
    float under = 1 - smooth(25, 160, dist); f3 litter = mix(SRGB(0.33, 0.27, 0.18), SRGB(0.27, 0.17, 0.13), huck); float clump = fw < 0.9f ? mix(1, 0.55f + 0.75f * smooth(0.25f, 0.7f, vnoise(x * 0.9f, z * 0.9f)), (1 - smooth(0.25f, 0.9f, fw)) * (0.35f + 0.4f * huck)) : 1;
    meadow = mix(meadow * clump * 0.86f, mix(litter, meadow, 0.42f) * 0.8f, under);
    f3 canopy = mix(SRGB(0.075, 0.15, 0.10), SRGB(0.12, 0.20, 0.12), n1); canopy = mix(canopy, SRGB(0.13, 0.19, 0.12), smooth(1300, 1800, h) * 0.6f);
    f3 duff = mix(SRGB(0.27, 0.205, 0.145), SRGB(0.225, 0.2, 0.12), smooth(0.35f, 0.75f, n2)) * (0.75f + 0.4f * n3); float damp = fst * (1 - smooth(1150, 1500, h));
    if (damp > 0 && dist > 5) { float fv = 1 - smooth(0.35f, 1, fw * 1.15f), d = 0.5f, id = 0.5f; if (fv > 0) cells(x * 1.15f, z * 1.15f, d, id); float fa = mix(0.62f, (1.25f - d) * (0.7f + 0.5f * id), fv); duff = mix(duff, mix(f3{0.022f, 0.04f, 0.011f}, f3{0.04f, 0.056f, 0.014f}, n1) * fa * 1.25f, damp * mix(0.35f, 0.92f, smooth(8, 40, dist))); }
    f3 forest = mix(duff, canopy, smooth(500, 900, dist)), gravel = mix(SRGB(0.44, 0.42, 0.39), SRGB(0.33, 0.33, 0.32), n2) * (0.85f + 0.3f * n3), P = v3(0); float near = 1 - smooth(110, 240, dist); Det dR = {v3(1), v3(0), 1, 0.8f};
    if (aRock > 0.02f && dist < 2600) { float kn = 1 - smooth(90, 260, dist), kf = 1 - smooth(1300, 2600, dist); dR = tri(wp, n, 2, 27, 1.1f, 0.12f, fw); float bl = dR.l; dR.c = mix(v3(1), dR.c, 0.8f * kf); dR.p *= kf;
      if (kn > 0) { Det s = tri(wp, n, 2, 5.3f, 1, 0.12f, fw); dR.c *= mix(v3(1), s.c, kn * 0.85f); dR.p = dR.p * 0.7f + s.p * kn; dR.l = mix(bl, s.l, kn * 0.6f); } rock *= dR.c; }
    float tw = (1 - aRock) * (1 - aVeg) * (1 - fst);
    if (near > 0) {
      if (tw > 0.02f) { Det t = planar(x, z, 3, 3.4f, 1, 0.35f, fw), s = planar(x, z, 4, 2.6f, 0.8f, 0.5f, fw); talus *= mix(v3(1), t.c, near); soil *= mix(v3(1), s.c, near); aSoil = mix(aSoil, smooth(0.35f, 0.65f, aSoil + (1 - t.l) * 0.45f), near); P = mix(t.p, s.p, aSoil) * near; }
      if (aVeg > 0.02f) { Det m = planar(x, z, 0, 2.1f, 0.8f, 0.25f, fw); meadow *= mix(v3(1), m.c * (0.55f + 0.45f * m.l), near); P = mix(P, m.p * near, aVeg); }
      if (fst > 0.02f) { float mw = 0; f3 mc = v3(0), mp = v3(0);
        if (damp > 0.02f && dist < 60) { mw = smooth(0.75f, 0.9f, n.y) * damp * smooth(0.38f, 0.6f, vnoise(x * 0.55f, z * 0.55f) * 0.5f + vnoise(x * 1.9f, z * 1.9f) * 0.3f + 0.2f) * (1 - smooth(18, 60, dist)); if (mw > 0.01f) { Det m = planar(x, z, 7, 0.85f, 1.1f, 1, fw); mw = sat(mw + (m.l - 1) * 0.5f * mw * (1 - mw)); mc = mix(f3{0.022f, 0.034f, 0.009f}, f3{0.044f, 0.05f, 0.012f}, vnoise(x * 0.8f + 5, z * 0.8f + 5)) * m.c; mp = m.p; } }
        if (mw < 0.97f) { Det f = planar(x, z, 1, 2.6f, 0.9f, 0.22f, fw); forest *= mix(v3(1), f.c, near); P = mix(P, f.p * near, fst); } forest = mix(forest, mc, mw); P = mix(P, mp * near, mw * fst); }
      if (riv > 0.02f) { Det g = planar(x, z, 6, 2.2f, 0.9f, 0.4f, fw); gravel *= mix(v3(1), g.c, near); gravel *= 0.62f + 0.5f * smooth(0.3f, 0.7f, vnoise(x * 0.11f, z * 0.11f) * 0.6f + vnoise(x * 0.45f, z * 0.45f) * 0.4f) + 0.14f * (vnoise(x * 3.1f, z * 3.1f) - 0.5f); P = mix(P, g.p * near, riv); }
    }
    f3 c = mix(talus, soil, aSoil); float moss = (1 - cone) * smooth(0.42f, 0.75f, ledge * 0.5f + n2 * 0.4f + (n.y - 0.45f) * 0.6f) * (0.35f + 0.65f * veg); rock = mix(rock, mix(SRGB(0.42, 0.37, 0.13), SRGB(0.27, 0.32, 0.11), n3), moss * 0.75f);
    c = mix(c, meadow, aVeg); c = mix(c, forest, fst); c = mix(c, rock, aRock); P = mix(P, dR.p, aRock); c = mix(c, SRGB(0.30, 0.27, 0.2), smooth(0.15f, 0.4f, cov[3]) * (1 - riv) * 0.2f * valley); c = mix(c, gravel, riv * 0.85f);
    // snow and ice
    f3 snowC = SRGB(0.93, 0.95, 0.985); float seasonal = smooth(W->snowline - 120 + (n1 - 0.5f) * 400, W->snowline + 150, h), per = W->season == 0 ? smooth(1500, 1750, hj) : smooth(2000, 2300, hj), snow = mx(smooth(0.3f, 0.75f, cov[2] + (n2 - 0.5f) * 0.35f) * per, seasonal);
    if (W->season > 1) snow = mx(snow, smooth(0.45f, 0.25f, slope) * smooth(W->snowline - 200, W->snowline + 200, h));
    float white = mx(snow, glacier), bare = 0;
    if (h > 1500 && white > 0) { float ba = satRock * 1.05f + smooth(0.18f, 0.5f, slope) * 0.85f + 0.1f + (0.5f - fbm3(x * 0.011f, z * 0.011f)) * 0.5f + (0.5f - fbm3(x * 0.047f + h * 0.021f, z * 0.047f + h * 0.021f)) * 0.42f - (ledge - 0.45f) * 0.2f - gl.z * 0.9f; bare = smooth(0.5f, 0.76f, ba) * smooth(1500, 1900, h) * (W->season > 1 ? smooth(0.35f, 0.6f, slope) * 0.6f : 1); }
    bare *= 1 - 0.8f * smooth(4050, 4250, h); f3 br = mix(rock, talus * mix(1, 0.8f, cone), (1 - smooth(0.12f, 0.35f, slope)) * 0.7f); c = mix(c, br, bare * white * smooth(1500, 1900, h)); snow *= 1 - bare; glacier *= 1 - bare; f3 ice = snowC; float debris = 0;
    if (glacier > 0.001f) { float steep = smooth(0.03f, 0.12f, slope), field = steep * smooth(0.32f, 0.56f, fbm3(x * 0.004f + 4.1f, z * 0.004f + 4.1f)), al = x * fx + z * fz, ac = -x * fz + z * fx, cx = al / 14 + 0.6f * vnoise(x * 0.02f, z * 0.02f), cy = ac / 60; if (((int)flr(cx)) & 1) cy += 0.5f; int ci = (int)flr(cx), cj = (int)flr(cy); float fxx = cx - ci, fy = cy - cj, r1 = lat(ci, cj), r2 = lat(ci + 37, cj + 5), r3 = lat(ci + 71, cj + 19);
      float du = absf(fxx - (0.3f + 0.4f * r1) - sinf_(fy * PI + r2 * 6) * 0.14f), len = 0.34f + 0.16f * r3, wide = (0.05f + 0.09f * r2) * (1 - smooth(len - 0.2f, len, absf(fy - 0.5f))), aa = clampf(fw / 14, 0.02f, 0.4f), crack = wide > 0.001f && r3 > 0.12f ? 1 - smooth(wide - aa * 0.5f, wide + aa, du) : 0, crev = field * mix(0.16f, crack, 1 - smooth(1.5f, 5.5f, fw)), low = 1 - smooth(2100, 2700, hj), sast = fbm3(al * 0.012f, ac * 0.05f);
      f3 firn = mix(snowC, SRGB(0.82, 0.83, 0.83), (1 - smooth(2700, 3700, h)) * smooth(0.35f, 0.65f, sast) * autumn * 0.8f) * (0.9f + 0.12f * sast), bi = mix(SRGB(0.66, 0.71, 0.75), SRGB(0.50, 0.49, 0.47), smooth(0.4f, 0.7f, n2) * 0.7f); ice = mix(mix(firn, bi, low), SRGB(0.27, 0.42, 0.55), crev * 0.8f);
      debris = mx(smooth(1900, 1500, h) * smooth(0.35f, 0.6f, n1 + 0.2f), (1 - smooth(0.35f, 0.62f, sl)) * low); ice = mix(ice, talus * 0.8f, debris * 0.9f); }
    if (near > 0 && mx(snow, glacier) > 0.02f) { Det s = planar(x, z, 5, 4.5f, 0.35f, 0.2f, fw); snowC *= mix(v3(1), s.c, near * 0.35f); ice *= mix(v3(1), s.c, near * 0.35f); P = mix(P, s.p * near, mx(snow, glacier)); }
    c = mix(c, snowC, snow); c = mix(c, ice, glacier * 0.95f);
    float w = smooth(70, 420, dist);
    if (w > 0) { float cl = mx(luma(c), 1e-3f), wh = mx(snow, glacier), keep = aVeg * (1 - fst) * autumn; f3 t = mix(sat3, c * clampf(sl / cl, 0.7f, 1.35f), keep); t = mix(t, c * mix(1, clampf(sl / cl, 0.6f, 1.5f), 0.45f), mx(mx(aRock, bare), 0.65f * (1 - aVeg) * smooth(1500, 1800, h)) * (1 - fst * 0.5f)); t = mix(t, c, wh);
      float tl = mx(luma(t), 1e-3f), top = mx(cl * 1.15f, 0.05f), melted = smooth(0.42f, 0.65f, sl) * (1 - wh) * autumn; t *= mix(1, mn(1, top / tl), (1 - wh) * autumn); t = mix(t, c, melted); c = mix(c, t, w); }
    { float vis = (1 - smooth(0.35f, 0.9f, fw / 7)) * smooth(400, 800, dist), cv = fst * (1 - snow) * (1 - glacier); if (vis * cv > 0.01f) { float d, id, d2, i2; cells(x / 7, z / 7, d, id); cells(x / 16.1f + 5.7f, z / 16.1f + 5.7f, d2, i2); c *= mix(1, mix(0.42f, 1.22f, 1 - smooth(0.25f, 0.75f, d)) * mix(0.85f, 1.12f, 1 - smooth(0.35f, 0.9f, d2)) * (0.9f + 0.2f * id), vis * cv * 0.85f); } }
    c *= mix(1, 0.72f + 0.5f * ledge, mx(aRock, bare) * (1 - mx(snow, glacier)) * 0.7f);
    f3 N = norm(n + P + f3{gl.x, 0, gl.y} * (mix(1, 0.45f, mx(snow, glacier)) * (1 - aVeg * 0.6f)));
    return {maxf(c, 0), N, fst * (1 - white), clampf(mx(snow, glacier * (1 - debris)), 0, 1), aVeg};
  }
};
