// One frame: ground and meshes into a depth buffer, plants as sprites from front to back, the far view
// behind, then haze, water and tone. The picture is cut into bands; any number of threads take one each.
#pragma once
#include "pano.h"
#include <stddef.h>
struct Kind { float R, H; int cw, ch, az, els, lv; u32 *c[8]; u32 *n[8]; float lift; };   // colour: sqrt, premultiplied; normal: xyz + free
struct Inst { float x, y, z, co, si, w, h, r, g, b; };
struct Set { const Inst *p; int n; int kind; float r0, r1, soft, back; f3 c; float rad; bool on; };  // stands between r0 and r1 metres away
struct Tex { int w, h, lv; u32 *px[12]; bool alpha; };
struct Mat { f3 color; int tex; u8 flags; float alpha, cut; f3 emis; float su, sv, far; };      // flags: 1 two-sided, 2 unlit, 4 cut-out, 8 blended, 16 water, 32 held (drawn over all), 64 foam, 128 throws no shadow
struct Geo { const float *pos; const i8 *nrm; const float *uv; const u8 *col; const u32 *idx; int nv, ni; float bx, by, bz, br; };
struct Obj { int geo, mat; float m[12]; f3 tint; };
struct Puff { float x, y, z, rad, r, g, b, a; };      // soft round thing: smoke, spray, spark (a < 0: adds light); rad < 0: a star that many pixels wide, xyz its direction
struct Cam { f3 e, r, u, f; float F; int W, H; float cx, cy; };
struct Tri { float A[3], B[3], C[3]; i16 x0, x1, y0, y1; int mat; int att; };           // planes for 1/z only; attributes on the side
struct Att { float a[7][3]; };                                                        // r g b u v (over z), as planes
struct Terr {                                // nested grids of ground, each ring twice as coarse
  enum { L = 6, N = 64, V = N + 1 }; float cell0 = 1; int ox[L], oz[L]; float *h[L], *hc[L]; bool have[L] = {};
  void init() { for (int l = 0; l < L; l++) { h[l] = (float *)alloc(V * V * 4); hc[l] = (float *)alloc(V * V * 4); ox[l] = 1 << 28; } }
  float cell(int l) const { return cell0 * (1 << l); }
  bool place(int l, const World &W, f3 e, bool force) { // even cells only, so a ring always sits on the next one's grid
    float c = cell(l); int x = ((int)flr(e.x / c * 0.5f + 0.5f)) * 2 - N / 2, z = ((int)flr(e.z / c * 0.5f + 0.5f)) * 2 - N / 2; if (x == ox[l] && z == oz[l] && have[l] && !force) return false; ox[l] = x; oz[l] = z; have[l] = true;
    for (int j = 0; j < V; j++) for (int i = 0; i < V; i++) h[l][j * V + i] = W.height((x + i) * c, (z + j) * c);
    for (int j = 0; j < V; j++) for (int i = 0; i < V; i++) { const float *p = h[l] + j * V + i; hc[l][j * V + i] = (i & 1) && (j & 1) ? (p[-V - 1] + p[V + 1]) * 0.5f : (i & 1) ? (p[-1] + p[1]) * 0.5f : (j & 1) ? (p[-V] + p[V]) * 0.5f : p[0]; }
    return true;
  }
};
struct Draw { float iz; int set, i; };
struct Frame {
  enum { BH = 24, MAXT = 8, TC = 60000 };
  World *W; Clip *C; Pano *P; Sky *S; Light *L; TerrainShade *TS; Cam cam; Terr terr; float time = 0;
  Kind kinds[96]; int nk = 0; Set sets[4096]; int ns = 0; Tex tex[256]; Mat mats[512]; Geo geos[4096]; Obj *objs; int no = 0;
  int cw, ch, cap; float *iz; u32 *col; u8 *mt; float *lay; float *izs; u8 *out;         // depth, colour, material per pixel; sprite layer; sprite depth; final RGBA
  Tri *tri[MAXT]; Att *att[MAXT]; int nt[MAXT], na[MAXT]; Draw *dr[MAXT]; int nd[MAXT]; Draw *order, *tmp; int nord; u32 *bandAt; int *bandList; int nb;
  i16 *lut; f3 wb; f4 airL[65][33];                                                 // haze by screen column and distance (w: transmittance)
  float airMax = 1600; struct { float w; } wood = {0}; f3 woodC = {0, 0, 0}; float exposure = 1, bias = 0.55f; f3 fogC; float fogD = 0, fogTop = 0;
  void init(World *w, Clip *c, Pano *p, Sky *s, Light *l, TerrainShade *t, int maxPix) {
    W = w; C = c; P = p; S = s; L = l; TS = t; cap = maxPix; iz = (float *)alloc(maxPix * 4 + 64); col = (u32 *)alloc(maxPix * 4 + 64); mt = alloc(maxPix + 64); lay = (float *)alloc(maxPix * 16 + 64); izs = (float *)alloc(maxPix * 4 + 64); out = alloc(maxPix * 4 + 64);
    for (int i = 0; i < MAXT; i++) { tri[i] = 0; } order = (Draw *)alloc(90000 * sizeof(Draw)); tmp = (Draw *)alloc(90000 * sizeof(Draw)); objs = (Obj *)alloc(6000 * sizeof(Obj)); bandAt = (u32 *)alloc(4 * 256); bandList = (int *)alloc(4 * 600000); lut = (i16 *)alloc(33 * 33 * 33 * 8); puffs = (Puff *)alloc(4096 * sizeof(Puff)); terr.init();
  }
  void threads(int n) { for (int i = 0; i < n; i++) if (!tri[i]) { tri[i] = (Tri *)alloc(TC * sizeof(Tri)); att[i] = (Att *)alloc(TC / 2 * sizeof(Att)); dr[i] = (Draw *)alloc(90000 * sizeof(Draw)); izA[i] = (f3 *)alloc(TC * 12); vbuf[i] = (Vtx *)alloc(vcap * sizeof(Vtx)); } if (!spr) spr = (Spr *)alloc(90000 * sizeof(Spr)); }
  static f3 agx(f3 c) {
    f3 a = {c.x * 0.6274f + c.y * 0.3293f + c.z * 0.0433f, c.x * 0.0691f + c.y * 0.9195f + c.z * 0.0113f, c.x * 0.0164f + c.y * 0.0880f + c.z * 0.8956f};
    f3 b = {a.x * 0.856627f + a.y * 0.0951212f + a.z * 0.0482516f, a.x * 0.137319f + a.y * 0.761242f + a.z * 0.101439f, a.x * 0.111898f + a.y * 0.0767994f + a.z * 0.811302f};
    auto cv = [](float x) { x = sat((log2f_(mx(x, 1e-10f)) + 12.47393f) / (4.026069f + 12.47393f)); float x2 = x * x, x4 = x2 * x2; x = 15.5f * x4 * x2 - 40.14f * x4 * x + 31.96f * x4 - 6.868f * x2 * x + 0.4298f * x2 + 0.1191f * x - 0.00232f; return powf_(mx(x, 0), 1.2f); };
    b = {cv(b.x), cv(b.y), cv(b.z)}; float l = luma(b); b = v3(l) + (b - v3(l)) * 1.15f;
    f3 o = {b.x * 1.1271006f - b.y * 0.1106066f - b.z * 0.0164939f, -b.x * 0.1413298f + b.y * 1.1578237f - b.z * 0.0164939f, -b.x * 0.1413298f - b.y * 0.1106066f + b.z * 1.2519364f};
    o = {powf_(mx(o.x, 0), 2.2f), powf_(mx(o.y, 0), 2.2f), powf_(mx(o.z, 0), 2.2f)};
    return {sat(o.x * 1.6605f - o.y * 0.5876f - o.z * 0.0728f), sat(-o.x * 0.1246f + o.y * 1.1329f - o.z * 0.0083f), sat(-o.x * 0.0182f - o.y * 0.1006f + o.z * 1.1187f)};
  }
  static float enc(float x) { return x <= 0.0031308f ? x * 12.92f : 1.055f * powf_(x, 1 / 2.4f) - 0.055f; }
  // table from square-root light to the screen; even steps in the fourth root, where the eye is even
  // the last pass of the full pipeline (post.js), folded into the table: warmth at low sun, colour lost by night and in deep shade, print contrast
  float warm = 0, dusk = 0;
  f3 print(f3 c) const {
    float l = luma(c), k = smooth(0.05f, 0.8f, l) * warm; c = c * f3{1 + 0.04f * k, 1, 1 - 0.07f * k}; c = mix(c, f3{0.72f, 0.88f, 1.22f} * l, dusk * 0.55f * (1 - smooth(0.02f, 0.35f, l))); c = mix(v3(l), c, 1 - 0.2f * (1 - smooth(0, 0.3f, l)) * (1 - dusk));
    c = agx(c); float day = 1 - dusk, bp = 0.0058f * day; auto f = [&](float x) { x = enc(sat((x - bp) / (1 - bp))); return mix(x, x * x * (3 - 2 * x), 0.32f * day); }; c = {f(c.x), f(c.y), f(c.z)}; l = luma(c); c = v3(l) + (c - v3(l)) * (1 + 0.1f * day); return {sat(c.x), sat(c.y), sat(c.z)};
  }
  void grade(f3 white, float w, float n) { wb = white; warm = w; dusk = n; for (int b = 0; b < 33; b++) for (int g = 0; g < 33; g++) for (int r = 0; r < 33; r++) { auto q = [](int i) { float x = i / 32.f; x *= x; return x * x * CMAX; }; f3 c = print(f3{q(r), q(g), q(b)} * wb); i16 *o = lut + ((b * 33 + g) * 33 + r) * 4; o[0] = (i16)(c.x * 32640); o[1] = (i16)(c.y * 32640); o[2] = (i16)(c.z * 32640); o[3] = 32640; } }
  MFN u32 tone(f4 c, i16 vig) const { // c: square-root light 0..1
    f4 g = sqrt4(min4(max4(c, F4(0)), F4(0.99999f))) * F4(32); i4 i = toi(g); f4 f = g - tof(i); int k = ((i[2] * 33 + i[1]) * 33 + i[0]) * 4; s8 a, b, d, e; const i16 *q = lut + k; __builtin_memcpy(&a, q, 16); __builtin_memcpy(&b, q + 33 * 4, 16); __builtin_memcpy(&d, q + 33 * 33 * 4, 16); __builtin_memcpy(&e, q + 34 * 33 * 4, 16);
    i16 fy = (i16)(f[1] * 32767), fz = (i16)(f[2] * 32767), fx = (i16)(f[0] * 32767); s8 Y = {fy, fy, fy, fy, fy, fy, fy, fy}, Z = {fz, fz, fz, fz, fz, fz, fz, fz}; a += mulq15(b - a, Y); d += mulq15(e - d, Y); a += mulq15(d - a, Z); s8 X = {fx, fx, fx, fx, 0, 0, 0, 0}, hi = __builtin_shufflevector(a, a, 4, 5, 6, 7, 4, 5, 6, 7); a += mulq15(hi - a, X); a = mulq15(a, (s8){vig, vig, vig, vig, 0, 0, 0, 0});
    return (u32)((a[0] + 64) >> 7) | (u32)((a[1] + 64) >> 7) << 8 | (u32)((a[2] + 64) >> 7) << 16 | 0xff000000u;
  }
  MFN f4 airAt(float x, float z) const { float k = sqf(mn(z * (1 / airMax), 1)) * 32; int i = imn((int)k, 31); f4 a = airL[(int)x][i], b = airL[(int)x][i + 1]; return a + (b - a) * F4(k - i); }

