// Everything far off (hills, forests, the mountain, sky, clouds) as one picture all the way round the eye.
// It hardly changes from step to step, so it is redrawn in slices behind the live one and swapped in.
#pragma once
#include "clip.h"
#include "sky.h"
#include "clouds.h"
struct Pano {
  int W = 2048, H = 0; float k, el0; u32 *img[2], *high[2]; int J1; u16 *low[2]; int cur = -1; f3 eye[2]; float R0 = 900;     // rows run upward from el0; above 45 degrees, where they grow short, they hold every other column; below `low` a column holds nothing
  MFN void put(int b, int col, int y, u32 c) { if (y < J1) img[b][(size_t)y * W + col] = c; else if (!(col & 1)) high[b][(size_t)(y - J1) * (W >> 1) + (col >> 1)] = c; }
  const World *wd; Clip *clip; Sky *sky; Light *L; f3 night0, night1; float nightK = 0, sunE = 3.2f, expoAt[2] = {1, 1}, show[2] = {1, 1}; f3 sunDisk;
  Clouds *cl = 0; enum { CS = 4 }; float *cb; int CW, CR; float cel0;       // clouds: light, transmittance and distance at a quarter of the resolution
  float mist = 0;
  f3 mistC(float ta, float toSun) const { f3 fc = sky->air(ta, 63.f / 105 * (Sky::EL - 1), 60, *(float *)&scrap) * sunE; float g = (fc.x + fc.y + fc.z) / 3; return mix(fc * 1.08f, v3(g * 1.12f), 0.35f) + L->sunC * (0.12f * toSun * (1 - nightK)); }
  mutable float scrap;
  float bank(float x, float z) const { float t = cl ? cl->time : 0; x = x * 0.0011f + t * 0.004f; z = z * 0.0011f + t * 0.0025f; return smooth(0.35f, 0.78f, vnoise(x, z) * 0.65f + vnoise(x * 3.1f + 7, z * 3.1f + 7) * 0.35f); }
  void init(const World *w, Clip *c, Sky *s, Light *l, int width) { wd = w; clip = c; sky = s; L = l; W = width; k = W / (2 * PI); el0 = -50 * PI / 180; H = (int)((90 * PI / 180 - el0) * k); J1 = (int)((45 * PI / 180 - el0) * k); for (int i = 0; i < 2; i++) { img[i] = (u32 *)alloc((size_t)W * J1 * 4); high[i] = (u32 *)alloc((size_t)(W >> 1) * (H - J1) * 4); low[i] = (u16 *)alloc(W * 2); } CW = W / CS; cel0 = -6 * PI / 180; CR = (int)((90 * PI / 180 - cel0) * k / CS) + 1; cb = (float *)alloc((size_t)CW * CR * 20);   // (only wanted while a view is being drawn)
  }
  OUTL void cloudColumns(int b, int c0, int c1) {  // CW columns
    for (int c = c0; c < c1; c++) for (int r = 0; r < CR; r++) { float *o = cb + ((size_t)r * CW + c) * 5; f3 l = {0, 0, 0}; float T = 1, ds = 1e9f; if (cl && cl->on) { float az = (c + 0.5f) * CS / k, el = (r + 0.5f) * CS / k + cel0, ce = cosf_(el); f3 d = {cosf_(az) * ce, sinf_(el), sinf_(az) * ce}; cl->march(eye[b], d, fract(52.9829189f * fract(c * 0.06711056f + r * 0.00583715f)), l, T, ds); if (T < 0.999f) { float sa = atan2f_(sky->sun.z, sky->sun.x), da = absf(az - sa), Tr; if (da > PI) da = absf(2 * PI - da); f3 a = sky->air(da / PI * (Sky::AZ - 1), (el * 180 / PI + 60) / 105 * (Sky::EL - 1), mn(ds * 0.001f, 40), Tr) * sunE; l = l * Tr + a * (1 - T); } } o[0] = l.x; o[1] = l.y; o[2] = l.z; o[3] = T; o[4] = ds; }
  }
  MFN f3 clouded(int b, float col, float el, f3 c, float dist) const {
    if (!cl || !cl->on) return c; float x = col / CS - 0.5f, y = (el - cel0) * k / CS - 0.5f; if (y < 0) return c; int i = (int)flr(x), j = (int)y; float fx = x - i, fy = y - j; int i0 = (i + CW) % CW, i1 = (i + 1) % CW, j1 = imn(j + 1, CR - 1); j = imn(j, CR - 1); f3 L = {0, 0, 0}; float T = 0;
    for (int q = 0; q < 4; q++) { const float *p = cb + ((size_t)(q & 2 ? j1 : j) * CW + (q & 1 ? i1 : i0)) * 5; float w = (q & 1 ? fx : 1 - fx) * (q & 2 ? fy : 1 - fy); if (p[4] > dist) { T += w; continue; } L += f3{p[0], p[1], p[2]} * w; T += p[3] * w; } return c * T + L;
  }
  f3 cshift = {0, 0, 0.6f};
  f3 cirrus(f3 col, f3 d) const { // sky.js: ice fibres combed out along the high wind
    if (d.y <= 0.012f || cshift.z <= 0) return col; float i = 9 / (d.y + 0.05f), t = cl ? cl->time : 0, x = d.x * i + t * 0.012f, y = d.z * i + t * 0.004f, c = cosf_(cshift.z), s = sinf_(cshift.z), X = c * x - s * y + cshift.x, Y = s * x + c * y + cshift.y, w[4], v[4], o[4]; // (a GLSL mat2 lists its columns)
    wd->mos(X / 95, Y / 95, w); wd->mos(X / 260 + 0.4f, Y / 260 + 0.4f, v); X += (v[2] - 0.5f) * 11 + (w[0] - 0.5f) * 2; Y += (v[3] - 0.5f) * 11 + (w[1] - 0.5f) * 2; float wx = w[0] - 0.5f, wy = w[1] - 0.5f;
    wd->mos(X / 230 + 0.13f, Y / 230 + 0.58f, o); float st = smooth(0.44f, 0.88f, o[1]); if (st <= 0) return col;
    wd->mos(X / 90 + wx * 0.12f, Y / 24 + wy * 0.12f, o); float f = o[2] * 0.5f; wd->mos(X / 34 + wx * 0.2f + 0.3f, Y / 8.5f + wy * 0.2f + 0.3f, o); f += o[3] * 0.32f; wd->mos(X / 13 + wx * 0.3f + 0.7f, Y / 3.1f + wy * 0.3f + 0.7f, o); f += o[0] * 0.18f;
    float a = smooth(0.42f, 0.95f, f) * st * smooth(0.015f, 0.16f, d.y); a *= a * 0.4f + 0.6f; float q = mx(dot(d, sky->sun), 0); q *= q; q *= q; q = q * q * q; f3 ice = (L->sunC * (0.42f + 1.6f * q) + L->up * 0.9f) * (1 / PI); return mix(col, f3{mx(col.x, ice.x), mx(col.y, ice.y), mx(col.z, ice.z)}, a * 0.36f * (1 - 0.75f * nightK));
  }
  f3 galP = {0, 1, 0}, galC = {1, 0, 0}; float galK = 0;
  OUTL f3 galaxy(f3 d) const { // sky.js: the Milky Way
    float lat = dot(d, galP), l2 = lat * lat; if (l2 > 0.4f) return {0, 0, 0}; f3 e = norm({galP.y * galC.z - galP.z * galC.y, galP.z * galC.x - galP.x * galC.z, galP.x * galC.y - galP.y * galC.x}); float c = dot(d, galC), lon = atan2f_(dot(d, e), c), b = 0.5f + 0.5f * c; float b2 = b * b; b = b2 * b2 * b;
    float glow = expf_(-l2 * (110 - 76 * b)) * (0.45f + 0.9f * b) + 0.32f * expf_(-l2 * 11), cl_ = fbm3(lon * 2.6f + 41.7f, lat * 6.5f + 40), fine = fbm3(lon * 11 + 47, lat * 21 + 47), rf = lat - 0.05f * (fbm3(lon * 2.2f + 40, 3) - 0.5f);
    float dust = smooth(0.34f, 0.66f, fbm3(lon * 3.4f + 45, rf * 13 + 45) + 0.2f * (fine - 0.5f)) * expf_(-rf * rf * 170);
    return mix(f3{0.021f, 0.026f, 0.040f}, f3{0.046f, 0.039f, 0.033f}, sat(b * 1.2f + 0.3f * cl_)) * (glow * (0.35f + 1.2f * cl_) * (0.75f + 0.5f * fine) * (1 - 0.8f * dust) * galK * smooth(-0.05f, 0.2f, d.y));
  }
  f3 skyAt(f3 d) const { f3 c = sky->sky(d) * sunE; if (nightK > 0) c += mix(night1, night0, sqf(sat(d.y))) * nightK; if (galK > 0.01f) c += galaxy(d); c = cirrus(c, d); float s = dot(d, sky->sun); if (s > 0.99995f && nightK < 1) c += sunDisk; return c; }
  // one column of the far view. b: the picture being drawn; its eye is eye[b]
  OUTL void column(int b, int col) {
    f3 E = eye[b]; float az = (col + 0.5f) / k, dx = cosf_(az), dz = sinf_(az), ex = expoAt[b], back = ex / L->expo; int top = 0;
    float sa = atan2f_(sky->sun.z, sky->sun.x), da = absf(az - sa); while (da > 2 * PI) da -= 2 * PI; if (da > PI) da = 2 * PI - da; float ta = da / PI * (Sky::AZ - 1);
    float ts = mx(dx * sky->sun.x + dz * sky->sun.z, 0); f3 mc = mist > 0.03f ? mistC(ta, ts * ts * ts) : v3(0); float r = R0 * 0.92f, pr = r, ph = wd->heightMip(E.x + dx * r, E.z + dz * r, 0), pt = (ph - E.y) / r; top = imx(0, (int)((atanf_(pt) - el0) * k)); int first = top; f3 below = v3(0);
    for (int n = 0; r < 42000 && n < 1500; n++) {
      float step = mx(6, r * 0.0042f); r += step; float x = E.x + dx * r, z = E.z + dz * r; if (absf(x) > wd->half - 50 || absf(z) > wd->half - 50) break;
      int m = clampi((int)(log2f_(step * 0.05f) + 0.5f), 0, 5); float h = wd->heightMip(x, z, m), can = 0, shade = 1;
      if (r < 5000) { u8 cc[5]; wd->cellAt5(clampi((int)((x + wd->half) * 0.05f), 0, 2047), clampi((int)((z + wd->half) * 0.05f), 0, 2047), cc); float cv = cc[0] * (1.f / 255), f = smooth(0.2f, 0.5f, cv); if (f > 0 && h < 2100) { float q = 7, d, id; cells(x / q, z / q, d, id); float tall = mix(26, 9, smooth(900, 1800, h)) * (0.55f + 0.6f * id); can = tall * f * mx(0, 1 - d * 1.35f); shade = mix(1, 0.45f + 0.85f * sat(can / tall), f); } }
      float t = (h + can - E.y) / r; if (t > pt) { int row = imn(H, (int)((atanf_(t) - el0) * k)); if (row > top) {
          float km = r * 0.001f, Tr, e_ = (atanf_(t) * 180 / PI + 60) / 105 * (Sky::EL - 1); f3 air = sky->air(ta, e_, km, Tr) * sunE; int lv = clampi((int)(log2f_(r / k / Clip::T0) + 0.6f), 4, Clip::LV - 1);
          for (int y = top; y < row; y++) { float w = row - top > 1 ? (float)(y - top) / (row - top) : 0.5f, rr = mix(pr, r, w); f3 c; if (!clip->tap(lv, E.x + dx * rr, E.z + dz * rr, c)) c = v3(0.2f); c = c * c * (CMAX * shade * back); c = c * Tr + air * ex; if (mist > 0.03f) c = mix(c, mc * ex, sat(mist * bank(x, z) * (0.35f + 0.65f * (1 - smooth(900, 1900, h))) * smooth(120, 900, r)) * 0.7f); if (r > 2500) c = clouded(b, col + 0.5f, (y + 0.5f) / k + el0, c * (1 / ex), rr) * ex; put(b, col, y, pack11(c)); }
          top = row; } pt = t; }
      pr = r;
    }
    low[b][col] = imn(first, H - 2);
    for (int y = top; y < H; y++) { if (y >= J1 && (col & 1)) break; float el = (y + 0.5f) / k + el0, ce = cosf_(el); put(b, col, y, pack11(clouded(b, col + 0.5f, el, skyAt({dx * ce, sinf_(el), dz * ce}), 1e9f) * ex)); }
  }
  MFN f3 along(int b, int j, float x) const { const u32 *p; int w = W; if (j < J1) p = img[b] + (size_t)j * W; else { w >>= 1; x *= 0.5f; p = high[b] + (size_t)(j - J1) * w; } float ix = flr(x); int i0 = (int)ix; i0 = (i0 % w + w) % w; int i1 = i0 + 1 == w ? 0 : i0 + 1; return mix(unpack11s(p[i0]), unpack11s(p[i1]), x - ix); }
  MFN f3 tap(int b, float az, float el) const { // square-root encoded
    float x = az * k - 0.5f, y = (el - el0) * k - 0.5f; int i0 = (int)flr(x); i0 = (i0 % W + W) % W; y = clampf(y, imx(low[b][i0], low[b][i0 + 1 == W ? 0 : i0 + 1]), H - 1.01f); float iy = flr(y); int j = (int)iy;
    return mix(along(b, j, x), along(b, j + 1, x), y - iy) * show[b];
  }
};
