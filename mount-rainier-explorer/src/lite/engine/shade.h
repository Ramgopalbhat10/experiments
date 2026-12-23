// The shadows trees throw on the ground, drawn from their own pictures as the sun sees them.
#pragma once
#include "frame.h"
struct TreeShadow : TreeShade {
  enum { N = 512, CH = 32 }; u8 *g[2][2]; float ox[2][2], oz[2][2]; int cur = -1, nxt = 0; static constexpr float T[2] = {0.32f, 1.7f}; f3 sun; Frame *F;
  void init(Frame *f) { F = f; for (int a = 0; a < 2; a++) for (int b = 0; b < 2; b++) g[a][b] = alloc(N * N); }
  void start(f3 e, f3 s) { nxt = cur == 0 ? 1 : 0; sun = s; for (int l = 0; l < 2; l++) { ox[nxt][l] = flr(e.x / T[l] / 32) * 32 * T[l] - N / 2 * T[l]; oz[nxt][l] = flr(e.z / T[l] / 32) * 32 * T[l] - N / 2 * T[l]; } }
  int jobs() const { return 2 * N / CH; }
  OUTL void job(int j) {
    int l = j / (N / CH), r0 = (j % (N / CH)) * CH, r1 = r0 + CH; u8 *G = g[nxt][l]; for (int i = r0 * N; i < r1 * N; i++) G[i] = 0; if (sun.y < 0.02f) return; float t = T[l], X = ox[nxt][l], Z = oz[nxt][l], hl = sqf(sun.x * sun.x + sun.z * sun.z), sx = sun.x / mx(hl, 1e-4f), sz = sun.z / mx(hl, 1e-4f), tn = mx(sun.y / mx(hl, 1e-4f), 0.12f); const World &W = *F->W;
    for (int s = 0; s < F->ns; s++) { const Set &q = F->sets[s]; if (!q.on || q.back < 0.5f) continue; const Kind &k = F->kinds[q.kind]; if (q.back < 1.5f && l) continue;
      for (int i = 0; i < q.n; i++) { const Inst &a = q.p[i]; float h = a.h * k.H, w = a.w * k.R, L = mn(h / tn * 1.35f, h < 2.5f ? h * 1.6f : 170.f), cx = a.x - sx * L * 0.5f, cz = a.z - sz * L * 0.5f, rr = L * 0.5f + w; if (cz + rr < Z + r0 * t || cz - rr > Z + r1 * t || cx + rr < X || cx - rr > X + N * t || (l && h < 2.5f)) continue;
        float lx = sx * a.co - sz * a.si, lz = sx * a.si + sz * a.co, az = atan2f_(lx, lz) / (2 * PI) * k.az + 0.5f; az -= flr(az / k.az) * k.az; int ka = (int)az % k.az, lv = clampi((int)(log2f_(k.ch * t / mx(h, 0.1f)) + 0.6f), 0, k.lv - 1), cw = k.cw >> lv, ch = k.ch >> lv;
        float ex = absf(sx) * L * 0.5f + w, ez = absf(sz) * L * 0.5f + w; int x0 = imx(0, (int)((cx - ex - X) / t)), x1 = imn(N - 1, (int)((cx + ex - X) / t)), y0 = imx(r0, (int)((cz - ez - Z) / t)), y1 = imn(r1 - 1, (int)((cz + ez - Z) / t));
        for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) { float px = X + (x + 0.5f) * t - a.x, pz = Z + (y + 0.5f) * t - a.z, al = -(px * sx + pz * sz), ac = px * sz - pz * sx; if (al < -w * 0.4f || ac > w || ac < -w) continue; float yg = l ? W.heightMip(a.x + px, a.z + pz, 0) - W.heightMip(a.x, a.z, 0) : al * tn > 0 ? W.heightMip(a.x + px, a.z + pz, 0) - W.heightMip(a.x, a.z, 0) : 0, v = (yg + al * tn) / h; if (v < 0 || v > 1) continue; int u = clampi((int)((ac / w * 0.5f + 0.5f) * cw), 0, cw - 1), vv = clampi((int)((1 - v) * ch), 0, ch - 1); u32 p = k.cover(lv, ka, u, vv); if (h < 2.5f) p = p * 5 >> 3; if (p) { u8 &o = G[y * N + x]; o = 255 - (255 - o) * (255 - p) / 255; } } } }
  }
  float at(float x, float y, float z, float texel) const override {
    if (cur < 0) return 1; for (int l = texel > 0.9f ? 1 : 0; l < 2; l++) { float gx = (x - ox[cur][l]) / T[l] - 0.5f, gz = (z - oz[cur][l]) / T[l] - 0.5f; if (gx < 1 || gz < 1 || gx > N - 3 || gz > N - 3) continue; int i = (int)gx, j = (int)gz; float a = gx - i, b = gz - j; const u8 *p = g[cur][l] + j * N + i;
      if (l) return 1 - mix(mix(p[0], p[1], a), mix(p[N], p[N + 1], a), b) * (0.95f / 255); // a little spread, as the sun is not a point
      float s = p[0] * (1 - a) + p[1] + p[2] * a + (p[N] * (1 - a) + p[N + 1] + p[N + 2] * a); s = s * (1 - b) + (p[N] * (1 - a) + p[N + 1] + p[N + 2] * a + p[2 * N] * (1 - a) + p[2 * N + 1] + p[2 * N + 2] * a) * b; return 1 - s * (0.95f / 255 / 4); }
    return 1;
  }
};
constexpr float TreeShadow::T[2];