  f3 rayC, veil[65][2]; float rayMax = 0, mistK = 0; float rayPh(f3 d) const { float g = 0.72f, q = 1 + g * g - 2 * g * dot(d, L->sun); return 0.05f + (1 - g * g) / (q * sqf(q)) * 0.08f; }   // sunlight in the damp air of a morning
  void begin(const Cam &c) {
    mistK = P->bank(c.e.x + c.f.x * 500, c.e.z + c.f.z * 500) * 0.55f + 0.08f; mistK *= 0.35f + 0.65f * (1 - smooth(900, 1900, c.e.y));
    cam = c; cw = c.W; ch = c.H; nb = (ch + BH - 1) / BH; for (int i = 0; i < MAXT; i++) nt[i] = na[i] = nd[i] = 0;
    for (int i = 0; i <= 64; i++) { float sx = (i / 64.f * cw - c.cx) / c.F; f3 d = norm(c.f + c.r * sx); d.y = clampf(d.y, -0.1f, 0.12f); d = norm(d); float az = atan2f_(d.z, d.x), sa = atan2f_(S->sun.z, S->sun.x), da = absf(az - sa); if (da > PI) da = 2 * PI - da; float el = (acosf_(-d.y) - PI / 2) * 180 / PI;
      f3 mistc = v3(0); if (P->mist > 0.03f) { float ts = mx(d.x * S->sun.x + d.z * S->sun.z, 0); mistc = P->mistC(da / PI * (Sky::AZ - 1), ts * ts * ts); } if (rayMax > 0) for (int q = 0; q < 2; q++) { f3 v = norm(c.f + c.r * sx + c.u * ((q ? 0.5f : -0.5f) * ch / c.F)); veil[i][q] = rayC * rayPh(v); }
      for (int k = 0; k <= 32; k++) { float w = k / 32.f, km = w * w * airMax * 0.001f * sqf(1 + sx * sx), T; f3 a = S->air(da / PI * (Sky::AZ - 1), (el + 60) / 105 * (Sky::EL - 1), km, T) * P->sunE * L->expo; if (wood.w > 0) { float q = 1 - expf_(-mx(km * 1000 - 5, 0) * wood.w); q = mn(q, 0.6f); a = mix(a, woodC * L->expo, q); T *= 1 - q; } if (P->mist > 0.03f) { float m = sat(P->mist * mistK * smooth(120, 900, km * 1000)) * 0.85f; a = mix(a, mistc * L->expo, m); T *= 1 - m; } if (rayMax > 0) { float s = mn(km * 1000, rayMax) / rayMax; a += rayC * (rayPh(d) * s * 0.62f); } if (fogD > 0) { float f = expf_(-fogD * km); a = mix(fogC, a, f); T *= f; } airL[i][k] = (f4){a.x / CMAX, a.y / CMAX, a.z / CMAX, T}; } }
  }
  MFN f3 view(f3 p) const { p = p - cam.e; return {dot(p, cam.r), dot(p, cam.u), dot(p, cam.f)}; }
  // ---- triangles
  struct Vtx { f3 p; float a[5]; };
  void push(int t, const Vtx &a, const Vtx &b, const Vtx &c, int mat, bool two, bool attr) { // in front of the near plane; p.z: depth
    if (nt[t] >= TC - 1) return; float F = cam.F, ia = 1 / a.p.z, ib = 1 / b.p.z, ic = 1 / c.p.z, ax = a.p.x * F * ia + cam.cx, ay = cam.cy - a.p.y * F * ia, bx = b.p.x * F * ib + cam.cx, by = cam.cy - b.p.y * F * ib, cx_ = c.p.x * F * ic + cam.cx, cy_ = cam.cy - c.p.y * F * ic;
    float ar = (bx - ax) * (cy_ - ay) - (cx_ - ax) * (by - ay); if (ar >= 0 ? !two || ar == 0 : false) return; float x0 = mn(ax, mn(bx, cx_)), x1 = mx(ax, mx(bx, cx_)), y0 = mn(ay, mn(by, cy_)), y1 = mx(ay, mx(by, cy_)); if (x1 < 0 || y1 < 0 || x0 >= cw || y0 >= ch) return;
    int X0 = imx(0, (int)flr(x0 + 0.5f)), X1 = imn(cw - 1, (int)flr(x1 - 0.5f)), Y0 = imx(0, (int)flr(y0 + 0.5f)), Y1 = imn(ch - 1, (int)flr(y1 - 0.5f)); if (X0 > X1 || Y0 > Y1) return;
    Tri &T = tri[t][nt[t]]; if (attr && na[t] >= TC / 2 - 1) return; float inv = 1 / ar; auto edge = [&](int k, float px, float py, float qx, float qy) { T.A[k] = -(qy - py) * inv; T.B[k] = (qx - px) * inv; T.C[k] = -(T.A[k] * px + T.B[k] * py) + 0.5f * (T.A[k] + T.B[k]); };
    edge(0, bx, by, cx_, cy_); edge(1, cx_, cy_, ax, ay); edge(2, ax, ay, bx, by); T.x0 = X0; T.x1 = X1; T.y0 = Y0; T.y1 = Y1; T.mat = mat; T.att = -1; Att *A;
    if (attr) { T.att = na[t]++; A = &att[t][T.att]; for (int k = 0; k < 5; k++) { A->a[k][0] = a.a[k] * ia; A->a[k][1] = b.a[k] * ib; A->a[k][2] = c.a[k] * ic; } A->a[5][0] = ia; A->a[5][1] = ib; A->a[5][2] = ic; } else { // three depths, folded into one plane
      float *q = T.A; float A0 = q[0] * ia + q[1] * ib + q[2] * ic, B0 = T.B[0] * ia + T.B[1] * ib + T.B[2] * ic, C0 = T.C[0] * ia + T.C[1] * ib + T.C[2] * ic; T.att = -2; izA[t][nt[t]] = {A0, B0, C0}; }
    nt[t]++;
  }
  f3 *izA[MAXT];
  void clipPush(int t, const Vtx *v, int mat, bool two, bool attr, float nz) {
    int in = (v[0].p.z > nz) + (v[1].p.z > nz) + (v[2].p.z > nz); if (!in) return; if (in == 3) { push(t, v[0], v[1], v[2], mat, two, attr); return; }
    Vtx o[4]; int n = 0; for (int i = 0; i < 3; i++) { const Vtx &a = v[i], &b = v[(i + 1) % 3]; bool ia = a.p.z > nz, ib = b.p.z > nz; if (ia) o[n++] = a; if (ia != ib) { float k = (nz - a.p.z) / (b.p.z - a.p.z); Vtx &q = o[n++]; q.p = mix(a.p, b.p, k); for (int j = 0; j < 5; j++) q.a[j] = mix(a.a[j], b.a[j], k); } }
    push(t, o[0], o[1], o[2], mat, two, attr); if (n == 4) push(t, o[0], o[2], o[3], mat, two, attr);
  }
  OUTL void ground(int t, int l) {               // ring l, minus what the finer ring covers
    const int V = Terr::V, N = Terr::N; float c = terr.cell(l); int ox = terr.ox[l], oz = terr.oz[l], hx0 = 1, hx1 = 0, hz0 = 1, hz1 = 0; if (l) { hx0 = terr.ox[l - 1] / 2 - ox; hx1 = hx0 + N / 2 - 1; hz0 = terr.oz[l - 1] / 2 - oz; hz1 = hz0 + N / 2 - 1; }
    Vtx row[2][65]; u8 oc[2][65]; float half = c * N / 2; const Cam &K = cam; float sx = cw * 0.5f / K.F * 1.02f, sy = ch * 0.5f / K.F * 1.02f;
    for (int j = 0; j < V; j++) { Vtx *r = row[j & 1]; u8 *o = oc[j & 1];
      for (int i = 0; i < V; i++) { float x = (ox + i) * c, z = (oz + j) * c, d = mx(absf(x - K.e.x), absf(z - K.e.z)), m = sat((d / half - 0.62f) * 4.2f); float y = l == Terr::L - 1 ? terr.h[l][j * V + i] : mix(terr.h[l][j * V + i], terr.hc[l][j * V + i], m); f3 p = view({x, y, z}); r[i].p = p; o[i] = (p.z < 0.05f) | (p.x < -p.z * sx) << 1 | (p.x > p.z * sx) << 2 | (p.y < -p.z * sy) << 3 | (p.y > p.z * sy) << 4; }
      if (!j) continue; Vtx *a = row[(j - 1) & 1], *b = r; u8 *oa = oc[(j - 1) & 1]; int q = j - 1; bool hz = q >= hz0 && q <= hz1;
      for (int i = 0; i < N; i++) { if (hz && i >= hx0 && i <= hx1) continue; if (oa[i] & oa[i + 1] & o[i] & o[i + 1]) continue; bool d = (i + q) & 1; Vtx v[3];
        if (d) { v[0] = a[i]; v[1] = b[i]; v[2] = a[i + 1]; clipPush(t, v, 0, false, false, 0.06f); v[0] = a[i + 1]; v[1] = b[i]; v[2] = b[i + 1]; clipPush(t, v, 0, false, false, 0.06f); }
        else { v[0] = a[i]; v[1] = b[i]; v[2] = b[i + 1]; clipPush(t, v, 0, false, false, 0.06f); v[0] = a[i]; v[1] = b[i + 1]; v[2] = a[i + 1]; clipPush(t, v, 0, false, false, 0.06f); } }
    }
  }
  // a fire and a torch: what they add where (exposed irradiance)
  // cloud shadow over plants and things, on two coarse grids that move with the eye, a few points refreshed every frame
  enum { CG = 64 }; float cg[2][CG * CG]; int cgAt = 0; static float cgCell(int l) { return l ? 330.f : 45.f; }
  void overcast(bool all) { const Clouds &cl = *C->cl; for (int i = 0; i < (all ? 2 * CG * CG : 400); i++) { int q = cgAt++ % (2 * CG * CG), l = q / (CG * CG); q %= CG * CG; float s = cgCell(l); int bx = (int)flr(cam.e.x / s) - CG / 2, bz = (int)flr(cam.e.z / s) - CG / 2, x = bx + (((q & 63) - bx) & 63), z = bz + (((q >> 6) - bz) & 63); cg[l][q] = cl.shadow(x * s, z * s); } }
  float cloudAt(float x, float z) const { float d = mx(absf(x - cam.e.x), absf(z - cam.e.z)); int l = d > 1350; if (l && d > 10000) return 1; float s = 1 / cgCell(l), gx = x * s, gz = z * s, fx = flr(gx), fz = flr(gz); int i = (int)fx, j = (int)fz; float a = gx - fx, b = gz - fz; const float *p = cg[l]; int i0 = i & 63, i1 = (i + 1) & 63, j0 = (j & 63) * 64, j1 = ((j + 1) & 63) * 64; return mix(mix(p[j0 + i0], p[j0 + i1], a), mix(p[j1 + i0], p[j1 + i1], a), b); }
  int dbg = 0; TreeShade *OS = 0;                       // what the hiker, bridges and houses throw
  bool lampOn = false; f3 lampP[10]; float lampW[10] = {}; int nlamp = 0; float glow = 0; bool snowRoof = false; f3 fireP, fireC, torchP, torchD, torchC;
  MFN f3 lampAt(f3 p) const { f3 o = {0, 0, 0}; if (fireC.x > 0) { f3 d = fireP - p; float r = dot(d, d); if (r < 900) { float k = 1 - r / 900; o += fireC * (k * k / (0.6f + r)); } } if (torchC.x > 0) { f3 d = p - torchP; float r = sqf(dot(d, d)), c = dot(d, torchD) / mx(r, 0.01f), k = smooth(0.90f, 0.965f, c); if (k > 0 && r < 90) { float f = 1 - r / 90; o += torchC * (k * f / (1 + r * 0.55f + r * r * 0.02f)); } } for (int i = 0; i < nlamp; i++) { f3 d = lampP[i] - p; float r = dot(d, d); if (r < 900) o += f3{1, 0.58f, 0.24f} * (lampW[i] * 0.42f * PI * glow / (1.5f + r * 0.22f) * (1 - r / 900)); } return o * L->expo; }
  Vtx *vbuf[MAXT]; int vcap = 32000;
  OUTL void object(int t, const Obj &o) {
    const Geo &g = geos[o.geo]; const Mat &M = mats[o.mat]; const float *m = o.m; bool held = M.flags & 32; float sc = sqf(mx(m[0] * m[0] + m[1] * m[1] + m[2] * m[2], mx(m[3] * m[3] + m[4] * m[4] + m[5] * m[5], m[6] * m[6] + m[7] * m[7] + m[8] * m[8])));
    auto X = [&](float x, float y, float z) { return f3{m[0] * x + m[3] * y + m[6] * z + m[9], m[1] * x + m[4] * y + m[7] * z + m[10], m[2] * x + m[5] * y + m[8] * z + m[11]}; }; f3 bc = X(g.bx, g.by, g.bz), vc = held ? f3{bc.x, bc.y, -bc.z} : view(bc); float R = g.br * sc, sx = cw * 0.5f / cam.F, sy = ch * 0.5f / cam.F;
    if (vc.z < -R || absf(vc.x) > vc.z * sx + R * sqf(1 + sx * sx) || absf(vc.y) > vc.z * sy + R * sqf(1 + sy * sy)) return; if (R * cam.F < vc.z * 0.8f || (M.far > 0 && vc.z - R > M.far)) return;
    if (g.nv > vcap) return; Vtx *vb = vbuf[t]; float ou = fract(M.su * time), ov = fract(M.sv * time);
    float sh = 1; if (!(M.flags & 2)) { sh = TS->ready ? TS->at(bc.x, bc.y, bc.z) : 1; if (C->trees) sh *= C->trees->at(bc.x, bc.y, bc.z, 1); sh *= cloudAt(bc.x, bc.z); } f4 air = airAt(clampf((vc.x / mx(vc.z, 0.1f) * cam.F + cam.cx) / cw * 64, 0, 63.9f), mx(vc.z, 0)); f3 sun = L->sunC * sh; float kE = L->expo / PI / CMAX, afar = M.flags & 128 ? smooth(90, 420, vc.z) : 0; f3 base = M.color * o.tint, toEye = norm(cam.e + f3{0, vc.z * 0.5f, 0} - bc); if (held) { sh = 1; }
    for (int i = 0; i < g.nv; i++) { Vtx &v = vb[i]; f3 p = X(g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]); if ((M.flags & 16) && g.col && g.col[i * 4] > 55 && g.col[i * 4] < 250) p.y += 0.1f + 0.012f * mn(vc.z, 150); v.p = held ? f3{p.x, p.y, -p.z} : view(p); if (M.flags & 192) { float l = sqf(dot(v.p, v.p)); v.p = v.p * (1 - mn(M.flags & 64 ? 2.4f : 1.2f, l * 0.25f) / mx(l, 0.1f)); } f3 c = base; if (g.col) { f3 q = f3{(float)g.col[i * 4], (float)g.col[i * 4 + 1], (float)g.col[i * 4 + (M.flags & 64 ? 1 : 2)]} * (1.f / 255); c = c * mix(q * q, v3(0.42f), afar); }   // (rock too far off to make out is one grey, not a rash of specks)
      if (snowRoof && M.cut < -2.5f) c = {0.8f, 0.84f, 0.9f};
      if (!(M.flags & 2)) { float nx = g.nrm[i * 4], ny = g.nrm[i * 4 + 1], nz = g.nrm[i * 4 + 2]; f3 n = norm({m[0] * nx + m[3] * ny + m[6] * nz, m[1] * nx + m[4] * ny + m[7] * nz, m[2] * nx + m[5] * ny + m[8] * nz}); if (held) n = norm(cam.r * n.x + cam.u * n.y - cam.f * n.z); if ((M.flags & 1) && dot(n, held ? cam.f : p - cam.e) > 0) n = n * -1; if (afar > 0) n = norm(mix(n, toEye, afar)); float nl = mx(dot(n, L->sun), 0); c = c * (sun * nl + mix(L->down, L->up, n.y * 0.5f + 0.5f)) * kE; } else c = c * (L->expo / CMAX);
      if (M.flags & 16) { v.a[0] = base.x; v.a[1] = base.y; v.a[2] = base.z; if (g.col) { v.a[0] = g.col[i * 4] * (1.f / 255); v.a[1] = g.col[i * 4 + 1] * (1.f / 255); v.a[2] = g.col[i * 4 + 2] * (1.f / 255); } v.a[3] = v.a[4] = 0; continue; }
      c = c + M.emis * (L->expo / CMAX); if (lampOn && !(M.flags & 2)) c = c + base * lampAt(held ? cam.e + cam.f : p) * (1 / CMAX / PI); c = c * air[3] + f3{air[0], air[1], air[2]}; if ((M.flags & 64) && g.col) c.z = g.col[i * 4 + 2] * (g.col[i * 4 + 2] * (1.f / 65025)); v.a[0] = sqf(c.x); v.a[1] = sqf(c.y); v.a[2] = sqf(c.z); if (g.uv) { v.a[3] = g.uv[i * 2] + ou; v.a[4] = g.uv[i * 2 + 1] + ov; } else v.a[3] = v.a[4] = 0; }
    for (int i = 0; i < g.ni; i += 3) { Vtx v[3] = {vb[g.idx[i]], vb[g.idx[i + 1]], vb[g.idx[i + 2]]}; clipPush(t, v, o.mat, M.flags & 1, true, held ? 0.01f : 0.06f); }
  }
  // ---- plants: which are to be seen, nearest first
  OUTL void collect(int t, int s) {
    const Set &q = sets[s]; if (!q.on || !q.n) return; f3 v = view(q.c); float sx = cw * 0.5f / cam.F, sy = ch * 0.5f / cam.F; if (q.rad < 1e8f && (v.z < -q.rad || absf(v.x) > v.z * sx + q.rad * sqf(1 + sx * sx) || absf(v.y) > v.z * sy + q.rad * sqf(1 + sy * sy))) return; const Kind &k = kinds[q.kind];
    f3 dc = q.c - cam.e; if (q.rad < 1e8f && sqf(dc.x * dc.x + dc.z * dc.z) - q.rad > q.r1) return; float r0 = q.r0 * q.r0, r1 = q.r1 * q.r1; int n = nd[t]; Draw *o = dr[t]; float ex = cam.e.x, ey = cam.e.y, ez = cam.e.z, hx = sqf(1 + sx * sx), hy = sqf(1 + sy * sy);
    for (int i = 0; i < q.n && n < 89999; i++) { const Inst &a = q.p[i]; float dx = a.x - ex, dz = a.z - ez, d2 = dx * dx + dz * dz; if (d2 > r1 || d2 < r0) continue; float H = k.H * a.h, dy = a.y + H * 0.5f - ey, rad = H * 0.5f + k.R * a.w, z = dx * cam.f.x + dy * cam.f.y + dz * cam.f.z; if (z < 0.12f) continue; float x = dx * cam.r.x + dy * cam.r.y + dz * cam.r.z, y = dx * cam.u.x + dy * cam.u.y + dz * cam.u.z; if (absf(x) > z * sx + rad * hx || absf(y) > z * sy + rad * hy) continue; o[n++] = {1 / z, s, i}; }
    nd[t] = n;
  }
  struct Spr { float x0, y0, x1, y1, i0, i1, w0, w1; int cell, cell2; float mixv; f4 lx, sunc, a0, a1, air; int lv; float fade; float iz; int kind; float snow, wrap, pull; };
  Spr *spr = 0;
  void sortDraws(int threadsN) {             // radix on the high bits of the depth, nearest first
    int n = 0; static u32 cnt[2048]; for (int i = 0; i < 2048; i++) cnt[i] = 0; auto key = [](float z) { FI u; u.f = z; return 2047 - ((u.u - 0x38000000u) >> 15 & 2047); };
    for (int t = 0; t < threadsN; t++) for (int i = 0; i < nd[t]; i++) cnt[key(dr[t][i].iz)]++; u32 s = 0; for (int i = 0; i < 2048; i++) { u32 c = cnt[i]; cnt[i] = s; s += c; } for (int t = 0; t < threadsN; t++) for (int i = 0; i < nd[t]; i++) { u32 k = cnt[key(dr[t][i].iz)]++; if (k < 90000) order[k] = dr[t][i]; } nord = imn(s, 90000);
  }
  OUTL void project(int i0, int i1) {
    const Cam &K = cam; static const float EL[3] = {0, 30, 62};
    for (int i = i0; i < i1; i++) { const Draw &d = order[i]; const Set &q = sets[d.set]; const Kind &k = kinds[q.kind]; const Inst &a = q.p[d.i]; Spr &o = spr[i]; f3 c = {a.x, a.y + 0.5f * a.h * k.H, a.z}, te = K.e - c; float hd = sqf(te.x * te.x + te.z * te.z), dist = sqf(hd * hd + te.y * te.y), hx = te.x / mx(hd, 1e-4f), hz = te.z / mx(hd, 1e-4f), el = k.els > 1 ? acosf_(-te.y / dist) * 180 / PI - 90 : 0; if (k.els > 1 && a.h * k.H < 1.7f && dist < 200) { float gx = W->heightMip(a.x + 1.5f, a.z, 0) - W->heightMip(a.x - 1.5f, a.z, 0), gz = W->heightMip(a.x, a.z + 1.5f, 0) - W->heightMip(a.x, a.z - 1.5f, 0); el = clampf(el + atanf_(-(gx * hx + gz * hz) * (1 / 3.f)) * (180 / PI) * 0.9f, 0, 80); } int e = el < 15 ? 0 : el < 46 ? 1 : 2; float eq = clampf(el, e == 0 ? 0 : EL[e] - 15, e == 0 ? 15 : EL[e] + 14) * (PI / 180), se = sinf_(eq), ce = cosf_(eq);
      float g = 1; if (hd > q.r1 * q.soft) g = 1 - smooth(q.r1 * q.soft, q.r1, hd); if (q.r0 > 0) g *= 0.4f + 0.6f * smooth(q.r0, q.r0 * 1.2f, hd); float w = a.w * k.R * g, h = a.h * g; c.y = a.y + 0.5f * h * k.H; float hh = 0.5f * (k.H * ce * h + 2 * se * w); f3 up = {-hx * se * hh, ce * hh, -hz * se * hh};
      f3 t = view(c + up), b = view(c - up); if (t.z < 0.1f || b.z < 0.1f) { o.w0 = -1; continue; } o.i0 = 1 / t.z; o.i1 = 1 / b.z; o.x0 = t.x * K.F * o.i0 + K.cx; o.y0 = K.cy - t.y * K.F * o.i0; o.x1 = b.x * K.F * o.i1 + K.cx; o.y1 = K.cy - b.y * K.F * o.i1; f3 vc = view(c); float st = mn(sqf(vc.x * vc.x + vc.z * vc.z) / mx(vc.z, 0.05f), 1.6f); o.w0 = w * K.F * o.i0 * st; o.w1 = w * K.F * o.i1 * st; o.iz = 1 / vc.z; o.kind = q.kind; o.pull = 1 + mn(0.75f * k.R * a.w, 0.3f * vc.z) / vc.z;
      float lxx = hx * a.co - hz * a.si, lzz = hx * a.si + hz * a.co, az = atan2f_(lxx, lzz) / (2 * PI) * k.az; az -= flr(az / k.az) * k.az; int ka = (int)az; float f = az - ka; o.mixv = k.az > 1 ? smooth(0.36f, 0.64f, f) : 0; ka %= k.az; int row = imn(e, k.els - 1); o.cell = row * k.az + ka; o.cell2 = row * k.az + (ka + 1) % k.az;
      float px = absf(o.y1 - o.y0); o.snow = W->season == 2 ? smooth(W->snowline - 120, W->snowline + 160, a.y) * 0.85f : 0; o.lv = clampi((int)(log2f_(k.ch / mx(px, 1)) + 0.25f), 0, k.lv - 1); o.fade = 1;
      // light: the sun turned into the plant's own frame
      float sh = TS->ready ? TS->at(a.x, a.y + 0.7f * h * k.H, a.z) : 1, below = 1; if (C->trees && h * k.H < 3) sh *= C->trees->at(a.x, a.y + 0.5f * h * k.H, a.z, 1); sh *= cloudAt(a.x, a.z); if (OS && dist < 120 && h * k.H < 3) sh *= OS->at(a.x, a.y + 0.5f * h * k.H, a.z, dist); f3 sl = L->sun; o.lx = (f4){sl.x * a.co - sl.z * a.si, sl.y, sl.x * a.si + sl.z * a.co, 0};
      float kE = L->expo / PI / CMAX, back = mx(-(te.x * sl.x + te.y * sl.y + te.z * sl.z) / dist, 0); bool low_ = h * k.H < 3; back = low_ ? back * back * 0.15f + 0.025f : back * back * back * 0.16f + 0.02f; o.wrap = low_ ? 0.22f : 0; f3 T = {a.r, a.g, a.b}, sc = L->sunC * T * (kE * sh), am = (L->up + L->down) * 0.5f * T * (kE * below) + L->sunC * T * (kE * sh * PI * back), dm = (L->up - L->down) * 0.5f * T * (kE * below);
      f4 air = airAt(clampf(o.x1 / cw * 64, 0, 63.9f), vc.z); f4 tr = F4(air[3]); if (lampOn) am += lampAt({a.x, a.y + 0.6f * h * k.H, a.z}) * T * (0.7f / PI / CMAX); o.sunc = (f4){sc.x, sc.y, sc.z, 0} * tr; o.a0 = (f4){am.x, am.y, am.z, 0} * tr; o.a1 = (f4){dm.x, dm.y, dm.z, 0} * tr; o.air = (f4){air[0], air[1], air[2], 0}; }
  }
  void bins() {                             // sprites by band, order kept
    for (int i = 0; i <= nb; i++) bandAt[i] = 0; auto rng = [&](const Spr &s, int &a, int &b) { if (s.w0 < 0) { a = 1; b = 0; return; } a = imx(0, (int)flr(mn(s.y0, s.y1))) / BH; b = imn(ch - 1, (int)flr(mx(s.y0, s.y1))); b = b < 0 ? -1 : b / BH; if (a >= nb) { a = 1; b = 0; } };
    u32 tot = 0; for (int i = 0; i < nord; i++) { int a, b; rng(spr[i], a, b); for (int k = a; k <= b; k++) bandAt[k + 1]++, tot++; } if (tot > 600000) nord = 0; for (int i = 0; i < nb; i++) bandAt[i + 1] += bandAt[i]; static u32 at[256]; for (int i = 0; i < nb; i++) at[i] = bandAt[i]; if (nord) for (int i = 0; i < nord; i++) { int a, b; rng(spr[i], a, b); for (int k = a; k <= b; k++) bandList[at[k]++] = i; }
  }
  // ---- one band of the picture
  typedef u8 b16_ __attribute__((vector_size(16))); typedef unsigned long long u64_; typedef u64_ l2 __attribute__((vector_size(16)));
  INL f4 un8(u32 v) { b16_ a = (b16_)(i4){(int)v, 0, 0, 0}; return tof((i4)__builtin_shufflevector(a, a, 0, 4, 4, 4, 1, 4, 4, 4, 2, 4, 4, 4, 3, 4, 4, 4)); }
  // four texels blended in 16 bits: two side by side from each row; the answer is 0..1
  INL f4 bil(u64_ a, u64_ b, s8 U, s8 V) {
    b16_ z = {}; s8 x = (s8)__builtin_shufflevector((b16_)(l2){a, 0}, z, 0, 16, 1, 17, 2, 18, 3, 19, 4, 20, 5, 21, 6, 22, 7, 23) << 7, y = (s8)__builtin_shufflevector((b16_)(l2){b, 0}, z, 0, 16, 1, 17, 2, 18, 3, 19, 4, 20, 5, 21, 6, 22, 7, 23) << 7;
    x += mulq15(y - x, V); y = __builtin_shufflevector(x, x, 4, 5, 6, 7, 4, 5, 6, 7); x += mulq15(y - x, U); return tof((i4)__builtin_shufflevector(x, (s8)z, 0, 8, 1, 8, 2, 8, 3, 8)) * F4(1.f / 32640);
  }
  INL u64_ two8(const u32 *p) { u64_ v; __builtin_memcpy(&v, p, 8); return v; }
  void sprite(const Spr &s, int y0, int y1, float *bmin) {
    const Kind &k = kinds[s.kind]; int w = k.cw >> s.lv, h = k.ch >> s.lv, W0 = w * k.az, nn = s.lv ? s.lv : 1, ns_ = nn - s.lv, nw = k.cw >> nn, nh = k.ch >> nn, NW = nw * k.az; const u32 *ta = k.c[s.lv], *tn = k.n[nn]; float dy = s.y1 - s.y0, wr = 1 / (1 + s.wrap * 0.6f); if (dy < 0.3f) return; int ya = imx(y0, (int)flr(s.y0 + 0.5f)), yb = imn(y1 - 1, (int)flr(s.y1 - 0.5f)); f4 A = s.air; int bw = (cw + 7) >> 3; float cov = 1 + s.lv * 0.3f; bool two = s.mixv > 0.02f && s.mixv < 0.98f; int c0 = s.mixv >= 0.98f ? s.cell2 : s.cell;
    const u32 *ca = ta + (c0 / k.az) * h * W0 + (c0 % k.az) * w, *cn = tn + (c0 / k.az) * nh * NW + (c0 % k.az) * nw, *cb = ta + (s.cell2 / k.az) * h * W0 + (s.cell2 % k.az) * w;
    for (int y = ya; y <= yb; y++) { float t = (y + 0.5f - s.y0) / dy, z0_ = mix(s.i0, s.i1, t), z = z0_ * s.pull, xc = mix(s.x0, s.x1, t), hw = mix(s.w0, s.w1, t), v = (t * s.i1 / z0_); int xa = imx(0, (int)flr(xc - hw + 0.5f)), xb = imn(cw - 1, (int)flr(xc + hw - 0.5f)); if (xa > xb) continue; float vf = v * h - 0.5f, vi = flr(vf), fv = vf - vi; int v0 = clampi((int)vi, 0, h - 1), v1 = imn(v0 + 1, h - 1); if (vi < 0) fv = 0; float du = w / (2 * hw), u = (xa + 0.5f - xc + hw) * du - 0.5f; float *bz = bmin + ((y - y0) >> 3) * bw; const float *dz = iz + y * cw; float *la = lay + (size_t)y * cw * 4, *ds = izs + y * cw;
      const u32 *r0 = ca + v0 * W0, *r1 = ca + v1 * W0, *q0 = cb + v0 * W0, *q1 = cb + v1 * W0, *nr = cn + ((fv > 0.5f ? v1 : v0) >> ns_) * NW;
      i16 fv_ = (i16)(fv * 32767); const s8 V = {fv_, fv_, fv_, fv_, fv_, fv_, fv_, fv_};
      for (int x = xa; x <= xb;) { int e = imn(xb, x | 7); if (z < bz[x >> 3]) { u += du * (e + 1 - x); x = e + 1; continue; }
        for (; x <= e; x++, u += du) { if (dz[x] > z) continue; float *l = la + x * 4; if (l[3] < 0.004f) continue; int a = (int)(u + 1) - 1; float fu = u - a; if (a < 0) { a = 0; fu = 0; } else if (a > w - 2) { a = w - 2; fu = 1; } u64_ t0 = two8(r0 + a), t1 = two8(r1 + a); if (!two && !((t0 | t1) & 0xff000000ff000000ull)) continue;
          i16 u_ = (i16)(fu * 32767); const s8 U = {u_, u_, u_, u_, u_, u_, u_, u_}; f4 c = bil(t0, t1, U, V); if (two) c += (bil(two8(q0 + a), two8(q1 + a), U, V) - c) * F4(s.mixv);
          float al = c[3]; if (al < 0.02f) continue; float na_ = mn(1, al * cov); if (na_ > 0.9f) na_ = 1; c *= F4(na_ / al); f4 n = un8(nr[(a + (fu > 0.5f)) >> ns_]) * F4(2.f / 255) - F4(1); f4 p = n * s.lx; float nl = (p[0] + p[1] + p[2] + s.wrap) * wr; nl = nl < 0 ? 0 : nl; if (s.snow > 0) { float q = s.snow * sat((n[1] - 0.12f) * 2.6f); c *= F4(1 - 0.5f * s.snow); c += ((f4){0.9f * na_, 0.92f * na_, 0.95f * na_, 0} - c) * F4(q); } f4 Lr = s.sunc * F4(nl) + s.a0 + s.a1 * F4(n[1]); f4 o = sqrt4(c * c * Lr + A * F4(na_ * na_)); float T = l[3]; o[3] = 0; f4 q = load4(l) + o * F4(T); q[3] = T * (1 - na_); store4(l, q); if (T > 0.5f && q[3] <= 0.5f) ds[x] = z; }
      } }
  }
  void raster(int t, const Tri &T, int ti, int y0, int y1) {
    int ya = imx(T.y0, y0), yb = imn(T.y1, y1 - 1); if (ya > yb) return; const f4 S0 = {0, 1, 2, 3}; const Mat &M = mats[T.mat]; int X0 = T.x0 & ~3; bool plain = T.att == -2; f3 zp; const Att *A = 0; if (plain) zp = izA[t][ti]; else A = &att[t][T.att]; bool held = M.flags & 32; const Tex *tx = !plain && M.tex >= 0 && !(snowRoof && M.cut < -2.5f) ? &tex[M.tex] : 0; int lv = 0;
    auto pl = [&](int k, float &a, float &b, float &c) { a = b = c = 0; for (int j = 0; j < 3; j++) { a += T.A[j] * A->a[k][j]; b += T.B[j] * A->a[k][j]; c += T.C[j] * A->a[k][j]; } }; float P[6][3]; if (!plain) { for (int k = 0; k < 6; k++) pl(k, P[k][0], P[k][1], P[k][2]); zp = {P[5][0], P[5][1], P[5][2]};
      if (tx) { float mx_ = (T.x0 + T.x1) * 0.5f, my = (T.y0 + T.y1) * 0.5f, z = 1 / mx(P[5][0] * mx_ + P[5][1] * my + P[5][2], 1e-6f), u = (P[3][0] * mx_ + P[3][1] * my + P[3][2]) * z, v = (P[4][0] * mx_ + P[4][1] * my + P[4][2]) * z, ux = (P[3][0] - u * P[5][0]) * z * tx->w, uy = (P[3][1] - u * P[5][1]) * z * tx->w, vx = (P[4][0] - v * P[5][0]) * z * tx->h, vy = (P[4][1] - v * P[5][1]) * z * tx->h; lv = clampi((int)(0.5f * log2f_(mx(mx(ux * ux + vx * vx, uy * uy + vy * vy), 1e-6f)) + 0.5f), 0, tx->lv - 1); } }
    f4 ax[3], stepx[3]; for (int k = 0; k < 3; k++) ax[k] = F4(T.A[k]) * S0, stepx[k] = F4(T.A[k] * 4); f4 zx = F4(zp.x) * S0; int tw = 0, th = 0; const u32 *tp = 0; if (tx) { tw = imx(1, tx->w >> lv); th = imx(1, tx->h >> lv); tp = tx->px[lv]; } u8 mid = plain ? 1 : 2; if (!plain && (M.flags & 16)) mid = 3; bool blend = M.flags & 8, soft_ = lv == 0 || (M.flags & 72);
    for (int y = ya; y <= yb; y++) { float fy = (float)y; f4 e0 = F4(T.A[0] * X0 + T.B[0] * fy + T.C[0]) + ax[0], e1 = F4(T.A[1] * X0 + T.B[1] * fy + T.C[1]) + ax[1], e2 = F4(T.A[2] * X0 + T.B[2] * fy + T.C[2]) + ax[2], z = F4(zp.x * X0 + zp.y * fy + zp.z) + zx; float *dz = iz + y * cw; u32 *dc = col + y * cw; u8 *dm = mt + y * cw;
      for (int x = X0; x <= T.x1; x += 4, e0 += stepx[0], e1 += stepx[1], e2 += stepx[2], z += F4(zp.x * 4)) { i4 in = (e0 >= F4(0)) & (e1 >= F4(0)) & (e2 >= F4(0)); f4 zz = held ? z * F4(0.f) + F4(1e3f) + z : z; f4 o = load4(dz + x); in &= zz > o; int b = bits4(in); if (!b) continue;
        if (plain) { store4(dz + x, sel(in, zz, o)); for (int i = 0; i < 4; i++) if (b >> i & 1) dm[x + i] = mid; continue; }
        for (int i = 0; i < 4; i++) if (b >> i & 1) { float X = (float)(x + i), w = 1 / z[i], r = (P[0][0] * X + P[0][1] * fy + P[0][2]) * w, g = (P[1][0] * X + P[1][1] * fy + P[1][2]) * w, bl = (P[2][0] * X + P[2][1] * fy + P[2][2]) * w, al = M.alpha; if (M.flags & 64) { al *= bl; bl = g; }
          if (tx) { float u = (P[3][0] * X + P[3][1] * fy + P[3][2]) * w, v = (P[4][0] * X + P[4][1] * fy + P[4][2]) * w; f4 q; if (soft_) { float U_ = fract(u) * tw - 0.5f + tw, V_ = fract(v) * th - 0.5f + th; int iu = (int)U_, iv = (int)V_; float a = U_ - iu, b_ = V_ - iv; int i0 = iu % tw, i1 = (iu + 1) % tw, j0 = iv % th * tw, j1 = (iv + 1) % th * tw; f4 e = un8(tp[j0 + i0]), h = un8(tp[j1 + i0]); e += (un8(tp[j0 + i1]) - e) * F4(a); h += (un8(tp[j1 + i1]) - h) * F4(a); q = e + (h - e) * F4(b_); } else q = un8(tp[(int)(fract(v) * th) * tw + (int)(fract(u) * tw)]); q *= F4(1.f / 255); if ((M.flags & 4) && q[3] < M.cut) continue; r *= q[0]; g *= q[1]; bl *= q[2]; al *= q[3]; if (glow > 0.01f && M.cut < -0.5f && M.cut > -2.5f) { float a_ = M.cut < -1.5f ? 1 : mn((1 - q[3]) * 2, 1); al = 1; if (a_ > 0.02f) { int ci = (int)flr(u), cj = (int)flr(v); if (lat(ci + 91, cj + 37) > 0.35f) { float rm = lat(ci + 5, cj + 11), cu = lat(ci + 53, cj + 7), k = a_ * glow * (0.2f + 0.75f * rm * rm) * (0.55f + 0.9f * fract(v)) * L->expo / CMAX; r = sqf(r * r + k); g = sqf(g * g + k * (0.44f + 0.16f * cu)); bl = sqf(bl * bl + k * (0.13f + 0.14f * cu)); } } } }
          if (blend) { if (al < 0.01f) continue; f3 o_ = unpack11s(dc[x + i]); r = mix(o_.x, r, al); g = mix(o_.y, g, al); bl = mix(o_.z, bl, al); dc[x + i] = pack(r, g, bl); if (!dm[x + i]) dm[x + i] = 0; continue; }
          dz[x + i] = zz[i]; dc[x + i] = pack(r, g, bl); dm[x + i] = mid; }
      } }
  }
  MFN static u32 pack(float r, float g, float b) { return (u32)(sat(r) * 2047 + 0.5f) << 21 | (u32)(sat(g) * 2047 + 0.5f) << 10 | (u32)(sat(b) * 1023 + 0.5f); }
  OUTL void band(int b, int threadsN) {
    int y0 = b * BH, y1 = imn(ch, y0 + BH); for (int i = y0 * cw; i < y1 * cw; i++) { iz[i] = 0; izs[i] = 0; mt[i] = 0; } for (size_t i = (size_t)y0 * cw; i < (size_t)y1 * cw; i++) store4(lay + i * 4, (f4){0, 0, 0, 1});
    for (int pass = 0; pass < 2; pass++) { for (int t = 0; t < threadsN; t++) for (int i = 0; i < nt[t]; i++) { const Tri &T = tri[t][i]; if (T.y0 >= y1 || T.y1 < y0) continue; bool bl = T.att != -2 && (mats[T.mat].flags & 8); if (bl != (pass == 1)) continue; raster(t, T, i, y0, y1); } if (pass) break;
    int bw = (cw + 7) >> 3; float bm[4 * 256]; for (int j = 0; j < (y1 - y0 + 7) >> 3; j++) for (int i = 0; i < bw; i++) { float m = 1e9f; for (int y = y0 + j * 8; y < imn(y1, y0 + j * 8 + 8); y++) for (int x = i * 8; x < imn(cw, i * 8 + 8); x++) m = mn(m, iz[y * cw + x]); bm[j * bw + i] = m; }
    TIME(14); int since = 0; for (u32 i = bandAt[b]; i < bandAt[b + 1]; i++) { sprite(spr[bandList[i]], y0, y1, bm); if (++since == 40) { since = 0; for (int j = 0; j < (y1 - y0 + 7) >> 3; j++) for (int c = 0; c < bw; c++) { if (bm[j * bw + c] > 1e8f) continue; float m = 0; for (int y = y0 + j * 8; y < imn(y1, y0 + j * 8 + 8); y++) for (int x = c * 8; x < imn(cw, c * 8 + 8); x++) m = mx(m, lay[(y * cw + x) * 4 + 3]); if (m < 0.004f) bm[j * bw + c] = 1e9f; } } }
    { TIME(13); shade(y0, y1); } }   // the ground last: most of it is behind the plants
  }
  // ground and distance, per pixel
  // the walls of a gorge stand too steep for ground painted from above: their rock is laid on from the side
  bool gorge = false;
  OUTL void cliff(float X, float Y, float Z, float w, f3 &q, int x, int y) const {
    bool in = false; float e = 1.2f; for (int i = 0; i < W->npatch; i++) { const Patch &p = W->patch[i]; in |= X > p.x0 + e && X < p.x1 - e && Z > p.z0 + e && Z < p.z1 - e; } if (!in) return;
    float hx = W->height(X + 0.7f, Z) - W->height(X - 0.7f, Z), hz = W->height(X, Z + 0.7f) - W->height(X, Z - 0.7f); f3 n = norm(f3{-hx, 1.4f, -hz}); float k = smooth(0.8f, 0.55f, n.y); if (k <= 0) return;
    float ax = absf(n.x), az = absf(n.z), m = smooth(0.42f, 0.58f, ax / mx(ax + az, 1e-4f)), t = w / cam.F; f3 c = {0, 0, 0}, b = {0, 0, 0};
    if (m > 0) { Det g = C->G->planar(Z, Y, 2, 5.5f, 1, 0.6f, t); c += g.c * m; b += f3{0, g.p.z, g.p.x} * m; } if (m < 1) { Det g = C->G->planar(X, Y, 2, 5.5f, 1, 0.6f, t); c += g.c * (1 - m); b += f3{g.p.x, g.p.z, 0} * (1 - m); }
    n = norm(n + b * 0.8f); float sh = TS->ready ? TS->at(X, Y, Z) : 1; sh *= cloudAt(X, Z); f3 li = L->sunC * (mx(dot(n, L->sun), 0) * sh) + mix(L->down, L->up, n.y * 0.5f + 0.5f) * 0.8f; float st = 0.8f + 0.4f * vnoise(X * 0.13f + Z * 0.11f, Y * 0.3f); q = mix(q, f3{0.2f, 0.19f, 0.172f} * c * li * (st * L->expo / PI / CMAX), k);
  }
  void shade(int y0, int y1) {
    const Cam &K = cam; float iF = 1 / K.F;
    for (int y = y0; y < y1; y++) { float sy = (K.cy - y - 0.5f) * iF; f3 d0 = K.f + K.u * sy + K.r * ((0.5f - K.cx) * iF), dx = K.r * iF; const u8 *m = mt + y * cw; const float *z = iz + y * cw; u32 *c = col + y * cw; const float *lr = lay + (size_t)y * cw * 4; float ks = 64.f / cw, vy = (y + 0.5f) / ch, up_ = 1; if (rayMax > 0) { float e = d0.y / sqf(dot(d0, d0)) * rayMax / 60; up_ = e > 0.01f ? (1 - expf_(-e)) / e : 1; }
      // the far view: exact direction every eighth pixel, straight lines between
      float paz = 0, pel = 0, saz = 0, sel_ = 0; int next = -1;
      f4 gX, gZ, gW; i4 gL; int have4 = -1; const f4 lx0 = F4(d0.x), lz0 = F4(d0.z); const float ly = d0.y, lk = iF * (1 / Clip::T0);   // where four pixels at a time meet the ground, and how finely to read it (dx is level)
      for (int x = 0; x < cw; x++) { if (m[x] >= 2) continue; if (lr[x * 4 + 3] < 0.004f) { c[x] = 0; continue; }
        if (m[x] == 0) { if (x >= next || next < 0) { auto ang = [&](int X, float &a, float &e) { f3 d = d0 + dx * (float)X; a = atan2f_(d.z, d.x); e = atan2f_(d.y, sqf(d.x * d.x + d.z * d.z)); }; int X0 = x & ~7; float a1, e1; ang(X0, paz, pel); ang(X0 + 8, a1, e1); float da = a1 - paz; if (da > PI) da -= 2 * PI; if (da < -PI) da += 2 * PI; saz = da / 8; sel_ = (e1 - pel) / 8; next = X0 + 8; }
          int k = x & 7; f3 q = farAt(paz + saz * k, pel + sel_ * k); if (rayMax > 0) { float g = x * ks; int gi = (int)g; g -= gi; f3 v = mix(mix(veil[gi][1], veil[gi + 1][1], g), mix(veil[gi][0], veil[gi + 1][0], g), vy) * (0.62f * up_ / CMAX); q = q * q + v; q = {sqf(q.x), sqf(q.y), sqf(q.z)}; } c[x] = pack(q.x, q.y, q.z); continue; }
        next = -1; int x4 = x & ~3, q_ = x & 3; if (have4 != x4) { have4 = x4; f4 xs = F4((float)x4) + (f4){0, 1, 2, 3}; gW = F4(1) / max4(load4(z + x4), F4(1e-6f)); f4 vx = lx0 + F4(dx.x) * xs, vz = lz0 + F4(dx.z) * xs, h2 = vx * vx + vz * vz, g2 = F4(ly < 0 ? ly * ly : 0); gX = F4(K.e.x) + vx * gW; gZ = F4(K.e.z) + vz * gW;
          f4 lg = tof((i4)(gW * F4(lk))) * F4(1.f / 8388608) - F4(126.957f - bias); lg += sel((i4)(g2 < h2 * F4(0.0144f)), F4(0.8f), sel((i4)(g2 < h2 * F4(0.09f)), F4(0.45f), F4(0))); gL = toi(min4(max4(lg, F4(0)), F4(Clip::LV - 1))); }
        float w = gW[q_], X = gX[q_], Z = gZ[q_]; f3 d = {0, ly + dx.y * x, 0}; int lv = gL[q_]; f4 Q; if (!C->tap4(lv, X, Z, Q)) Q = F4(0.2f); f4 a = airAt((x + 0.5f) * ks, w); Q *= Q; if (gorge && w < 260) { f3 q = {Q[0], Q[1], Q[2]}; cliff(X, K.e.y + d.y * w, Z, w, q, x, y); Q = (f4){q.x, q.y, q.z, 0}; } if (OS && w < 160 && !(dbg & 4)) { float Y = K.e.y + d.y * w, s = OS->at(X, Y, Z, w); if (s < 0.99f) { float e = TS->ready ? TS->at(X, Y, Z) : 1; if (C->trees) e *= C->trees->at(X, Y, Z, 0.4f); e *= cloudAt(X, Z); float am = luma(L->up), su = luma(L->sunC) * mx(L->sun.y, 0) * e; Q *= F4((am + su * s) / mx(am + su, 1e-6f)); } } if (lampOn && w < 90) { f3 e = lampAt({X, K.e.y + d.y * w, Z}); if (e.x > 0) { float am = mx(luma(L->up) * L->expo, 1e-5f), al = (Q[0] * 0.2126f + Q[1] * 0.7152f + Q[2] * 0.0722f) / am; al = mn(al, 0.12f); Q += (f4){e.x * al, e.y * 0.93f * al, e.z * 0.8f * al, 0}; } } c[x] = pk11(sqrt4(Q * F4(a[3]) + a)); }
    }
  }
  float farMix = 1;                          // while a fresh far view fades in
  MFN f3 farAt(float az, float el) const { f3 q = P->tap(P->cur, az, el); if (farMix < 1) q = mix(P->tap(P->cur ^ 1, az, el), q, farMix); return q; }
  // ---- water: rippled mirrors of what is already in the picture, and of the far view beyond it
  bool wet = false; f3 rings[8]; float ringW[8] = {};
  OUTL void settle(int b) { int y0 = b * BH, y1 = imn(ch, y0 + BH); for (int y = y0; y < y1; y++) for (int x = 0; x < cw; x++) { size_t i = (size_t)y * cw + x; if (mt[i] == 3) continue; f4 l = load4(lay + i * 4); if (l[3] < 0.9999f) col[i] = pk11(un11(col[i]) * F4(l[3]) + l); if (izs[i] > iz[i]) iz[i] = izs[i]; store4(lay + i * 4, (f4){0, 0, 0, 1}); } }
  float waves(float x, float z) const { float t = time; return vnoise(x * 0.3f + t * 0.25f, z * 0.3f + t * 0.15f) * 0.5f + vnoise(x * 1.1f - t * 0.35f, z * 1.1f + t * 0.3f) * 0.33f + vnoise((0.8f * x + 0.6f * z) * 2.7f + t * 0.6f, (0.8f * z - 0.6f * x) * 2.7f + t * 0.2f) * 0.17f; }
  OUTL void water(int b) {
    int y0 = b * BH, y1 = imn(ch, y0 + BH); const Cam &K = cam; float iF = 1 / K.F, kE = L->expo / CMAX; f3 amb = mix(L->up, L->down, 0.3f), sunE = L->sunC;
    for (int y = y0; y < y1; y++) { f3 d0 = K.f + K.u * ((K.cy - y - 0.5f) * iF) + K.r * ((0.5f - K.cx) * iF); for (int x = 0; x < cw; x++) { size_t i = (size_t)y * cw + x; if (mt[i] != 3) continue; if (lay[i * 4 + 3] < 0.004f) { col[i] = 0; continue; } float w = 1 / iz[i]; f3 d = d0 + K.r * (x * iF), p = K.e + d * w; float dl = sqf(dot(d, d)), dist = w * dl; f3 V = d * (-1 / dl); f3 at = unpack11s(col[i]); bool stream = at.x > 0.1f; float foam = at.y, sl = at.z; // red: running water, green: broken, blue: how fast
        if (stream && at.x < 0.97f) { // a creek or river: the channel swings from bank to bank of its ribbon (paths.js)
          float WD = sl * 20, rx = absf((at.x - 0.25f) * (1 / 0.7f) - 0.5f - (vnoise(p.x * 0.09f + 11, p.z * 0.09f) - 0.5f) * 0.3f), hw = 0.263f * (0.62f + 0.75f * vnoise(p.x * 0.15f, p.z * 0.15f)), gr = foam, near_ = 1 - smooth(40, 200, dist), ed = (hw - rx) * WD + (vnoise(p.x * 1.7f, p.z * 1.7f) - 0.5f) * 0.5f + (vnoise(p.x * 5.3f, p.z * 5.3f) - 0.5f) * 0.22f * near_, dep = smooth(0, 0.75f + 0.12f * WD, ed) * mix(0.42f, 0.16f, gr);
          float t = time * (0.9f + 1.5f * gr), n0 = vnoise(p.x * 2.2f + t * 0.5f, p.z * 2.2f - t), n1 = vnoise(p.x * 5.5f - t * 0.9f, p.z * 5.5f + t * 1.6f); f3 rp = {(vnoise(p.x * 2.2f + t * 0.5f + 0.35f, p.z * 2.2f - t) - n0) * 0.32f + (n1 - 0.5f) * 0.05f, 0, (vnoise(p.x * 2.2f + t * 0.5f, p.z * 2.2f - t + 0.35f) - n0) * 0.32f + (n1 - 0.5f) * 0.05f};
          f3 bed = v3(0.2f); int lv = clampi((int)(log2f_(w * iF * (1 / Clip::T0)) + bias), 0, Clip::LV - 1); float bend = ed > 0 ? dep * 0.55f : 0; C->tap(lv, p.x + rp.x * bend * 1.6f, p.z + rp.z * bend * 1.6f, bed); bed = bed * bed; f3 c = bed * mix(1, 0.5f, smooth(-0.42f, 0.02f, ed)); float wat = smooth(-0.015f, 0.05f + w * iF, ed) * (1 - smooth(180, 320, dist));
          if (wat > 0) { float sh = TS->ready ? TS->at(p.x, p.y, p.z) : 1; if (C->trees && dist < 120) sh *= C->trees->at(p.x, p.y, p.z, 0.4f); sh *= cloudAt(p.x, p.z); if (OS && dist < 150) sh *= OS->at(p.x, p.y, p.z, dist); f3 li = (amb + sunE * sh) * kE; float ne = 1 - absf(vnoise(p.x * 4.2f + time * 0.5f, p.z * 4.2f - time * 0.35f) + vnoise(p.x * 4.9f - time * 0.42f, p.z * 4.9f - time * 0.3f) - 1); ne *= ne; ne *= ne * ne; f3 q = bed * f3{expf_(-dep * 3.0f), expf_(-dep * 1.7f), expf_(-dep * 2.3f)} * (0.5f + 0.4f * ne * near_) + f3{0.008f, 0.019f, 0.016f} * smooth(0.05f, 0.4f, dep) * li;
            f3 N = norm({rp.x * near_, 1, rp.z * near_}); float nv = mx(dot(N, V), 0), g = 1 - nv, fr = 0.02f + 0.98f * g * g * g * g * g; f3 R = N * (2 * nv) - V; R.y = mx(R.y, 0.02f); R = norm(R); f3 rf = farAt(atan2f_(R.z, R.x), atan2f_(R.y, sqf(R.x * R.x + R.z * R.z))); rf = rf * rf; float hi = smooth(1450, 1650, p.y), wood_ = 1 - smooth(mix(0.26f, 0.05f, hi), mix(0.85f, 0.36f, hi), R.y + 0.12f * (n0 - 0.5f)); rf = mix(rf, amb * kE * mix(f3{0.035f, 0.05f, 0.032f}, f3{0.06f, 0.058f, 0.05f}, hi) * 3, wood_ * 0.9f);
            q = mix(q, rf, fr * 0.8f); { f3 Hs = norm(V + L->sun); float nh = mx(dot(N, Hs), 0); nh *= nh; nh *= nh; nh *= nh; nh *= nh; nh *= nh; nh *= nh; nh *= nh; q += sunE * (kE * sh * nh * 0.5f * near_); }
            float fz = p.z - t * 0.8f, fx = p.x + (n0 - 0.5f) * 0.35f, th = 1 - absf(vnoise(fx * 4.1f, fz * 2.6f) + vnoise(fx * 5.2f, fz * 3.1f + 19) - 1), th2 = 1 - absf(vnoise(fx * 11, fz * 6.2f + 5) + vnoise(fx * 13, fz * 7.1f + 41) - 1); th *= th; th2 *= th2; float lace = th * th * 0.6f + th2 * th2 * 0.4f, riff = smooth(0.5f, 0.85f, vnoise(p.x * 0.9f + 5, p.z * 0.6f + 40) * 0.7f + vnoise(p.x * 2.3f, p.z * 1.6f + 9) * 0.3f + gr * 0.3f), wh = mx(riff * (0.6f + 0.4f * gr), smooth(0.14f, 0.02f, ed) * 0.45f), fo = wh * smooth(0.3f, 0.8f, lace * 0.95f + wh * 0.12f) * smooth(0, 0.05f, ed); fo = mx(fo, smooth(0.5f, 0.9f, gr) * smooth(0.35f, 0.7f, n1 * 0.6f + lace * 0.6f));
            q = mix(q, li * 0.62f / PI * PI * 0.33f, fo * 0.86f); c = mix(c, q, wat); }
          f4 a = airAt((x + 0.5f) * 64.f / cw, w); c = c * a[3] + f3{a[0], a[1], a[2]}; if (wat <= 0) { /* the ground already has its air */ }
          const float *l = lay + i * 4; col[i] = pack(sqf(c.x) * l[3] + l[0], sqf(c.y) * l[3] + l[1], sqf(c.z) * l[3] + l[2]); store4(lay + i * 4, (f4){0, 0, 0, 1}); continue; }
        float depth, e = stream ? 0.12f : 0.4f, k = stream ? 0.5f : 0.1f * (1 - smooth(50, 1500, dist)) + 0.02f, br = 0; float sx = p.x, sz = p.z; f3 N; if (!stream) { br = smooth(0.42f, 0.75f, vnoise(p.x * 0.012f + time * 0.02f, p.z * 0.03f)); k *= 0.45f + 1.9f * br; depth = p.y - W->heightMip(p.x, p.z, 0); float w0 = waves(sx, sz); N = {(w0 - waves(sx + e, sz)) * k, 1, (w0 - waves(sx, sz + e)) * k}; }
        else { depth = 0.22f; float t = time * (1.2f + 2 * sl), s = 2.2f; auto f = [&](float X, float Z) { return vnoise(X * s + t * 0.7f, Z * s - t) * 0.6f + vnoise(X * s * 2.7f - t * 1.7f, Z * s * 2.7f + t) * 0.4f; }; float w0 = f(sx, sz); k = 0.55f * (0.4f + sl) / (1 + dist * 0.03f); N = {(w0 - f(sx + e, sz)) * k / e * 0.25f, 1, (w0 - f(sx, sz + e)) * k / e * 0.25f}; foam = sat(foam * 1.3f * smooth(0.35f, 0.75f, w0 + foam * 0.35f)); }
        if (dist < 90) for (int q = 0; q < 8; q++) if (ringW[q] > 0) { float ax = p.x - rings[q].x, az = p.z - rings[q].y, r = sqf(ax * ax + az * az), age = rings[q].z, xx = r - age * 0.95f, s = sinf_(xx * 11) * expf_(-xx * xx * (2.2f / (1 + age * 0.5f))) * ringW[q] * expf_(-age * 0.55f) / (1 + r * 0.35f) * smooth(0, 0.12f, r) * 0.3f; N.x += ax / mx(r, 0.05f) * s; N.z += az / mx(r, 0.05f) * s; }
        N = norm(N); float nv = mx(dot(N, V), 0), g = 1 - nv, fr = 0.03f + 0.97f * g * g * g * g * g; f3 R = N * (2 * dot(N, V)) - V; R.y = mx(R.y, 0.02f); R = norm(R); f3 rf = farAt(atan2f_(R.z, R.x), atan2f_(R.y, sqf(R.x * R.x + R.z * R.z)));
        { float t = mx(dist * 0.5f, 3), ok = 0; int hx = 0, hy = 0; for (int it = 0; it < 7; it++) { f3 v = view(p + R * t); if (v.z < 0.2f) break; float X = v.x / v.z * K.F + K.cx, Y = K.cy - v.y / v.z * K.F; if (X < 0 || X >= cw || Y < 0 || Y >= ch) { if (it) t *= 0.5f; else break; continue; } hx = (int)X; hy = (int)Y; size_t j = (size_t)hy * cw + hx; if (mt[j] == 3 || iz[j] <= 1e-6f) { t *= 2.2f; if (t > 1200) break; continue; } float z = 1 / iz[j], df = z - v.z; if (absf(df) < 0.06f * z + 0.6f) { ok = 1; break; } t = df > 0 ? t + df * 0.8f : t * 0.6f; if (t > 1500) break; } if (ok > 0) { float ed = smooth(0, 0.06f * cw, mn((float)hx, (float)(cw - hx))) * smooth(0, 0.08f * ch, (float)hy); rf = mix(rf, unpack11s(col[(size_t)hy * cw + hx]), ed); } }
        rf = rf * rf; float sh = TS->ready ? TS->at(p.x, p.y, p.z) : 1; if (C->trees && dist < 120) sh *= C->trees->at(p.x, p.y, p.z, 0.4f); f3 li = (amb + sunE * (sh * 0.4f)) * kE, body = mix(f3{0.034f, 0.036f, 0.022f}, f3{0.0035f, 0.0105f, 0.012f}, smooth(0.1f, 2.2f, depth)) * li; float f = sat(fr * 1.05f + 0.05f); f3 c = mix(body, rf, f);
        float clr = expf_(-mx(depth, 0) * 1.5f / mx(V.y, 0.12f)) * (1 - fr) * 0.92f; if (clr > 0.02f) { f3 bed; int lv = clampi((int)(log2f_(w * iF * (1 / Clip::T0)) + bias), 0, Clip::LV - 1); if (C->tap(lv, p.x + N.x * depth * 0.6f, p.z + N.z * depth * 0.6f, bed)) c = mix(c, bed * bed * (0.8f + 0.2f * at.x) + rf * f, clr); }
        { float r2 = 0.0016f + 0.012f * br + 0.03f * smooth(60, 1500, dist) + (stream ? 0.01f : 0); f3 Hs = norm(V + L->sun); float nh = mx(dot(N, Hs), 0), q = nh * nh * (r2 - 1) + 1, vh = 1 - mx(dot(V, Hs), 0), nl = mx(dot(N, L->sun), 0); c += sunE * (kE * sh * nl * mn(r2 / (3.14159f * q * q) * 0.25f / mx(nl * 0.5f + nv * 0.5f, 0.05f), 60) * (0.02f + 0.98f * vh * vh * vh * vh * vh)); }
        if (foam > 0) c = mix(c, (amb + sunE * sh) * (kE * 0.24f), foam * 0.85f); f4 a = airAt((x + 0.5f) * 64.f / cw, w); c = c * a[3] + f3{a[0], a[1], a[2]}; const float *l = lay + i * 4; col[i] = pack(sqf(c.x) * l[3] + l[0], sqf(c.y) * l[3] + l[1], sqf(c.z) * l[3] + l[2]); store4(lay + i * 4, (f4){0, 0, 0, 1}); } }
  }
  Puff *puffs = 0; int np = 0;
  void puff(const Puff &p, int y0, int y1) {
    bool star = p.rad < 0; f3 v = star ? f3{p.x * cam.r.x + p.y * cam.r.y + p.z * cam.r.z, p.x * cam.u.x + p.y * cam.u.y + p.z * cam.u.z, p.x * cam.f.x + p.y * cam.f.y + p.z * cam.f.z} : view({p.x, p.y, p.z}); if (v.z < (star ? 0.05f : 0.12f)) return; float X = v.x / v.z * cam.F + cam.cx, Y = cam.cy - v.y / v.z * cam.F, R = star ? -p.rad : p.rad * cam.F / v.z, k = 1; if (R < 0.8f) { k = R * R / 0.64f; R = 0.8f; }
    int xa = imx(0, (int)(X - R)), xb = imn(cw - 1, (int)(X + R)), ya = imx(y0, (int)(Y - R)), yb = imn(y1 - 1, (int)(Y + R)); if (X + R < 0 || Y + R < 0 || xa > xb || ya > yb) return; float z = star ? 0 : 1 / v.z, z1 = star ? 0 : 1 / mx(v.z - p.rad, 0.1f), a0 = absf(p.a) * k; f3 c = star ? f3{p.r, p.g, p.b} : f3{p.r, p.g, p.b} * (1 / CMAX);
    if (!star) { f4 a = airAt(clampf(X / cw * 64, 0, 63.9f), v.z); c = c * a[3] + (p.a < 0 ? v3(0) : f3{a[0], a[1], a[2]}); } f4 col4 = {sqf(c.x), sqf(c.y), sqf(c.z), 0};
    for (int y = ya; y <= yb; y++) for (int x = xa; x <= xb; x++) { float dx = (x + 0.5f - X) / R, dy = (y + 0.5f - Y) / R, d = 1 - dx * dx - dy * dy; if (d <= 0) continue; size_t i = (size_t)y * cw + x; float dz = mx(iz[i], izs[i]); if (star ? mt[i] != 0 : dz > z1) continue; float a = a0 * d * d; if (dz > z) a *= (z1 - dz) / (z1 - z); f4 l = load4(lay + i * 4); float T = l[3]; l += col4 * F4(a * T); l[3] = p.a < 0 || star ? T : T * (1 - a); store4(lay + i * 4, l); }
  }
  // the glare round a low sun, as far as it can be seen
  float glare = 0, gx = 0, gy = 0; f3 glareC;
  void sunGlare(float dt) { f3 v = {dot(S->sun, cam.r), dot(S->sun, cam.u), dot(S->sun, cam.f)}; float want = 0; if (v.z > 0.15f && P->nightK < 0.5f) { gx = v.x / v.z * cam.F + cam.cx; gy = cam.cy - v.y / v.z * cam.F; int n = 0; for (int j = -3; j <= 3; j++) for (int i = -3; i <= 3; i++) { int X = (int)(gx + i * cam.F * 0.004f), Y = (int)(gy + j * cam.F * 0.004f); if (X < 0 || Y < 0 || X >= cw || Y >= ch) continue; size_t k = (size_t)Y * cw + X; n += mt[k] == 0 && lay[k * 4 + 3] > 0.5f; } want = n / 49.f; } glare += (want - glare) * mn(1, dt * 9 + 0.02f); glareC = L->sunC * (L->expo * glare * 0.5f); }
  OUTL void finish(int b) { int y0 = b * BH, y1 = imn(ch, y0 + BH); for (int i = 0; i < np; i++) puff(puffs[i], y0, y1); for (int y = y0; y < y1; y++) { float vy = ((y + 0.5f) / ch - 0.5f) * 1.25f; i16 vg = 32767; for (int x = 0; x < cw; x++) { if (!(x & 7)) { float vx = ((x + 4.f) / cw - 0.5f) * 1.05f; vg = (i16)(powf_(mix(0.82f, 1, 1 - smooth(0.35f, 1.05f, sqf(vx * vx + vy * vy))), 0.45f) * 32767); } size_t i = (size_t)y * cw + x; f4 l = load4(lay + i * 4), c = l + un11(col[i]) * F4(l[3]); if (glare > 0.01f) { float dx = x - gx, dy = y - gy, r = (dx * dx + dy * dy) / (cam.F * cam.F), k = 0.35f / (1 + r * 900) + 0.05f / (1 + r * 40); f4 q2 = c * c + (f4){glareC.x, glareC.y, glareC.z, 0} * F4(k / CMAX); c = sqrt4(q2); } ((u32 *)out)[i] = tone(c, vg); } } }
};
