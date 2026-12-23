// native test build: paints one view and times the parts
#include "frame.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <string>
float *g_lat; static size_t used; u8 *alloc(size_t n) { used += n; void *p; if (posix_memalign(&p, 64, n + 64)) abort(); memset(p, 0, n); return (u8 *)p; }
double now() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec * 1e-6; }
static std::string DIR; static u8 *rd(const char *n, size_t want) { FILE *f = fopen((DIR + n).c_str(), "rb"); if (!f) { printf("no %s\n", n); exit(1); } u8 *p = alloc(want); size_t g = fread(p, 1, want, f); if (g != want) printf("%s short %zu\n", n, g); fclose(f); return p; }
World W; Layers Ly; Ground G; TerrainShade TS; Light L; Clip C; Sky S; Pano P;
Frame Fr;
int main(int ac, char **av) {
  DIR = av[1]; float ex = atof(av[2]), ez = atof(av[3]), yaw = atof(av[4]) * PI / 180, pitch = atof(av[5]) * PI / 180, hour = atof(av[6]); int w = 1280, h = 720; double t0 = now();
  g_lat = (float *)alloc(65536 * 4); { u32 s = 12345; for (int i = 0; i < 65536; i++) { s = s * 1664525u + 1013904223u; u32 x = s; x ^= x >> 15; x *= 0x85ebca6bu; x ^= x >> 13; g_lat[i] = (x >> 8) * (1.f / 16777216); } }
  { float *h = (float *)rd("height.f32", 2048 * 2048 * 4); u16 *q = (u16 *)alloc(2048 * 2048 * 2); for (int i = 0; i < 2048 * 2048; i++) q[i] = (u16)clampf((h[i] - 300) * 16 + 0.5f, 0, 65535); W.hgt = q; } W.rel = rd("relief.u8", 4096 * 4096); W.cov = rd("cover.u8", 2048 * 2048 * 4); W.flags = rd("flags.u8", 2048 * 2048); W.mosaic = rd("mosaic.u8", 256 * 256 * 4);
  u8 *sr = rd("sat.rgb", 2048 * 2048 * 3); W.sat = (u16 *)alloc(2048 * 2048 * 2); u8 lin[256]; for (int i = 0; i < 256; i++) { float c = i / 255.f; c = c <= 0.04045f ? c / 12.92f : powf_((c + 0.055f) / 1.055f, 2.4f); lin[i] = (u8)(sqf(c) * 255 + 0.5f); }
  for (int i = 0; i < 2048 * 2048; i++) W.sat[i] = (lin[sr[i * 3]] * 31 + 127) / 255 << 11 | (lin[sr[i * 3 + 1]] * 63 + 127) / 255 << 5 | (lin[sr[i * 3 + 2]] * 31 + 127) / 255;
  FILE *f = fopen((DIR + "segs.f32").c_str(), "rb"); if (f) { fseek(f, 0, 2); int n = ftell(f) / 24; rewind(f); W.segs = (Seg *)alloc(n * sizeof(Seg)); float b[6]; for (int i = 0; i < n; i++) { if (fread(b, 4, 6, f) != 6) break; W.segs[i] = {b[0], b[1], b[2], b[3], b[4], (int)b[5]}; } W.nseg = n; fclose(f); W.indexSegs(); }
  double t1 = now(); W.init(); double t2 = now(); Ly.init(rd("layers_c.rgb", 512 * 512 * 24), rd("layers_n.rgba", 512 * 512 * 32), lin); double t3 = now(); S.init(); double t4 = now(); printf("read %.0f mips %.0f layers %.0f sky tables %.0f ms\n", t1 - t0, t2 - t1, t3 - t2, t4 - t3);
  G.W = &W; G.L = &Ly; TS.init(&W);
  // sun, as atmosphere.js, and daylight.js for its strength
  float dec = -2 * PI / 180, lat_ = 46.85f * PI / 180, Hh = (hour - 13.1f) * 15 * PI / 180, se = sinf_(lat_) * sinf_(dec) + cosf_(lat_) * cosf_(dec) * cosf_(Hh), el = PI / 2 - acosf_(se), ca = (sinf_(dec) - se * sinf_(lat_)) / (cosf_(el) * cosf_(lat_)), az = acosf_(ca); if (Hh > 0) az = 2 * PI - az; f3 sun = {sinf_(az) * cosf_(el), se, -cosf_(az) * cosf_(el)};
  f3 E = {ex, W.height(ex, ez) + (ac > 7 ? (float)atof(av[7]) : 1.7f), ez}; S.camR = 6360 + mx(E.y, 0) * 0.001f + 0.001f; S.sun = sun; t0 = now(); S.viewRows(0, Sky::SH); t1 = now(); S.airRows(0, Sky::AZ); t2 = now(); TS.sweep(sun); t3 = now(); printf("sky %.1f air %.1f shade %.1f ms\n", t1 - t0, t2 - t1, t3 - t2);
  f3 T = S.T(S.camR, sun.y), up = v3(0); for (int a = 0; a < 16; a++) for (int b = 0; b < 8; b++) { float ph = a / 16.f * 2 * PI, ct = (b + 0.5f) / 8, st = sqf(1 - ct * ct); up += S.sky({cosf_(ph) * st, ct, sinf_(ph) * st}) * (ct * 2 * PI / 128); }
  L.sun = sun; L.sunC = T * 3.2f; float sH = 3.2f * mx(0, sun.y); f3 hs = up * (3.2f * 1.9f); float sl = luma(hs); L.up = mix(hs, f3{1.02f, 1, 0.98f} * sl, 0.72f) * (1.6f * 0.72f); L.down = (T * sH + up * 3.2f) * (0.18f * 1.9f); float Eg = sH * luma(T) + 3.2f * luma(up); L.expo = clampf(6 * powf_(1.3f / mx(Eg, 1e-3f), 0.7f), 2, 30);
  printf("sun el %.1f T %.2f %.2f %.2f up %.3f %.3f %.3f expo %.2f\n", el * 180 / PI, T.x, T.y, T.z, up.x, up.y, up.z, L.expo);
  C.init(&W, &G, &TS, &L); C.centre(E.x, E.z); t0 = now(); int nb = 0; for (int l = Clip::LV - 1; l >= 0; l--) { double q = now(); for (int k = 0; k < Clip::NB * Clip::NB; k++) C.paint(l, k), nb++; printf(" L%d %.0f", l, now() - q); } t1 = now(); printf("\nground %.0f ms, %d blocks, %.0f ns a texel\n", t1 - t0, nb, (t1 - t0) * 1e6 / nb / 1024);
  P.init(&W, &C, &S, &L, 4096); P.eye[0] = E; P.expoAt[0] = L.expo; P.sunDisk = T * (3.2f * 8); t0 = now(); for (int c = 0; c < P.W; c++) P.column(0, c); P.cur = 0; printf("panorama %.0f ms (%d x %d)\n", now() - t0, P.W, P.H);
  f3 wb = S.T(6361.6f, 0.75f); wb = {1 / wb.x, 1 / wb.y, 1 / wb.z}; wb = wb / luma(wb);
  Fr.init(&W, &C, &P, &S, &L, &TS, 1280 * 720); Fr.threads(1); Fr.izA[0] = (f3 *)alloc(Frame::TC * 12); Fr.spr = (Frame::Spr *)alloc(90000 * sizeof(Frame::Spr)); Fr.grade(wb);
  const char *KN[7] = {"spire", "spire2", "hemlock", "sapling", "douglas", "giant", "cedar"}; float KR[7] = {0.2163678f, 0.2398491f, 0.2365876f, 0.3322352f, 0.2062767f, 0.1752548f, 0.1772484f};
  for (int k = 0; k < 7; k++) { char n[64]; sprintf(n, "tree_%s_c.rgba", KN[k]); u8 *a = rd(n, 1280 * 1152 * 4); sprintf(n, "tree_%s_n.rgba", KN[k]); u8 *b = rd(n, 1280 * 1152 * 4); Kind &K = Fr.kinds[k]; K = {KR[k], 1, 160, 384, 8, 3, 7}; // flip each cell: rows run downward here
    for (int l = 0; l < 7; l++) { int cw = 160 >> l, ch = 384 >> l, w = cw * 8, h = ch * 3; K.c[l] = (u32 *)alloc(w * h * 4); K.n[l] = (u32 *)alloc(w * h * 4);
      for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) if (!l) { int sy = (y / 384) * 384 + 383 - y % 384; const u8 *p = a + (sy * w + x) * 4, *q = b + (sy * w + x) * 4; u8 *o = (u8 *)(K.c[0] + y * w + x), *m = (u8 *)(K.n[0] + y * w + x); for (int j = 0; j < 4; j++) { o[j] = p[j]; m[j] = q[3] ? q[j] : 128; } if (o[3]) for (int j = 0; j < 3; j++) m[j] = (u8)clampf(127.5f + (q[j] * 255.f / mx(q[3], 1) - 127.5f), 0, 255); }
        else for (int t = 0; t < 2; t++) { const u8 *p = (u8 *)((t ? K.n : K.c)[l - 1]) + (y * 2 * w * 2 + x * 2) * 4; u8 *o = (u8 *)((t ? K.n : K.c)[l] + y * w + x); for (int j = 0; j < 4; j++) o[j] = (p[j] + p[j + 4] + p[w * 8 + j] + p[w * 8 + j + 4] + 2) >> 2; } } }
  // a stand-in forest until the game's own planting is wired up
  static Inst fo[60000]; int nf[7] = {}; static Inst *per[7]; for (int k = 0; k < 7; k++) per[k] = (Inst *)alloc(40000 * sizeof(Inst)); u32 sd = 7; auto rnd = [&]() { sd = sd * 1664525u + 1013904223u; return (sd >> 8) * (1.f / 16777216); };
  for (float gx = -900; gx < 900; gx += 6) for (float gz = -900; gz < 900; gz += 6) { float x = E.x + gx + rnd() * 6, z = E.z + gz + rnd() * 6, r = rnd(), r2 = rnd(), a = rnd() * 6.28f; float d = sqf((x - E.x) * (x - E.x) + (z - E.z) * (z - E.z)); if (d > 900 || d < 5) continue; float cv[5]; W.coverAt(x, z, 0, cv); if (r > cv[0] * 0.9f || (gx > -8 && gx < 8 && gz < 0 && gz > -40)) continue; float y = W.height(x, z); int k = y > 1050 ? (r2 < 0.6f ? 0 : 1) : r2 > 0.88f ? 6 : r2 > 0.74f ? 5 : r2 > 0.3f ? 4 : 2; float h = (y > 1050 ? 14 : 38) * (0.6f + 0.7f * rnd()); if (nf[k] < 40000) per[k][nf[k]++] = {x, y - 0.3f, z, cosf_(a), sinf_(a), h, h, 1.5f, 1.5f, 1.4f}; }
  int tot = 0; for (int k = 0; k < 7; k++) { Fr.sets[k] = {per[k], nf[k], k, 0, 900, 0.9f, 0, E, 1e9f, true}; tot += nf[k]; } Fr.ns = 7; printf("%d trees\n", tot);
  if (ac > 9) sscanf(av[9], "%dx%d", &w, &h); float F = h * 0.5f / (sinf_(27.5f * PI / 180) / cosf_(27.5f * PI / 180)); f3 fw = {sinf_(yaw) * cosf_(pitch), sinf_(pitch), -cosf_(yaw) * cosf_(pitch)}, rt = norm(cross(fw, {0, 1, 0})), u = cross(rt, fw); Cam K = {E, rt, u, fw, F, w, h, w * 0.5f, h * 0.5f};
  double q[9] = {}; int N = 20; for (int l = 0; l < Terr::L; l++) Fr.terr.place(l, W, E, true);
  for (int r = 0; r < N; r++) { double a = now(); Fr.begin(K); for (int l = 0; l < Terr::L; l++) Fr.ground(0, l); double b = now(); for (int i = 0; i < Fr.ns; i++) Fr.collect(0, i); Fr.sortDraws(1); double c = now(); Fr.project(0, Fr.nord); Fr.bins(); double d = now(); for (int i = 0; i < Fr.nb; i++) Fr.band(i, 1); double e = now(); for (int i = 0; i < Fr.nb; i++) Fr.finish(i); double f = now(); q[0] += b - a; q[1] += c - b; q[2] += d - c; q[3] += e - d; q[4] += f - e; q[5] += f - a; }
  printf("%d tris %d sprites | ground %.2f collect %.2f project %.2f bands %.2f finish %.2f | %.2f ms (one thread)\n", Fr.nt[0], Fr.nord, q[0] / N, q[1] / N, q[2] / N, q[3] / N, q[4] / N, q[5] / N);
  f = fopen(ac > 8 ? av[8] : "out.ppm", "wb"); fprintf(f, "P6 %d %d 255\n", w, h); for (int i = 0; i < w * h; i++) fwrite(Fr.out + i * 4, 1, 3, f); fclose(f); printf("memory %.0f MB\n", used / 1e6);
}
