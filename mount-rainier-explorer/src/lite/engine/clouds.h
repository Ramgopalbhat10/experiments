// Volumetric cumulus (world/volclouds.js), marched for the far view only, a slice at a time.
#pragma once
#include "sky.h"
struct Clouds {
  enum { N = 64, D = 32, WM = 256 }; u8 *shape, *detail, *weather; float base = 3050, top = 4900, cover = 0.5f, oro = 0.22f, time = 900, wx = 7, wz = 3, sx = 0, sz = 0; bool on = false;
  f3 ld = {0, 1, 0}, rad = {1, 1, 1}, a0 = {0, 0, 0}, a1 = {0, 0, 0};
  static float tri(const u8 *v, int n, f3 p) { float x = p.x * n - 0.5f, y = p.y * n - 0.5f, z = p.z * n - 0.5f, fx = flr(x), fy = flr(y), fz = flr(z); int m = n - 1, i = (int)fx & m, j = (int)fy & m, k = (int)fz & m, i1 = (i + 1) & m, j1 = ((j + 1) & m) * n, k1 = ((k + 1) & m) * n * n; x -= fx; y -= fy; z -= fz; j *= n; k *= n * n;
    return mix(mix(mix(v[k + j + i], v[k + j + i1], x), mix(v[k + j1 + i], v[k + j1 + i1], x), y), mix(mix(v[k1 + j + i], v[k1 + j + i1], x), mix(v[k1 + j1 + i], v[k1 + j1 + i1], x), y), z) * (1.f / 255); }
  static float rm(float v, float a) { return sat((v - a) / (1 - a)); }
  void wea(float x, float z, float &c, float &t) const {
    float u = (x - wx * time * 0.6f) / 41000, v = (z - wz * time * 0.6f) / 41000; u = (u - flr(u)) * WM - 0.5f; v = (v - flr(v)) * WM - 0.5f; float iu = flr(u), iv = flr(v), a = u - iu, b = v - iv; int i = (int)iu & 255, i1 = (i + 1) & 255, j = ((int)iv & 255) * WM, j1 = (((int)iv + 1) & 255) * WM; const u8 *w = weather;
    c = mix(mix(w[(j + i) * 2], w[(j + i1) * 2], a), mix(w[(j1 + i) * 2], w[(j1 + i1) * 2], a), b) * (1.f / 255); t = mix(mix(w[(j + i) * 2 + 1], w[(j + i1) * 2 + 1], a), mix(w[(j1 + i) * 2 + 1], w[(j1 + i1) * 2 + 1], a), b) * (1.f / 255);
    float l = sqf(wx * wx + wz * wz), dx = (x - sx - wx / l * 6000) / 4500, dz = (z - sz - wz / l * 6000) / 4500, o = expf_(-(dx * dx + dz * dz)) * oro; c = sat(c * cover * 1.5f + o - 0.2f); t = sat(t + o * 1.5f);
  }
  float den(f3 p, float h, bool fine) const {
    float hf = (h - base) / (top - base); if (hf <= 0 || hf >= 1) return 0; float c, t; wea(p.x, p.z, c, t); if (c <= 0.01f) return 0; float tp = mix(0.3f, 1, t), pr = smooth(0, 0.07f, hf) * (1 - smooth(tp * 0.55f, tp, hf)); if (pr <= 0) return 0;
    f3 q = p + f3{wx, 0, wz} * (time + hf * 40); float b = tri(shape, N, q / 4300) * pr; b = rm(b, 1 - c) * c; if (b <= 0 || !fine) return b; float d = tri(detail, D, q / 720 + f3{time * 0.004f, 0, 0}), m = mix(d, 1 - d, sat(hf * 5)); return rm(b, m * 0.62f);
  }
  static bool shell(float y0, float ry, float H, float &a, float &b) { float c = y0 - H, disc = ry * ry - 2 * c / 6360000.f; if (disc < 0) { a = b = -1; return false; } float q = -0.5f * (ry + (ry >= 0 ? 1 : -1) * sqf(disc)), t1 = q * 12720000.f, t2 = absf(q) > 1e-12f ? c / q : 1e12f; a = mn(t1, t2); b = mx(t1, t2); return true; }
  static float hg(float g, float c) { float g2 = g * g, d = 1 + g2 - 2 * g * c; return (1 - g2) / (12.566371f * d * sqf(d)); }
  // light, transmittance, distance
  void march(f3 o, f3 d, float jit, f3 &L, float &T, float &dist) const {
    L = {0, 0, 0}; T = 1; dist = 1e9f; float bx, by, tx, ty, t0, t1; shell(o.y, d.y, base, bx, by); shell(o.y, d.y, top, tx, ty);
    if (o.y < base) { t0 = by > 0 ? (bx > 0 ? bx : by) : -1; t1 = ty; if (t0 < 0) return; } else if (o.y < top) { t0 = 0; t1 = ty; if (bx > 0) t1 = mn(t1, bx); } else { t0 = tx; t1 = bx > 0 ? bx : ty; if (t0 < 0) return; }
    t1 = mn(t1, 70000); if (t1 <= t0) return; float dc = clampf((t1 - t0) / 36, 60, 1400), c = dot(d, ld), p0 = mix(hg(0.8f, c), hg(-0.25f, c), 0.35f), p1 = mix(hg(0.4f, c), hg(-0.12f, c), 0.35f), p2 = mix(hg(0.2f, c), hg(-0.06f, c), 0.35f), t = t0 + dc * jit, tw = 0, ws = 0; const float SG = 0.06f; bool fine = false; int emp = 0;
    for (int i = 0; i < 150 && t < t1 && T > 0.02f; i++) { f3 p = o + d * t; float cx = p.x - o.x, cz = p.z - o.z, bend = (cx * cx + cz * cz) / 12720000.f, h = p.y + bend; if (!fine) { if (den(p, h, false) > 0) { fine = true; emp = 0; t = mx(t0, t - dc * (1 - 0.5f * jit)); continue; } t += dc * (1 + t / 50000); continue; }
      float dt = clampf(45 + t * 0.007f, 45, 420), q = den(p, h, true); if (q > 0.002f) { emp = 0; float od = 0, ls = 90; f3 lp = p; for (int k = 0; k < 3; k++) { lp += ld * ls; od += den(lp, lp.y + bend, k < 1) * ls; ls *= 2.2f; } od *= SG;
        f3 sun = rad * (p0 * expf_(-od) + 0.6f * p1 * expf_(-od * 0.25f) + 0.36f * p2 * expf_(-od * 0.07f)); float hf = sat((h - base) / (top - base)); f3 amb = mix(a1, a0, smooth(0, 0.8f, hf)) * ((0.45f + 0.55f * expf_(-q * 3)) * mix(0.6f, 1, sqf(hf))); float sg = q * SG, st = expf_(-sg * dt), pw = 1 - expf_(-sg * 180); f3 S = sun * mix(1, pw * 1.6f, 0.25f * (1 - c)) + amb; L += S * (T * (1 - st)); tw += t * T * (1 - st); ws += T * (1 - st); T *= st; }
      else if (++emp > 6) fine = false; t += dt; }
    if (ws > 1e-4f) dist = tw / ws;
  }
  float shadow(float x, float z) const { // on the ground, from straight along the light
    if (!on) return 1; f3 L = norm({ld.x, mx(ld.y, 0.08f), ld.z}); float len = (top - base) / L.y, od = 0; for (int i = 0; i < 5; i++) { f3 p = f3{x, base, z} + L * (len * (i + 0.5f) / 5); od += den(p, p.y, false); } return mix(0.18f, 1, expf_(-od * len / 5 * 0.03f));
  }
};
