// The lit ground around the eye, kept as nested squares of texels (each level twice as coarse and wide as the
// last). A block of texels is painted once when it comes near and relit when the sun has moved; drawing a
// pixel of ground is then one look-up.
#pragma once
#include "ground.h"
#include "clouds.h"
struct Light { f3 sun, sunC, up, down; float expo, dir2; f3 wood; float level() const { return expo * mx(luma(sunC) * mx(sun.y, 0.02f) + luma(up), 1e-9f); } };   // direction, irradiance, sky and ground light, exposure
struct TerrainShade {                       // height of the shadow over every point: below it, no sun
  enum { N = 1024 }; float *S; const World *W; f3 sun; bool ready = false;
  void init(const World *w) { W = w; S = (float *)alloc(N * N * 4); }
  void sweep(f3 s) {
    sun = s; float hl = sqf(s.x * s.x + s.z * s.z), tan = s.y / mx(hl, 1e-4f), c = 2 * W->half / N; const u16 *h = W->hm[1]; bool xm = absf(s.x) >= absf(s.z);
    float a = xm ? s.x : s.z, b = xm ? s.z : s.x, k = b / mx(absf(a), 1e-5f), drop = c * sqf(1 + k * k) * tan; int d = a > 0 ? 1 : -1, i = d > 0 ? N - 1 : 0;
    #define AT(i, j) (xm ? (j) * N + (i) : (i) * N + (j))
    for (int n = 0; n < N; n++, i -= d) for (int j = 0; j < N; j++) { float y = -1e4f; if (n) { float q = clampf(j + k, 0, N - 1.01f); int q0 = (int)q; float f = q - q0; y = mix(S[AT(i + d, q0)], S[AT(i + d, q0 + 1)], f) - drop; } S[AT(i, j)] = mx(World::hv(h[AT(i, j)]), y); }
    #undef AT
    ready = true;
  }
  float at(float x, float y, float z) const {
    float c = 2 * W->half / N, gx = clampf((x + W->half) / c - 0.5f, 0, N - 1.01f), gz = clampf((z + W->half) / c - 0.5f, 0, N - 1.01f); int i = (int)gx, j = (int)gz; float a = gx - i, b = gz - j; const float *p = S + j * N + i; const u16 *h = W->hm[1] + j * N + i;
    float s = mix(mix(p[0], p[1], a), mix(p[N], p[N + 1], a), b), g = mix(mix(World::hv(h[0]), World::hv(h[1]), a), mix(World::hv(h[N]), World::hv(h[N + 1]), a), b); return 1 - smooth(4, 26, (s - g) - mx(y - g, 0) * 0.8f);
  }
};
struct TreeShade { virtual float at(float x, float y, float z, float texel) const = 0; };
struct Clip {
  enum { N = 512, B = 32, NB = N / B, LV = 14 }; static constexpr float T0 = 0.0125f;
  struct Level { u32 *alb; u32 *nrm; u32 *lit; int bx, bz; int kx[NB * NB], kz[NB * NB]; volatile u8 ready[NB * NB]; u8 stale[NB * NB]; u8 want[NB * NB]; float ex[NB * NB], sc[NB * NB]; int nw, ns; } lv[LV];
  const World *W; Ground *G; TerrainShade *TS; Light *L; const TreeShade *trees = 0; const Clouds *cl = 0; int epoch = 0;
  static float texel(int l) { return T0 * (1 << l); }
  void init(const World *w, Ground *g, TerrainShade *t, Light *li) { W = w; G = g; TS = t; L = li; for (int l = 0; l < LV; l++) { Level &v = lv[l]; v.alb = (u32 *)alloc(N * N * 4); v.nrm = (u32 *)alloc(N * N * 4); v.lit = (u32 *)alloc(N * N * 4); v.bx = v.bz = 1 << 28; v.nw = v.ns = 0; for (int i = 0; i < NB * NB; i++) { v.ready[i] = v.stale[i] = v.want[i] = 0; v.kx[i] = 1 << 28; } } }
  // move the squares with the eye; blocks that come into view have to be painted
  void centre(float x, float z) {
    for (int l = 0; l < LV; l++) { Level &v = lv[l]; float s = texel(l) * B; int bx = (int)flr(x / s + 0.5f) - NB / 2, bz = (int)flr(z / s + 0.5f) - NB / 2; if (bx == v.bx && bz == v.bz) continue; v.bx = bx; v.bz = bz;
      for (int j = bz; j < bz + NB; j++) for (int i = bx; i < bx + NB; i++) { int k = (j & (NB - 1)) * NB + (i & (NB - 1)); if (v.kx[k] != i || v.kz[k] != j) { v.ready[k] = 0; v.kx[k] = i; v.kz[k] = j; if (!v.want[k]) v.nw++; v.want[k] = 1; if (v.stale[k]) { v.stale[k] = 0; v.ns--; } } } }
  }
  OUTL void paint(int l, int k) {
    Level &v = lv[l]; float t = texel(l), x0 = v.kx[k] * B * t, z0 = v.kz[k] * B * t, dist = t * 420; int ox = (k % NB) * B, oz = (k / NB) * B, m = clampi(l - 10, 0, World::MIPS - 1);
    // heights and cover on a coarser net when the texels are fine
    int st = t < 0.7f ? 4 : 1, g = B / st + 3; float hh[36 * 36], cc[36 * 36][5]; float sx = x0 + 0.5f * t - st * t;
    float e = st * t, zz = z0 + 0.5f * t - st * t;
    for (int j = 0; j < g; j++) for (int i = 0; i < g; i++) { float x = sx + i * e, z = zz + j * e; hh[j * g + i] = m > 0 ? W->heightMip(x, z, m) : W->height(x, z); W->coverAt(x, z, m, cc[j * g + i]); }
    const Lake *lk = 0; if (t < 3) { float cx = x0 + B * t * 0.5f, cz = z0 + B * t * 0.5f; for (int i = 0; i < nlake; i++) { float dx = cx - lake[i].x, dz = cz - lake[i].z, r = lake[i].r + B * t; if (dx * dx + dz * dz < r * r && (!lk || absf(hh[(g / 2) * g + g / 2] - lake[i].level) < absf(hh[(g / 2) * g + g / 2] - lk->level))) lk = &lake[i]; } }
    f3 slopeN; Seg near[96]; int nn = 0; if (t < 12) { int c0 = clampi((int)((x0 - 3 + W->half) / W->gcell), 0, World::GC - 1), c1 = clampi((int)((x0 + B * t + 3 + W->half) / W->gcell), 0, World::GC - 1), d0 = clampi((int)((z0 - 3 + W->half) / W->gcell), 0, World::GC - 1), d1 = clampi((int)((z0 + B * t + 3 + W->half) / W->gcell), 0, World::GC - 1);
      float cx = x0 + B * t * 0.5f, cz = z0 + B * t * 0.5f, rr = B * t * 0.71f + 4; if (W->nseg) for (int d = d0; d <= d1; d++) for (int c = c0; c <= c1; c++) for (u32 q = W->cellAt[d * World::GC + c]; q < W->cellAt[d * World::GC + c + 1] && nn < 96; q++) { const Seg &s = W->segs[W->cellSeg[q]]; if (segd(cx, cz, s) < rr + s.w * 0.5f) { bool dup = false; for (int a = 0; a < nn; a++) if (near[a].x0 == s.x0 && near[a].z0 == s.z0 && near[a].x1 == s.x1) dup = true; if (!dup) near[nn++] = s; } } }
    for (int j = 0; j < B; j++) for (int i = 0; i < B; i++) {
      float fi = (float)i / st + 1, fj = (float)j / st + 1; int a = (int)fi, b = (int)fj; float u = fi - a, w = fj - b; const float *h = hh + b * g + a; float x = x0 + (i + 0.5f) * t, z = z0 + (j + 0.5f) * t;
      float y, dx, dz, cv[5];
      if (st == 1) { y = h[0]; dx = (h[1] - h[-1]) / (2 * e); dz = (h[g] - h[-g]) / (2 * e); for (int c = 0; c < 5; c++) cv[c] = cc[b * g + a][c]; }
      else { y = mix(mix(h[0], h[1], u), mix(h[g], h[g + 1], u), w); auto gx = [&](const float *q) { return (q[1] - q[-1]) / (2 * e); }; auto gz = [&](const float *q) { return (q[g] - q[-g]) / (2 * e); };
        dx = mix(mix(gx(h), gx(h + 1), u), mix(gx(h + g), gx(h + g + 1), u), w); dz = mix(mix(gz(h), gz(h + 1), u), mix(gz(h + g), gz(h + g + 1), u), w);
        const float *c = cc[b * g + a]; for (int q = 0; q < 5; q++) cv[q] = mix(mix(c[q], c[q + 5], u), mix(c[q + g * 5], c[q + g * 5 + 5], u), w); }
      f3 n = norm({-dx, 1, -dz}); if (st == 1) { float r = t < 2.5f ? 1 : 2.5f / t, bx = (W->base(x + 20, z) - W->base(x - 20, z)) * 0.025f, bz = (W->base(x, z + 20) - W->base(x, z - 20)) * 0.025f; slopeN = norm({-mix(bx, dx, r), 1, -mix(bz, dz, r)}); } else slopeN = n;   // from afar the small relief no longer decides what lies where
      Ground::Out o = G->at({x, y, z}, n, slopeN, cv, W->satAt(x, z), t, dist);
      if (lk) { float up = y - lk->level, n_ = 1 - smooth(lk->r * 0.95f, lk->r, sqf((x - lk->x) * (x - lk->x) + (z - lk->z) * (z - lk->z))); if (n_ > 0 && up < 1.2f && up > -3 && W->season < 2) { // the lake's margin: a dark wet line, then washed gravel grading into turf
        float q = vnoise(x * 0.9f, z * 0.9f) * 0.6f + vnoise(x * 4.3f, z * 4.3f) * 0.4f; Det d = G->planar(x, z, 6, 1.7f, 0.8f, 0.5f, t); float k_ = n_ * (1 - smooth(0.2f, 0.62f, up + (q - 0.5f) * 0.5f)) * 0.9f; o.c = mix(o.c, f3{0.112f, 0.104f, 0.09f} * d.c * (0.6f + 0.6f * q), k_) * mix(1, 0.4f, n_ * (1 - smooth(0.04f, 0.2f, up + (q - 0.5f) * 0.12f))); } }
      if (nn) path(near, nn, x, z, t, dist, o);
      int q = (oz + j) * N + ox + i; f3 c = o.c; int r_ = (int)(sqf(sat(c.x)) * 255 + 0.5f), g_ = (int)(sqf(sat(c.y)) * 255 + 0.5f), b_ = (int)(sqf(sat(c.z)) * 255 + 0.5f);
      v.alb[q] = r_ | g_ << 8 | b_ << 16 | (u32)(int)(sat(o.fst) * 255) << 24;
      v.nrm[q] = (u32)((int)(clampf(o.n.x, -1, 1) * 127) + 128) | (u32)((int)(clampf(o.n.z, -1, 1) * 127) + 128) << 8 | (u32)(int)(sat(o.snow) * 255) << 16;
    }
    light(l, k); __atomic_store_n(&v.ready[k], (u8)1, __ATOMIC_RELEASE);
  }
  struct Lake { float x, z, r, level; } lake[64]; int nlake = 0;
  static float segd(float x, float z, const Seg &s) { float dx = s.x1 - s.x0, dz = s.z1 - s.z0, t = sat(((x - s.x0) * dx + (z - s.z0) * dz) / mx(dx * dx + dz * dz, 1e-6f)); dx = x - s.x0 - dx * t; dz = z - s.z0 - dz * t; return sqf(dx * dx + dz * dz); }
  void path(const Seg *s, int n, float x, float z, float t, float dist, Ground::Out &o) const {
    float wob = (vnoise(x * 1.7f, z * 1.7f) - 0.5f) * 0.55f + (vnoise(x * 6.1f, z * 6.1f) - 0.5f) * 0.22f; float d[6] = {9, 9, 9, 9, 9, 9}, wd[6] = {1, 1, 1, 1, 1, 1};
    for (int i = 0; i < n; i++) { float q = segd(x, z, s[i]) - s[i].w * 0.5f; if (q < d[s[i].type]) { d[s[i].type] = q; wd[s[i].type] = s[i].w; } }
    float aa = mx(t * 0.6f, 0.06f); f3 P = v3(0);
    static const u8 ORD[6] = {4, 3, 5, 2, 0, 1}; for (int o_ = 0; o_ < 6; o_++) { int k = ORD[o_]; float e = k == 1 || k == 2 ? wob * 0.18f : wob; if (d[k] > 1.6f + aa) continue; float in = 1 - smooth(-aa - 0.12f, aa + 0.12f, d[k] + e), rim = 1 - smooth(0, 0.9f, d[k] + e * 1.6f); f3 c;
      if (k == 3 || k == 4) { Det g = G->planar(x, z, 6, 1.9f, 1, 0.4f, t); float deep = smooth(0, -wd[k] * 0.35f, d[k] + e); c = SRGB(0.33, 0.31, 0.28) * g.c; { float far_ = smooth(1.2f, 3.5f, t); if (k == 4) c = mix(c * 1.5f, f3{0.02f, 0.036f, 0.03f} * mix(v3(1), g.c, 0.3f), smooth(-0.2f, 0.8f, -d[k] - wd[k] * 0.12f) * far_); else c *= mix(0.62f, 0.34f, deep); } P = g.p; o.c = mix(o.c, SRGB(0.38, 0.36, 0.33) * g.c * 0.8f, rim * 0.75f); }
      else if (k == 5) { Det g = G->planar(x, z, 6, 2.4f, 0.8f, 0.45f, t); c = mix(f3{0.085f, 0.078f, 0.07f}, f3{0.12f, 0.108f, 0.094f}, vnoise(x * 0.6f, z * 0.6f)) * g.c; P = g.p; o.c = mix(o.c, c * 0.8f, rim * 0.5f); }
      else if (k == 0) { Det g = G->planar(x, z, 4, 2.3f, 0.9f, 0.55f, t); c = SRGB(0.47, 0.40, 0.31) * g.c * (0.84f + 0.32f * vnoise(x * 0.8f, z * 0.8f)); P = g.p; o.c = mix(o.c, c * 0.72f, rim * 0.6f); }
      else { Det g = G->planar(x, z, 3, 1.1f, 0.35f, 0.1f, t); c = (k == 1 ? mix(f3{0.09f, 0.082f, 0.072f}, f3{0.125f, 0.113f, 0.098f}, vnoise(x * 0.8f, z * 0.8f)) : mix(f3{0.05f, 0.05f, 0.055f}, f3{0.07f, 0.07f, 0.075f}, vnoise(x * 0.5f, z * 0.5f))) * mix(v3(1), g.c, 0.4f);
        if (k == 2 && t < 1.7f) { // the paint: a double yellow line down the middle, white along the edges
          float cx = absf(d[2] + wd[2] * 0.5f), h = t * 0.5f; auto band = [&](float a, float b) { return sat((mn(b, cx + h) - mx(a, cx - h)) / t); }; float worn = 0.8f + 0.2f * vnoise(x * 3.1f, z * 3.1f);
          c = mix(c, f3{0.72f, 0.5f, 0.09f}, band(0.05f, 0.16f) * worn); c = mix(c, v3(0.72f), band(wd[2] * 0.5f - 0.38f, wd[2] * 0.5f - 0.24f) * worn); } P = g.p; o.c = mix(o.c, SRGB(0.40, 0.36, 0.31), rim * 0.5f); }
      if (k && W->season > 1) c = mix(c, SRGB(0.9, 0.91, 0.94), (k == 5 ? 1 : 0.6f) * smooth(480, 860, W->height(x, z)) * (0.7f + 0.3f * vnoise(x * 0.9f, z * 0.7f))); o.c = mix(o.c, c, in); o.n = norm(mix(o.n, norm(f3{0, 1, 0} + P), in * 0.8f)); o.fst *= 1 - in; }
  }
  OUTL void light(int l, int k) {
    Level &v = lv[l]; float t = texel(l), x0 = v.kx[k] * B * t, z0 = v.kz[k] * B * t; int ox = (k % NB) * B, oz = (k / NB) * B; const Light &Q = *L; int m = clampi(l - 10, 0, World::MIPS - 1); float kE = Q.expo / PI;
    float sh[25], sy[25]; int fine = t * B > 40 ? 0 : 1; float cs = 0, c4[4]; if (!fine) for (int q = 0; q < 4; q++) c4[q] = cl ? cl->shadow(x0 + (q & 1) * B * t, z0 + (q >> 1) * B * t) : 1; if (fine) for (int j = 0; j < 5; j++) for (int i = 0; i < 5; i++) { float x = x0 + i * 0.25f * B * t, z = z0 + j * 0.25f * B * t; sy[j * 5 + i] = W->heightMip(x, z, 0); sh[j * 5 + i] = TS->ready ? TS->at(x, sy[j * 5 + i], z) : 1; if (cl && cl->on && !(i & 3) && !(j & 3)) cs += cl->shadow(x, z) * 0.25f; else if (!cl || !cl->on) cs = 1; }
    for (int j = 0; j < B; j++) for (int i = 0; i < B; i++) {
      int q = (oz + j) * N + ox + i; u32 a = v.alb[q], n = v.nrm[q]; f3 c = {(float)(a & 255), (float)(a >> 8 & 255), (float)(a >> 16 & 255)}; c = c * c * (1.f / 65025); float nx = ((int)(n & 255) - 128) * (1.f / 127), nz = ((int)(n >> 8 & 255) - 128) * (1.f / 127), ny = sqf(mx(1 - nx * nx - nz * nz, 0)), snow = (n >> 16 & 255) * (1.f / 255), fst = (a >> 24) * (1.f / 255);
      float x = x0 + (i + 0.5f) * t, z = z0 + (j + 0.5f) * t, s, y; if (fine) { float u = (i + 0.5f) * 4 / B, w = (j + 0.5f) * 4 / B; int p = (int)u, r = (int)w; u -= p; w -= r; int o = r * 5 + p; s = mix(mix(sh[o], sh[o + 1], u), mix(sh[o + 5], sh[o + 6], u), w); y = mix(mix(sy[o], sy[o + 1], u), mix(sy[o + 5], sy[o + 6], u), w); } else { y = W->heightMip(x, z, m); s = (TS->ready ? TS->at(x, y, z) : 1) * mix(mix(c4[0], c4[1], (i + 0.5f) / B), mix(c4[2], c4[3], (i + 0.5f) / B), (j + 0.5f) / B); }
      if (fine) s *= cs; if (trees && t < 3 && s > 0) s *= trees->at(x, y, z, t);
      float nl = mx(nx * Q.sun.x + ny * Q.sun.y + nz * Q.sun.z, 0) * s, cover = 1 - 0.35f * fst * (t < 3 ? 1 : 0); f3 li = Q.sunC * nl + mix(Q.down, Q.up, ny * 0.5f + 0.5f) * cover; if (snow > 0) li += Q.up * (0.12f * snow);
      v.lit[q] = pack11(c * li * kE);
    }
    v.ex[k] = Q.level(); v.sc[k] = 1;
  }
  // what was lit in another hour's light is shown at this hour's brightness until its turn comes
  void expose(float e) { for (int l = 0; l < LV; l++) for (int k = 0; k < NB * NB; k++) if (lv[l].ready[k]) lv[l].sc[k] = sqf(e / lv[l].ex[k]); }
  // relight: levels up to `top`, blocks around the eye first
  void spoil(int top) { for (int l = 0; l <= top; l++) for (int k = 0; k < NB * NB; k++) if (lv[l].ready[k] && !lv[l].stale[k]) { lv[l].stale[k] = 1; lv[l].ns++; } }
  // bilinear light at a point, from level l or the next that has it; square-root encoded
  bool tap(int l, float x, float z, f3 &o) const { f4 q; if (!tap4(l, x, z, q)) return false; o = {q[0], q[1], q[2]}; return true; }
  MFN bool tap4(int l, float x, float z, f4 &o) const {
    for (; l < LV; l++) { const Level &v = lv[l]; float it = 80.f / (1 << l), gx = x * it - 0.5f, gz = z * it - 0.5f, ix = flr(gx), iz = flr(gz); int i = (int)ix, j = (int)iz, a = i >> 5, b = j >> 5; if (a < v.bx || b < v.bz || (i + 1) >> 5 >= v.bx + NB || (j + 1) >> 5 >= v.bz + NB) continue; int k = (b & (NB - 1)) * NB + (a & (NB - 1)); if (!v.ready[k]) continue;
      if (((i & 31) == 31 || (j & 31) == 31) && !v.ready[((j + 1) >> 5 & (NB - 1)) * NB + ((i + 1) >> 5 & (NB - 1))]) { gx = ix; gz = iz; }
      float u = gx - ix, w = gz - iz; int M = N - 1; const u32 *p = v.lit + (j & M) * N, *p1 = v.lit + ((j + 1) & M) * N; int i0 = i & M, i1 = (i + 1) & M; f4 c0 = un11(p[i0]), c1 = un11(p1[i0]); c0 += (un11(p[i1]) - c0) * F4(u); c1 += (un11(p1[i1]) - c1) * F4(u);
      o = (c0 + (c1 - c0) * F4(w)) * F4(v.sc[k]); return true; }
    return false;
  }
};
