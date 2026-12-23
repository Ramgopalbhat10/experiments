// The physical sky (Hillaire 2020), as in world/physatmo.js: tables once, then the sky and the haze for a sun.
#pragma once
#include "base.h"
struct Sky {
  enum { TW = 256, TH = 64, MS = 32, SW = 192, SH = 108, AZ = 48, EL = 24, DS = 28 };
  f3 *trans, *ms, *view;            // transmittance, multiple scattering, sky-view table
  f3 *apL; float *apT;              // haze between the eye and a point: [az][el][distance]
  float camR = 6361.6f; f3 sun = {0, 1, 0};
  static constexpr float RG = 6360, RT = 6460, AP_MAX = 40;   // km
  float haze = 0.7f;
  f3 ray = {5.802e-3f, 13.558e-3f, 33.1e-3f}, ozo = {0.65e-3f, 1.881e-3f, 0.085e-3f}, tint = {0.8f, 0.95f, 1.0f};
  float mieS, mieE;
  static float hit(f3 o, f3 d, float R) { float b = dot(o, d), c = dot(o, o) - R * R, q = b * b - c; if (q < 0) return -1; float s = sqf(q), a = -b - s, e = -b + s; return e < 0 ? -1 : a >= 0 ? a : e; }
  static f3 bil(const f3 *t, int w, int h, float u, float v) {
    u = clampf(u, 0, w - 1.001f); v = clampf(v, 0, h - 1.001f); int i = (int)u, j = (int)v; float a = u - i, b = v - j; const f3 *p = t + j * w + i;
    return mix(mix(p[0], p[1], a), mix(p[w], p[w + 1], a), b);
  }
  f3 T(float r, float mu) const {
    const float H = sqf(RT * RT - RG * RG); float rho = sqf(mx(r * r - RG * RG, 0)), d = mx(-r * mu + sqf(mx(r * r * (mu * mu - 1) + RT * RT, 0)), 0), d0 = RT - r, d1 = rho + H;
    return bil(trans, TW, TH, sat((d - d0) / (d1 - d0)) * (TW - 1), sat(rho / H) * (TH - 1));
  }
  void medium(float h, f3 &sR, float &sM, f3 &ext) const {
    sR = ray * expf_(-h / 8); float dM = expf_(-h / 1.2f); sM = mieS * dM; ext = sR + v3(mieE * dM) + ozo * mx(0, 1 - absf(h - 25) / 15);
  }
  void init() {
    mieS = 3.996e-3f * haze; mieE = 4.44e-3f * haze;
    trans = (f3 *)alloc(TW * TH * sizeof(f3)); ms = (f3 *)alloc(MS * MS * sizeof(f3)); view = (f3 *)alloc(SW * SH * sizeof(f3));
    apL = (f3 *)alloc(AZ * EL * DS * sizeof(f3)); apT = (float *)alloc(AZ * EL * DS * 4);
    const float H = sqf(RT * RT - RG * RG);
    for (int j = 0; j < TH; j++) { float rho = H * j / (TH - 1), r = sqf(rho * rho + RG * RG);
      for (int i = 0; i < TW; i++) {
        float d0 = RT - r, d1 = rho + H, d = d0 + (float)i / (TW - 1) * (d1 - d0), mu = d < 1e-6f ? 1 : clampf((H * H - rho * rho - d * d) / (2 * r * d), -1, 1);
        f3 o = {0, 0, 0}; const int N = 40; float dt = d / N;
        for (int k = 0; k < N; k++) { float t = (k + 0.5f) * dt; f3 sR, e; float sM; medium(sqf(t * t + 2 * r * mu * t + r * r) - RG, sR, sM, e); o += e; }
        trans[j * TW + i] = {expf_(-o.x * dt), expf_(-o.y * dt), expf_(-o.z * dt)};
      } }
    for (int j = 0; j < MS; j++) for (int i = 0; i < MS; i++) {
      float mu = 2.f * i / (MS - 1) - 1, r = RG + mx(0.01f, (float)j / (MS - 1) * (RT - RG)); f3 sd = {sqf(mx(0, 1 - mu * mu)), mu, 0}, L = {0, 0, 0}, F = {0, 0, 0}; const int Q = 8;
      for (int a = 0; a < Q; a++) for (int b = 0; b < Q; b++) {
        float th = 2 * PI * (a + 0.5f) / Q, cp = 1 - 2 * (b + 0.5f) / Q, sp = sqf(1 - cp * cp); f3 d = {cosf_(th) * sp, cp, sinf_(th) * sp}, o = {0, r, 0};
        float tb = hit(o, d, RG), tt = hit(o, d, RT), tm = tb > 0 ? tb : tt; const int N = 20; float dt = tm / N; f3 thr = {1, 1, 1};
        for (int s = 0; s < N; s++) { f3 P = o + d * ((s + 0.3f) * dt); float pr = sqf(dot(P, P)), h = mx(pr - RG, 0), sM; f3 sR, e; medium(h, sR, sM, e);
          f3 st = {expf_(-e.x * dt), expf_(-e.y * dt), expf_(-e.z * dt)}, sc = sR + v3(sM); float ms_ = dot(sd, P) / pr; f3 q = {0, 0, 0};
          if (hit(P, sd, RG) < 0) q = T(pr, ms_) * sc * (1 / (4 * PI));
          f3 iv = {(1 - st.x) / mx(e.x, 1e-7f), (1 - st.y) / mx(e.y, 1e-7f), (1 - st.z) / mx(e.z, 1e-7f)}; L += thr * q * iv; F += thr * sc * iv; thr *= st; }
        if (tb > 0) { f3 P = o + d * tb, n = norm(P); float nl = mx(dot(n, sd), 0); L += thr * T(RG + 0.001f, dot(n, sd)) * (nl * 0.15f / PI); }
      }
      float k = 1.f / (Q * Q); L = L * k; F = F * k; ms[j * MS + i] = {L.x / (1 - F.x), L.y / (1 - F.y), L.z / (1 - F.z)};
    }
  }
  // march outward; report light and transmittance at each distance in `ds` (km, rising)
  void march(f3 d, f3 sd, const float *ds, int n, f3 *outL, float *outT) const {
    f3 o = {0, camR, 0}, L = {0, 0, 0}, thr = {1, 1, 1}; float c = dot(sd, d), phR = 3 / (16 * PI) * (1 + c * c), g = 0.8f, q = 1 + g * g - 2 * g * c, phM = (1 - g * g) / (4 * PI * q * sqf(q)), t0 = 0;
    for (int i = 0; i < n; i++) {
      float dt = ds[i] - t0; f3 P = o + d * (t0 + dt * 0.4f); t0 = ds[i]; float r = sqf(dot(P, P)), h = mx(r - RG, 0), sM; f3 sR, e; medium(h, sR, sM, e);
      f3 sRt = sR * tint, sc = sRt + v3(sM), st = {expf_(-e.x * dt), expf_(-e.y * dt), expf_(-e.z * dt)}; float mu = dot(sd, P) / r;
      f3 S = bil(ms, MS, MS, sat(mu * 0.5f + 0.5f) * (MS - 1), sat((r - RG) / (RT - RG)) * (MS - 1)) * sc;
      if (hit(P, sd, RG) < 0) S += T(r, mu) * (sRt * phR + v3(sM * phM));
      L += thr * S * f3{(1 - st.x) / mx(e.x, 1e-7f), (1 - st.y) / mx(e.y, 1e-7f), (1 - st.z) / mx(e.z, 1e-7f)}; thr *= st;
      if (outL) { outL[i] = L; outT[i] = (thr.x + thr.y + thr.z) / 3; }
    }
    if (!outL) { ((f3 *)outT)[0] = L; }
  }
  OUTL void viewRows(int j0, int j1) {           // the sky-view table, sun at azimuth 0
    f3 sd = {sqf(mx(1 - sun.y * sun.y, 0)), sun.y, 0}; float vh = sqf(camR * camR - RG * RG), beta = acosf_(vh / camR), zh = PI - beta;
    for (int j = j0; j < j1; j++) { float v = (float)j / (SH - 1), vz; if (v < 0.5f) { float c = 1 - 2 * v; vz = zh * (1 - c * c); } else { float c = 2 * v - 1; vz = zh + beta * c * c; }
      float cv = cosf_(vz), sv = sinf_(vz);
      for (int i = 0; i < SW; i++) { float u = (float)i / (SW - 1), lc = -(2 * u * u - 1); f3 d = {sv * lc, cv, sv * sqf(mx(1 - lc * lc, 0))}, o = {0, camR, 0};
        float tb = hit(o, d, RG), tt = hit(o, d, RT), tm = tb > 0 ? tb : tt, ds[26]; int n = 24; for (int k = 0; k < n; k++) { float w = (k + 1.f) / n; ds[k] = tm * w * w; }
        f3 L; march(d, sd, ds, n, 0, (float *)&L); view[j * SW + i] = L; } }
  }
  f3 sky(f3 d) const {                      // per unit sun
    float vh = sqf(mx(camR * camR - RG * RG, 0)), beta = acosf_(vh / camR), zh = PI - beta, vz = acosf_(d.y), v;
    if (vz < zh) v = (1 - sqf(mx(1 - vz / zh, 0))) * 0.5f; else v = sqf(sat((vz - zh) / beta)) * 0.5f + 0.5f;
    float lh = sqf((d.x * d.x + d.z * d.z) * (sun.x * sun.x + sun.z * sun.z)), c = lh > 1e-6f ? (d.x * sun.x + d.z * sun.z) / lh : 1, u = sqf(sat(0.5f - c * 0.5f));
    return bil(view, SW, SH, u * (SW - 1), v * (SH - 1));
  }
  // haze table: azimuth measured from the sun (0..pi), elevation -60..+45 degrees, distance by square root
  static float apD(int k) { float w = (k + 1.f) / DS; return w * w * AP_MAX; }
  OUTL void airRows(int a0, int a1) {
    float ds[DS]; for (int k = 0; k < DS; k++) ds[k] = apD(k); f3 sd = {sqf(mx(1 - sun.y * sun.y, 0)), sun.y, 0};
    for (int a = a0; a < a1; a++) for (int e = 0; e < EL; e++) { float az = PI * a / (AZ - 1), el = (-60 + 105.f * e / (EL - 1)) * PI / 180, c = cosf_(el); march({cosf_(az) * c, sinf_(el), sinf_(az) * c}, sd, ds, DS, apL + (a * EL + e) * DS, apT + (a * EL + e) * DS); }
  }
  f3 air(float az, float el, float km, float &Tr) const { // az 0..AZ-1, el 0..EL-1 (table units)
    az = clampf(az, 0, AZ - 1.001f); el = clampf(el, 0, EL - 1.001f); float w = sqf(km / AP_MAX) * DS - 1, near = 1; if (w < 0) { near = w + 1; w = 0; } w = mn(w, DS - 1.001f);
    int a = (int)az, e = (int)el, k = (int)w; float fa = az - a, fe = el - e, fk = w - k; f3 L = {0, 0, 0}; float t = 0;
    for (int i = 0; i < 4; i++) { int o = ((a + (i & 1)) * EL + e + (i >> 1)) * DS + k; float q = ((i & 1) ? fa : 1 - fa) * ((i >> 1) ? fe : 1 - fe); L += mix(apL[o], apL[o + 1], fk) * q; t += mix(apT[o], apT[o + 1], fk) * q; }
    near *= near; Tr = 1 - (1 - t) * near; return L * near;
  }
};