// What things made of triangles throw: two square maps as the sun sees them, one round the hiker drawn every frame, one for the neighbourhood
struct ThingShadow : TreeShade {
  enum { N = 320 }; static constexpr float T[2] = {0.055f, 0.42f}; float *d[2], *vbs[2]; f3 r, u, s; float ox[2], oy[2]; bool on[2] = {}; Frame *F; f3 at1 = {1e9f, 0, 0}, s1; float last = -1e9f; u32 was = 0;
  void init(Frame *f) { F = f; for (int l = 0; l < 2; l++) { d[l] = (float *)alloc(N * N * 4); vbs[l] = (float *)alloc(32000 * 12); }   // (the two are drawn at the same time)
  }
  void begin() { f3 sun = F->L->sun; s = sun; if (sun.y < 0.03f || luma(F->L->sunC) < 1e-4f) { on[0] = on[1] = false; return; } r = norm(cross(f3{0, 1, 0}, s)); u = cross(s, r); }
  OUTL void draw(int l) {
    if (s.y < 0.03f || luma(F->L->sunC) < 1e-4f) return; const Cam &K = F->cam; if (l) { f3 e = K.e - at1; float t = F->time - last; u32 now = 0; for (int q = 0; q < F->no; q++) { const Obj &o = F->objs[q]; if (!(F->mats[o.mat].flags & (2 | 4 | 8 | 16 | 32 | 128)) && F->geos[o.geo].br > 0.45f) now = (now ^ (u32)o.geo) * 0x01000193u + (u32)(int)(o.m[9] + o.m[11]); } if (on[1] && dot(e, e) < 100 && dot(s, s1) > 0.99999f && t < (now == was ? 4 : 0.2f) && t >= 0) return; was = now; at1 = K.e;   // (what has come or gone since shows at once)
    last = F->time; s1 = s; }
    f3 c = K.e + norm(f3{K.f.x, 0, K.f.z}) * (l ? 35.f : 5.f); if (!l) c.y -= 1.5f; float t = T[l], it = 1 / t; ox[l] = (flr(dot(c, r) * it) - N / 2) * t; oy[l] = (flr(dot(c, u) * it) - N / 2) * t; float *D = d[l], *vb = vbs[l]; for (int i = 0; i < N * N; i++) D[i] = -1e9f;
    for (int q = 0; q < F->no; q++) { const Obj &o = F->objs[q]; const Geo &g = F->geos[o.geo]; const Mat &M = F->mats[o.mat]; if (M.flags & (2 | 4 | 8 | 16 | 32 | 128) || g.nv > 32000) continue; const float *m = o.m; auto X = [&](float x, float y, float z) { return f3{m[0] * x + m[3] * y + m[6] * z + m[9], m[1] * x + m[4] * y + m[7] * z + m[10], m[2] * x + m[5] * y + m[8] * z + m[11]}; };
      f3 bc = X(g.bx, g.by, g.bz); float sc = sqf(mx(m[0] * m[0] + m[1] * m[1] + m[2] * m[2], mx(m[3] * m[3] + m[4] * m[4] + m[5] * m[5], m[6] * m[6] + m[7] * m[7] + m[8] * m[8]))), R = g.br * sc; if (l && R < 0.45f) continue; float x = (dot(bc, r) - ox[l]) * it, y = (dot(bc, u) - oy[l]) * it, e = R * it; if (x < -e || y < -e || x > N + e || y > N + e) continue;
      for (int i = 0; i < g.nv; i++) { f3 p = X(g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]); vb[i * 3] = (dot(p, r) - ox[l]) * it; vb[i * 3 + 1] = (dot(p, u) - oy[l]) * it; vb[i * 3 + 2] = dot(p, s); }
      for (int i = 0; i < g.ni; i += 3) { const float *a = vb + g.idx[i] * 3, *b = vb + g.idx[i + 1] * 3, *c_ = vb + g.idx[i + 2] * 3; float x0 = mn(a[0], mn(b[0], c_[0])), x1 = mx(a[0], mx(b[0], c_[0])), y0 = mn(a[1], mn(b[1], c_[1])), y1 = mx(a[1], mx(b[1], c_[1])); if (x1 < 0 || y1 < 0 || x0 > N - 1 || y0 > N - 1) continue; float ar = (b[0] - a[0]) * (c_[1] - a[1]) - (c_[0] - a[0]) * (b[1] - a[1]); if (absf(ar) < 0.02f) continue; float iv = 1 / ar;
        int X0 = imx(0, (int)flr(x0)), X1 = imn(N - 1, (int)flr(x1) + 1), Y0 = imx(0, (int)flr(y0)), Y1 = imn(N - 1, (int)flr(y1) + 1); if (X1 - X0 < 2 && Y1 - Y0 < 2) { int X_ = clampi((int)(a[0] + 0.5f), 0, N - 1), Y_ = clampi((int)(a[1] + 0.5f), 0, N - 1); float &o_ = D[Y_ * N + X_]; o_ = mx(o_, a[2]); }
        for (int y_ = Y0; y_ <= Y1; y_++) for (int x_ = X0; x_ <= X1; x_++) { float px = x_ - a[0], py = y_ - a[1], v = (px * (c_[1] - a[1]) - (c_[0] - a[0]) * py) * iv, w = ((b[0] - a[0]) * py - px * (b[1] - a[1])) * iv; if (v < -0.001f || w < -0.001f || v + w > 1.001f) continue; float z = a[2] + (b[2] - a[2]) * v + (c_[2] - a[2]) * w; float &o_ = D[y_ * N + x_]; o_ = mx(o_, z); } } }
    on[l] = true;
  }
  float at(float x, float y, float z, float dist) const override {
    f3 p = {x, y, z}; float a = dot(p, r), b = dot(p, u), h = dot(p, s), o = 1; for (int l = 0; l < 2; l++) { if (!on[l]) continue; float gx = (a - ox[l]) / T[l], gy = (b - oy[l]) / T[l]; if (gx < 1 || gy < 1 || gx > N - 3 || gy > N - 3) continue; int i = (int)gx, j = (int)gy; float fx = gx - i, fy = gy - j, H = h + (l ? 0.7f : 0.07f); const float *q = d[l] + j * N + i;
      auto lit = [&](int k) { return q[k] > H ? 1.f : 0.f; }; if (!l) { float s_ = 0; for (int k = -1; k < 2; k++) s_ += lit(k * N - 1) * (1 - fx) + lit(k * N) + lit(k * N + 1) + lit(k * N + 2) * fx; return 1 - s_ / 9; } o = 1 - mix(mix(lit(0), lit(1), fx), mix(lit(N), lit(N + 1), fx), fy); return o; }
    return 1;
  }
};
constexpr float ThingShadow::T[2];
