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
      for (int i = 0; i < q.n; i++) { const Inst &a = q.p[i]; float h = a.h * k.H, w = a.w * k.R, L = mn(h / tn * 1.35f, 170), cx = a.x - sx * L * 0.5f, cz = a.z - sz * L * 0.5f, rr = L * 0.5f + w; if (cz + rr < Z + r0 * t || cz - rr > Z + r1 * t || cx + rr < X || cx - rr > X + N * t || (l && h < 2.5f)) continue;
        float lx = sx * a.co - sz * a.si, lz = sx * a.si + sz * a.co, az = atan2f_(lx, lz) / (2 * PI) * k.az + 0.5f; az -= flr(az / k.az) * k.az; int ka = (int)az % k.az, lv = clampi((int)(log2f_(k.ch * t / mx(h, 0.1f)) + 0.6f), 0, k.lv - 1), cw = k.cw >> lv, ch = k.ch >> lv; const u32 *c = k.c[lv] + ka * cw;
        float ex = absf(sx) * L * 0.5f + w, ez = absf(sz) * L * 0.5f + w; int x0 = imx(0, (int)((cx - ex - X) / t)), x1 = imn(N - 1, (int)((cx + ex - X) / t)), y0 = imx(r0, (int)((cz - ez - Z) / t)), y1 = imn(r1 - 1, (int)((cz + ez - Z) / t));
        for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) { float px = X + (x + 0.5f) * t - a.x, pz = Z + (y + 0.5f) * t - a.z, al = -(px * sx + pz * sz), ac = px * sz - pz * sx; if (al < -w * 0.4f || ac > w || ac < -w) continue; float yg = l ? W.heightMip(a.x + px, a.z + pz, 0) - W.heightMip(a.x, a.z, 0) : al * tn > 0 ? W.heightMip(a.x + px, a.z + pz, 0) - W.heightMip(a.x, a.z, 0) : 0, v = (yg + al * tn) / h; if (v < 0 || v > 1) continue; int u = clampi((int)((ac / w * 0.5f + 0.5f) * cw), 0, cw - 1), vv = clampi((int)((1 - v) * ch), 0, ch - 1); u32 p = c[vv * cw * k.az + u] >> 24; if (p) { u8 &o = G[y * N + x]; o = 255 - (255 - o) * (255 - p) / 255; } } } }
  }
  float at(float x, float y, float z, float texel) const override {
    if (cur < 0) return 1; for (int l = texel > 0.9f ? 1 : 0; l < 2; l++) { float gx = (x - ox[cur][l]) / T[l] - 0.5f, gz = (z - oz[cur][l]) / T[l] - 0.5f; if (gx < 1 || gz < 1 || gx > N - 3 || gz > N - 3) continue; int i = (int)gx, j = (int)gz; float a = gx - i, b = gz - j; const u8 *p = g[cur][l] + j * N + i;
      if (l) return 1 - mix(mix(p[0], p[1], a), mix(p[N], p[N + 1], a), b) * (0.95f / 255); // a little spread, as the sun is not a point
      float s = p[0] * (1 - a) + p[1] + p[2] * a + (p[N] * (1 - a) + p[N + 1] + p[N + 2] * a); s = s * (1 - b) + (p[N] * (1 - a) + p[N + 1] + p[N + 2] * a + p[2 * N] * (1 - a) + p[2 * N + 1] + p[2 * N + 2] * a) * b; return 1 - s * (0.95f / 255 / 4); }
    return 1;
  }
};
constexpr float TreeShadow::T[2];
