// The park: heights, cover, satellite colour, trails. Filled in by the page (world.js).
#pragma once
#include "base.h"
struct Seg { float x0, z0, x1, z1, w; int type; };      // type 0 trail, 1 paved, 2 road, 3 stream, 4 river
struct Patch { float x0, z0, x1, z1, step; int nx, nz; float *h; u8 *wet; };
struct World {
  enum { R = 2048, D = 4096, S = 2048, MIPS = 6 };
  const u16 *hgt; u8 *rel; const u8 *cells; u16 *sat; u8 *trail; u8 *mosaic; // R2 sixteenths of a metre from 300 up, D2, packed (see blood/cells.blood), S2 565, 1024^2, 256^2 x4
  u16 *hm[MIPS]; static constexpr float HS = 0.08f; static float hv(u16 v) { return v * HS; } static u16 hq(float h) { return (u16)clampf(h / HS + 0.5f, 0, 65535); } u8 *cm[MIPS]; u8 *gm[MIPS];                              // mips of height (relief folded in), cover, glacier; the finest heights and glaciers are read from the park itself
  // forest, meadow, snow, water and flags of one cell
  MFN void cellAt5(int i, int j, u8 *o) const {
    const u8 *b = cells + ((const u32 *)cells)[(j >> 3) * (R >> 3) + (i >> 3)], *p = b + 10; int x = i & 7, y = j & 7;
    for (int k = 0; k < 5; k++, b += 2) { int n = b[1], v = b[0]; if (n) { int s = x * n; const u8 *q = p + y * n + (s >> 3); v += ((q[0] | q[1] << 8) >> (s & 7)) & ((1 << n) - 1); p += n * 8; } o[k] = v; }
  }
  float half = 20480, cell = 20;
  Seg *segs; int nseg = 0; u32 *cellAt; u32 *cellSeg; enum { GC = 320 }; float gcell = 128;  // segments by 128 m cell
  Patch patch[8]; int npatch = 0;
  int season = 1; float snowline = 2700;

