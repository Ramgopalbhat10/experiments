// Turns pictures into the formats graphics cards read directly (BC1, BC3, BC4, BC5, BC7), mip levels included.
// Runs in workers while the game loads: a picture travels as a small WebP and lives on the card at a quarter to an
// eighth of the memory plain pixels take.          sh src/tex/build.sh
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef unsigned long long u64;
#ifdef NATIVE
#include <math.h>
#include <string.h>
#define EXPORT extern "C"
static inline float sqf(float x) { return sqrtf(x); }
#else
#define EXPORT extern "C" __attribute__((visibility("default")))
extern u8 __heap_base; EXPORT u8 *room() { return &__heap_base; }
extern "C" void *memset(void *p, int v, unsigned long n) { u8 *q = (u8 *)p; while (n--) *q++ = (u8)v; return p; }
extern "C" void *memcpy(void *p, const void *s, unsigned long n) { u8 *q = (u8 *)p; const u8 *r = (const u8 *)s; while (n--) *q++ = *r++; return p; }
static inline float sqf(float x) { return __builtin_sqrtf(x); }
#endif
typedef float f4 __attribute__((vector_size(16)));
static inline float mn(float a, float b) { return a < b ? a : b; } static inline float mx(float a, float b) { return a > b ? a : b; }
static inline float cl(float x, float a, float b) { return x < a ? a : x > b ? b : x; } static inline int rnd(float x) { return (int)(x + 0.5f); }
static inline float dot(f4 a, f4 b) { f4 c = a * b; return c[0] + c[1] + c[2] + c[3]; }