  float base(float x, float z) const {      // Catmull-Rom, as heightfield.js
    float gx = (x + half) / cell - 0.5f, gz = (z + half) / cell - 0.5f, ix = flr(gx), iz = flr(gz), a = gx - ix, b = gz - iz; int i = (int)ix, j = (int)iz;
    f4 wx = crw(a), wz = crw(b), s = F4(0);
    if (i >= 1 && j >= 1 && i < R - 2 && j < R - 2) { const u16 *p = hgt + (j - 1) * R + i - 1; for (int k = 0; k < 4; k++, p += R) s += four(p) * wz[k]; }
    else for (int k = 0; k < 4; k++) { int jj = clampi(j - 1 + k, 0, R - 1); f4 r; for (int q = 0; q < 4; q++) r[q] = hgt[jj * R + clampi(i - 1 + q, 0, R - 1)]; s += r * wz[k]; }
    s *= wx; return (s[0] + s[1] + s[2] + s[3]) * (1.f / 16) + 300;
  }
  static inline f4 four(const u16 *p) { return (f4){(float)p[0], (float)p[1], (float)p[2], (float)p[3]}; }
  static f4 crw(float t) { float t2 = t * t, t3 = t2 * t; return (f4){-0.5f * t3 + t2 - 0.5f * t, 1.5f * t3 - 2.5f * t2 + 1, -1.5f * t3 + 2 * t2 + 0.5f * t, 0.5f * t3 - 0.5f * t2}; }
  float relief(float x, float z) const {
    float c = 2 * half / D, gx = clampf((x + half) / c - 0.5f, 0, D - 1.01f), gz = clampf((z + half) / c - 0.5f, 0, D - 1.01f); int i = (int)gx, j = (int)gz; float a = gx - i, b = gz - j; const u8 *p = rel + j * D + i;
    return (mix(mix(p[0], p[1], a), mix(p[D], p[D + 1], a), b) - 128) * 0.1f;
  }
  float height(float x, float z) const {
    float h = base(x, z) + relief(x, z), y = h; bool hit = false;
    for (int i = 0; i < npatch; i++) { const Patch &p = patch[i]; if (x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1) { float q = inPatch(p, x, z); y = hit ? mn(y, q) : q; hit = true; } }
    return y;
  }
  static float inPatch(const Patch &p, float x, float z) { float gx = clampf((x - p.x0) * (p.nx - 1) / (p.x1 - p.x0), 0, p.nx - 1.01f), gz = clampf((z - p.z0) * (p.nz - 1) / (p.z1 - p.z0), 0, p.nz - 1.01f); int i = (int)gx, j = (int)gz; float a = gx - i, b = gz - j; const float *q = p.h + j * p.nx + i; return mix(mix(q[0], q[1], a), mix(q[p.nx], q[p.nx + 1], a), b); }
  static float inWet(const Patch &p, float x, float z) { int i = clampi((int)((x - p.x0) * (p.nx - 1) / (p.x1 - p.x0) + 0.5f), 0, p.nx - 1), j = clampi((int)((z - p.z0) * (p.nz - 1) / (p.z1 - p.z0) + 0.5f), 0, p.nz - 1); return p.wet[j * p.nx + i] * (1.f / 255); }
  float cellHeight(int i, int j) const { const u8 *p = rel + (j * 2) * D + i * 2; return hgt[j * R + i] * (1.f / 16) + (p[0] + p[1] + p[D] + p[D + 1] - 512) * 0.025f; }   // above 300 m
  float heightMip(float x, float z, int m) const {
    int n = R >> m; float c = cell * (1 << m), gx = clampf((x + half) / c - 0.5f, 0, n - 1.01f), gz = clampf((z + half) / c - 0.5f, 0, n - 1.01f); int i = (int)gx, j = (int)gz; float a = gx - i, b = gz - j; if (!m) return mix(mix(cellHeight(i, j), cellHeight(i + 1, j), a), mix(cellHeight(i, j + 1), cellHeight(i + 1, j + 1), a), b) + 300; const u16 *p = hm[m] + j * n + i;
    return mix(mix((float)p[0], (float)p[1], a), mix((float)p[n], (float)p[n + 1], a), b) * HS;
  }
  void coverAt(float x, float z, int m, float *o) const {  // forest, meadow, snow, water, glacier 0..1
    int n = R >> m; float c = cell * (1 << m), gx = clampf((x + half) / c - 0.5f, 0, n - 1.01f), gz = clampf((z + half) / c - 0.5f, 0, n - 1.01f); int i = (int)gx, j = (int)gz; float a = gx - i, b = gz - j;
    float w0 = (1 - a) * (1 - b), w1 = a * (1 - b), w2 = (1 - a) * b, w3 = a * b;
    if (!m) { u8 q[4][5]; cellAt5(i, j, q[0]); cellAt5(i + 1, j, q[1]); cellAt5(i, j + 1, q[2]); cellAt5(i + 1, j + 1, q[3]); for (int k = 0; k < 4; k++) o[k] = (q[0][k] * w0 + q[1][k] * w1 + q[2][k] * w2 + q[3][k] * w3) * (1.f / 255); o[4] = (q[0][4] & 8 ? w0 : 0) + (q[1][4] & 8 ? w1 : 0) + (q[2][4] & 8 ? w2 : 0) + (q[3][4] & 8 ? w3 : 0); return; }
    const u8 *p = cm[m] + (j * n + i) * 4;
    for (int k = 0; k < 4; k++) o[k] = (p[k] * w0 + p[k + 4] * w1 + p[k + n * 4] * w2 + p[k + n * 4 + 4] * w3) * (1.f / 255);
    const u8 *g = gm[m] + j * n + i;
    o[4] = (g[0] * w0 + g[1] * w1 + g[n] * w2 + g[n + 1] * w3) * (1.f / 255);
  }
  f3 satAt(float x, float z) const {        // linear light
    float c = 2 * half / S, gx = clampf((x + half) / c - 0.5f, 0, S - 1.01f), gz = clampf((z + half) / c - 0.5f, 0, S - 1.01f); int i = (int)gx, j = (int)gz; float a = gx - i, b = gz - j; const u16 *p = sat + j * S + i;
    f3 s = mix(mix(c565(p[0]), c565(p[1]), a), mix(c565(p[S]), c565(p[S + 1]), a), b); return {s.x * s.x, s.y * s.y, s.z * s.z};
  }
  static f3 c565(u16 v) { return {(float)(v >> 11) * (1.f / 31), (float)((v >> 5) & 63) * (1.f / 63), (float)(v & 31) * (1.f / 31)}; }
  void init() {                             // mips; call once the arrays are in
    hm[0] = 0; cm[0] = 0; gm[0] = 0;
    for (int m = 1; m < MIPS; m++) { int n = R >> m, q = n * 2; hm[m] = (u16 *)alloc((size_t)n * n * 2); cm[m] = alloc((size_t)n * n * 4); gm[m] = alloc((size_t)n * n);
      for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) { int i2 = i * 2, j2 = j * 2; if (m > 1) { const u16 *p = hm[m - 1] + j2 * q + i2; hm[m][j * n + i] = (p[0] + p[1] + p[q] + p[q + 1] + 2) >> 2; } else hm[m][j * n + i] = hq((cellHeight(i2, j2) + cellHeight(i2 + 1, j2) + cellHeight(i2, j2 + 1) + cellHeight(i2 + 1, j2 + 1)) * 0.25f + 300);
        if (m == 1) { u8 q[4][5]; for (int k = 0; k < 4; k++) cellAt5(i2 + (k & 1), j2 + (k >> 1), q[k]); for (int k = 0; k < 4; k++) cm[1][(j * n + i) * 4 + k] = (q[0][k] + q[1][k] + q[2][k] + q[3][k] + 2) >> 2; gm[1][j * n + i] = ((q[0][4] >> 3 & 1) + (q[1][4] >> 3 & 1) + (q[2][4] >> 3 & 1) + (q[3][4] >> 3 & 1)) * 255 >> 2; continue; }
        const u8 *c = cm[m - 1] + (j * 2 * q + i * 2) * 4, *g = gm[m - 1] + j2 * q + i2; for (int k = 0; k < 4; k++) cm[m][(j * n + i) * 4 + k] = (c[k] + c[k + 4] + c[k + q * 4] + c[k + q * 4 + 4] + 2) >> 2; gm[m][j * n + i] = (g[0] + g[1] + g[q] + g[q + 1] + 2) >> 2; } }
  }
  void indexSegs() {                        // counting sort of the path segments into cells
    cellAt = (u32 *)alloc((GC * GC + 1) * 4); for (int i = 0; i <= GC * GC; i++) cellAt[i] = 0; const float m = 3;
    auto each = [&](auto fn) { for (int s = 0; s < nseg; s++) { const Seg &g = segs[s]; float w = g.w * 0.5f + m; int i0 = clampi((int)((mn(g.x0, g.x1) - w + half) / gcell), 0, GC - 1), i1 = clampi((int)((mx(g.x0, g.x1) + w + half) / gcell), 0, GC - 1), j0 = clampi((int)((mn(g.z0, g.z1) - w + half) / gcell), 0, GC - 1), j1 = clampi((int)((mx(g.z0, g.z1) + w + half) / gcell), 0, GC - 1); for (int j = j0; j <= j1; j++) for (int i = i0; i <= i1; i++) fn(j * GC + i, s); } };
    each([&](int c, int) { cellAt[c + 1]++; }); for (int i = 0; i < GC * GC; i++) cellAt[i + 1] += cellAt[i];
    cellSeg = (u32 *)alloc(mx(cellAt[GC * GC], 1) * 4); each([&](int c, int s) { cellSeg[cellAt[c]++] = s; });
    for (int i = GC * GC; i > 0; i--) cellAt[i] = cellAt[i - 1]; cellAt[0] = 0;
  }
  void mos(float u, float v, float *o) const { // the plant mosaic's tiling noise (mosaic.js)
    float x = fract(u) * 256 - 0.5f, y = fract(v) * 256 - 0.5f, ix = flr(x), iy = flr(y), a = x - ix, b = y - iy; int i0 = ((int)ix) & 255, i1 = (i0 + 1) & 255, j0 = ((int)iy) & 255, j1 = (j0 + 1) & 255;
    const u8 *p = mosaic + (j0 * 256 + i0) * 4, *q = mosaic + (j0 * 256 + i1) * 4, *r = mosaic + (j1 * 256 + i0) * 4, *s = mosaic + (j1 * 256 + i1) * 4;
    for (int k = 0; k < 4; k++) o[k] = mix(mix(p[k], q[k], a), mix(r[k], s[k], a), b) * (1.f / 255);
  }
};