/** Best straight line through 16 points: centre and direction. w: how much each counts. */
static void line(const f4 *p, const float *w, f4 &c, f4 &d) {
  float s = 0; c = (f4){0, 0, 0, 0}; for (int i = 0; i < 16; i++) { c += p[i] * w[i]; s += w[i]; } c /= mx(s, 1e-6f);
  f4 m[4] = {}; for (int i = 0; i < 16; i++) { f4 q = p[i] - c, r = q * w[i]; for (int k = 0; k < 4; k++) m[k] += q * r[k]; }
  int b = 0; for (int k = 1; k < 4; k++) if (m[k][k] > m[b][b]) b = k; d = m[b];
  for (int i = 0; i < 6; i++) { f4 e = m[0] * d[0] + m[1] * d[1] + m[2] * d[2] + m[3] * d[3]; float l = dot(e, e); if (l < 1e-12f) break; d = e / sqf(l); }
  float l = dot(d, d); d = l > 1e-12f ? d / sqf(l) : (f4){0.5f, 0.5f, 0.5f, 0.5f};
}
/** End points that suit the given steps along the line (least squares). */
static bool fit(const f4 *p, const float *w, const float *t, f4 &a, f4 &b) {
  float aa = 0, ab = 0, bb = 0; f4 x = {}, y = {}; for (int i = 0; i < 16; i++) { float u = 1 - t[i], v = t[i]; aa += w[i] * u * u; ab += w[i] * u * v; bb += w[i] * v * v; x += p[i] * (w[i] * u); y += p[i] * (w[i] * v); }
  float D = aa * bb - ab * ab; if (D < 1e-5f) return false; D = 1 / D; a = (x * bb - y * ab) * D; b = (y * aa - x * ab) * D; return true;
}
// ---- BC1: two 5:6:5 colours and two between
static inline u16 q565(f4 c, f4 &o) { int r = rnd(cl(c[0], 0, 255) * 31 / 255), g = rnd(cl(c[1], 0, 255) * 63 / 255), b = rnd(cl(c[2], 0, 255) * 31 / 255); o = (f4){(float)(r << 3 | r >> 2), (float)(g << 2 | g >> 4), (float)(b << 3 | b >> 2), 0}; return r << 11 | g << 5 | b; }
static void bc1(const f4 *p, const float *w, u8 *out) {
  static const f4 K = {0.55f, 0.75f, 0.36f, 0}, IK = {1 / 0.55f, 1 / 0.75f, 1 / 0.36f, 0};   // errors in green show most
  f4 q[16], c, d; for (int i = 0; i < 16; i++) q[i] = p[i] * K; line(q, w, c, d); float lo = 1e9f, hi = -1e9f; for (int i = 0; i < 16; i++) if (w[i] > 0.02f) { float t = dot(q[i] - c, d); lo = mn(lo, t); hi = mx(hi, t); } if (lo > hi) lo = hi = 0;
  float in = (hi - lo) / 16; f4 a = c + d * (hi - in), b = c + d * (lo + in), A, B; float best = 1e30f; u32 bi = 0; u16 b0 = 0, b1 = 0;
  for (int it = 0; it < 3; it++) {
    u16 e0 = q565(a * IK, A), e1 = q565(b * IK, B); if (e0 < e1) { u16 t = e0; e0 = e1; e1 = t; f4 s = A; A = B; B = s; } f4 Ak = A * K, dk = B * K - Ak; float l = dot(dk, dk), err = 0, t[16]; u32 ix = 0;
    if (e0 == e1) { for (int i = 0; i < 16; i++) { f4 r = q[i] - Ak; err += w[i] * dot(r, r); } if (err < best) { best = err; b0 = e0; b1 = e1; bi = 0; } break; }
    float il = 3 / l; static const u8 code[4] = {0, 2, 3, 1};
    for (int i = 0; i < 16; i++) { int s = (int)cl(dot(q[i] - Ak, dk) * il + 0.5f, 0, 3); t[i] = s / 3.f; f4 r = Ak + dk * t[i] - q[i]; err += w[i] * dot(r, r); ix |= (u32)code[s] << (i * 2); }
    if (err < best) { best = err; b0 = e0; b1 = e1; bi = ix; } else break;
    if (it == 2 || !fit(q, w, t, a, b)) break;
  }
  out[0] = b0; out[1] = b0 >> 8; out[2] = b1; out[3] = b1 >> 8; for (int k = 0; k < 4; k++) out[4 + k] = bi >> (k * 8);
}
// ---- BC4: one channel, two values and six between
static void bc4(const u8 *p, u8 *out) {
  int lo = 255, hi = 0; for (int i = 0; i < 16; i++) { lo = p[i] < lo ? p[i] : lo; hi = p[i] > hi ? p[i] : hi; }
  if (lo == hi) { out[0] = hi; out[1] = lo; for (int i = 2; i < 8; i++) out[i] = 0; return; }
  float a = hi, b = lo, best = 1e30f; u64 bits = 0; int A = 0, B = 0;
  for (int it = 0; it < 2; it++) {
    int x = rnd(cl(a, 0, 255)), y = rnd(cl(b, 0, 255)); if (x <= y) break; float il = 7.f / (x - y), err = 0, aa = 0, ab = 0, bb = 0, u = 0, v = 0; u64 q = 0;
    for (int i = 0; i < 16; i++) { int s = (int)cl((x - p[i]) * il + 0.5f, 0, 7); float t = s / 7.f, r = x + (y - x) * t - p[i]; err += r * r; int c = s == 0 ? 0 : s == 7 ? 1 : s + 1; q |= (u64)c << (i * 3); aa += (1 - t) * (1 - t); ab += (1 - t) * t; bb += t * t; u += p[i] * (1 - t); v += p[i] * t; }
    if (err < best) { best = err; bits = q; A = x; B = y; } else break; float D = aa * bb - ab * ab; if (D < 1e-5f) break; a = (u * bb - v * ab) / D; b = (v * aa - u * ab) / D;
  }
  out[0] = A; out[1] = B; for (int k = 0; k < 6; k++) out[2 + k] = bits >> (k * 8);
}
// ---- BC7, its mode 6: two colours with alpha at seven bits and a shared one each, sixteen steps
struct Bits { u8 *o; int n = 0; void put(u32 v, int k) { for (int i = 0; i < k; i++, n++) if (v >> i & 1) o[n >> 3] |= 1 << (n & 7); } };
static inline void q71(f4 c, int *e, int &pb, f4 &o) {
  float be = 1e30f; for (int p = 0; p < 2; p++) { int q[4]; f4 v; float er = 0; for (int k = 0; k < 4; k++) { q[k] = (int)cl((c[k] - p) * 0.5f + 0.5f, 0, 127); v[k] = q[k] << 1 | p; float d = v[k] - c[k]; er += d * d; } if (er < be) { be = er; pb = p; o = v; for (int k = 0; k < 4; k++) e[k] = q[k]; } }
}
static void bc7(const f4 *p, const float *w, u8 *out) {
  static const float W[16] = {0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64};
  f4 c, d; line(p, w, c, d); float lo = 1e9f, hi = -1e9f; for (int i = 0; i < 16; i++) { float t = dot(p[i] - c, d); lo = mn(lo, t); hi = mx(hi, t); }
  f4 a = c + d * lo, b = c + d * hi, A, B; float best = 1e30f; int e[2][4], pb[2], E[2][4] = {}, PB[2] = {}, ix[16], IX[16] = {};
  for (int it = 0; it < 3; it++) {
    q71(a, e[0], pb[0], A); q71(b, e[1], pb[1], B); f4 g = B - A; float l = dot(g, g), err = 0, t[16], il = l > 0 ? 15 / l : 0;
    for (int i = 0; i < 16; i++) { int s = (int)cl(dot(p[i] - A, g) * il + 0.5f, 0, 15); ix[i] = s; t[i] = W[s] / 64; f4 r = A + g * t[i] - p[i]; err += w[i] * dot(r, r); }
    if (err < best) { best = err; for (int k = 0; k < 4; k++) { E[0][k] = e[0][k]; E[1][k] = e[1][k]; } PB[0] = pb[0]; PB[1] = pb[1]; for (int i = 0; i < 16; i++) IX[i] = ix[i]; } else break;
    if (it == 2 || best < 1 || !fit(p, w, t, a, b)) break;
  }
  int s = IX[0] > 7; if (s) for (int i = 0; i < 16; i++) IX[i] = 15 - IX[i]; for (int i = 0; i < 16; i++) out[i] = 0;
  Bits o{out}; o.put(1 << 6, 7); for (int k = 0; k < 4; k++) { o.put(E[s][k], 7); o.put(E[!s][k], 7); } o.put(PB[s], 1); o.put(PB[!s], 1); o.put(IX[0], 3); for (int i = 1; i < 16; i++) o.put(IX[i], 4);
}
enum { BC1 = 1, BC3 = 3, BC4 = 4, BC5 = 5, BC7 = 7 };
static inline int size(int f) { return f == BC1 || f == BC4 ? 8 : 16; }
static void blocks(const u8 *px, int w, int h, int ch, int f, u8 *out) {
  int bw = (w + 3) >> 2, bh = (h + 3) >> 2, n = size(f);
  for (int y = 0; y < bh; y++) for (int x = 0; x < bw; x++, out += n) {
    u8 b[4][16]; f4 p[16]; float wt[16]; for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { int X = x * 4 + i, Y = y * 4 + j; X = X < w ? X : X % w; Y = Y < h ? Y : Y % h; const u8 *q = px + ((u32)Y * w + X) * ch; for (int k = 0; k < 4; k++) b[k][j * 4 + i] = k < ch ? q[k] : 255; }
    if (f == BC4) { bc4(b[0], out); continue; } if (f == BC5) { bc4(b[0], out); bc4(b[1], out + 8); continue; }
    for (int i = 0; i < 16; i++) { p[i] = (f4){(float)b[0][i], (float)b[1][i], (float)b[2][i], f == BC7 ? (float)b[3][i] : 0}; wt[i] = f == BC3 ? 0.004f + b[3][i] / 255.f : 1; }
    if (f == BC7) bc7(p, wt, out); else if (f == BC3) { bc4(b[3], out); bc1(p, wt, out + 8); } else bc1(p, wt, out);
  }
}
static u16 lin[256]; static u8 back[4097]; static bool ready = false;
static float pw(float x, float e) { // x^e for 0..1, plainly: only for the two tables
  if (x <= 0) return 0; float y = 0, m = x; int k = 0; while (m < 0.70710678f) { m *= 2; k--; } float t = (m - 1) / (m + 1), t2 = t * t; y = k * 0.69314718f + 2 * t * (1 + t2 * (1 / 3.f + t2 * (0.2f + t2 * (1 / 7.f + t2 / 9)))); y *= e; int n = (int)(y / 0.69314718f - 0.5f); y -= n * 0.69314718f; float r = 1 + y * (1 + y * (0.5f + y * (1 / 6.f + y * (1 / 24.f + y * (1 / 120.f + y / 720))))); while (n++ < 0) r *= 0.5f; return r;
}
static void tables() { if (ready) return; ready = true; for (int i = 0; i < 256; i++) { float c = i / 255.f; lin[i] = (u16)((c <= 0.04045f ? c / 12.92f : pw((c + 0.055f) / 1.055f, 2.4f)) * 65535 + 0.5f); } for (int i = 0; i <= 4096; i++) { float c = i / 4096.f; back[i] = (u8)((c <= 0.0031308f ? c * 12.92f : 1.055f * pw(c, 1 / 2.4f) - 0.055f) * 255 + 0.5f); } }
/** The next smaller level, in place: averaged as light where the picture is sRGB. */
static void half(u8 *p, int w, int h, int ch, int srgb) {
  int W = w > 1 ? w >> 1 : 1, H = h > 1 ? h >> 1 : 1, dx = w > 1 ? ch : 0; u32 dy = h > 1 ? (u32)w * ch : 0; u8 *o = p;
  for (int y = 0; y < H; y++) { const u8 *q = p + (u32)(h > 1 ? y * 2 : 0) * w * ch; for (int x = 0; x < W; x++, q += dx * 2, o += ch) for (int k = 0; k < ch; k++) { int a = q[k], b = q[k + dx], c = q[k + dy], d = q[k + dx + dy]; o[k] = srgb && k < 3 ? (u32)back[((u32)lin[a] + lin[b] + lin[c] + lin[d] + 32) >> 6] : (a + b + c + d + 2) >> 2; } }
}
/** px: w x h pixels of ch channels, overwritten. Writes every level one after the other to out; returns the bytes. levels 0: all. */
EXPORT u32 squeeze(u8 *px, int w, int h, int ch, int f, int srgb, int levels, u8 *out) {
  tables(); u8 *o = out; for (int l = 0; !levels || l < levels; l++) { blocks(px, w, h, ch, f, o); o += ((w + 3) >> 2) * ((h + 3) >> 2) * size(f); if (w == 1 && h == 1) break; half(px, w, h, ch, srgb); w = w > 1 ? w >> 1 : 1; h = h > 1 ? h >> 1 : 1; } return (u32)(o - out);
}
/** What the card reads back from a BC4 level: so that the page can stand on the ground it shows. */
EXPORT void unpack4(const u8 *in, int w, int h, u8 *out) {
  for (int y = 0; y < h; y += 4) for (int x = 0; x < w; x += 4, in += 8) { int a = in[0], b = in[1], v[8] = {a, b}; if (a > b) for (int i = 1; i < 7; i++) v[i + 1] = ((7 - i) * a + i * b + 3) / 7; else { for (int i = 1; i < 5; i++) v[i + 1] = ((5 - i) * a + i * b + 2) / 5; v[6] = 0; v[7] = 255; }
    u64 q = 0; for (int k = 0; k < 6; k++) q |= (u64)in[2 + k] << (k * 8); for (int i = 0; i < 16; i++) out[(u32)(y + (i >> 2)) * w + x + (i & 3)] = v[q >> (i * 3) & 7]; }
}
