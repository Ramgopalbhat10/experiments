// Small maths kit: no libc, no libm, so the same code builds natively (for profiling) and as WebAssembly.
#pragma once
#include <stdint.h>
#include <stddef.h>
typedef uint8_t u8; typedef uint16_t u16; typedef uint32_t u32; typedef int32_t i32; typedef int16_t i16; typedef int8_t i8; typedef uint64_t u64;
typedef float f4 __attribute__((vector_size(16), aligned(16)));
typedef i32 i4 __attribute__((vector_size(16), aligned(16)));
typedef u32 u4 __attribute__((vector_size(16), aligned(16)));
typedef i16 s8 __attribute__((vector_size(16), aligned(16)));
// a browser only speeds up functions that are called again: the big ones must not melt into a thread's endless loop
#define OUTL __attribute__((noinline))
#define INL static inline __attribute__((always_inline))
#define MFN inline __attribute__((always_inline))
#define PI 3.14159265358979f

INL float mn(float a, float b) { return a < b ? a : b; }
INL float mx(float a, float b) { return a > b ? a : b; }
INL int imn(int a, int b) { return a < b ? a : b; }
INL int imx(int a, int b) { return a > b ? a : b; }
INL float clampf(float v, float a, float b) { return v < a ? a : v > b ? b : v; }
INL float sat(float v) { return clampf(v, 0, 1); }
INL int clampi(int v, int a, int b) { return v < a ? a : v > b ? b : v; }
INL float sqf(float x) { return __builtin_sqrtf(x); }
INL float flr(float x) { return __builtin_floorf(x); }
INL float absf(float x) { return __builtin_fabsf(x); }
INL float mix(float a, float b, float t) { return a + (b - a) * t; }
INL float smooth(float a, float b, float v) { float t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); }
INL float fract(float x) { return x - flr(x); }
union FI { float f; i32 i; u32 u; };
INL float exp2f_(float x) {
  x = clampf(x, -126.f, 126.f); float k = flr(x), f = x - k;
  float p = 1.f + f * (0.6931472f + f * (0.2402265f + f * (0.0555041f + f * (0.0096181f + f * 0.0013333f))));
  FI u; u.i = ((i32)k + 127) << 23; return u.f * p;
}
INL float log2f_(float x) {
  FI u; u.f = x > 1e-30f ? x : 1e-30f; int e = ((u.i >> 23) & 255) - 127; u.i = (u.i & 0x7fffff) | 0x3f800000; float m = u.f;
  if (m > 1.41421356f) { m *= 0.5f; e++; }
  float t = (m - 1) / (m + 1), t2 = t * t;
  return (float)e + t * (2.8853901f + t2 * (0.9617967f + t2 * (0.5770780f + t2 * 0.4121986f)));
}
INL float expf_(float x) { return exp2f_(x * 1.44269504f); }
INL float powf_(float a, float b) { return a <= 0 ? 0 : exp2f_(log2f_(a) * b); }
INL float sinf_(float x) {
  x = x * (0.5f / PI); x -= flr(x + 0.5f);            // -0.5..0.5 turns
  if (x > 0.25f) x = 0.5f - x; else if (x < -0.25f) x = -0.5f - x;
  float y = x * 2 * PI, y2 = y * y;
  return y * (1 - y2 * (1.f / 6 - y2 * (1.f / 120 - y2 * (1.f / 5040 - y2 / 362880.f))));
}
INL float cosf_(float x) { return sinf_(x + PI * 0.5f); }
INL float atanf_(float x) {
  float a = absf(x), inv = 0; if (a > 1) { a = 1 / a; inv = 1; }
  float s = a * a, r = a * (0.99997726f + s * (-0.33262347f + s * (0.19354346f + s * (-0.11643287f + s * (0.05265332f - s * 0.01172120f)))));
  if (inv != 0) r = PI * 0.5f - r; return x < 0 ? -r : r;
}
INL float atan2f_(float y, float x) {
  if (absf(x) < 1e-20f) return y > 0 ? PI * 0.5f : y < 0 ? -PI * 0.5f : 0;
  float r = atanf_(y / x); return x > 0 ? r : y >= 0 ? r + PI : r - PI;
}
INL float acosf_(float x) { x = clampf(x, -1, 1); return atan2f_(sqf(1 - x * x), x); }

struct f3 { float x, y, z; };
INL f3 v3(float x, float y, float z) { return {x, y, z}; }
INL f3 v3(float x) { return {x, x, x}; }
INL f3 operator+(f3 a, f3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
INL f3 operator-(f3 a, f3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
INL f3 operator*(f3 a, f3 b) { return {a.x * b.x, a.y * b.y, a.z * b.z}; }
INL f3 operator*(f3 a, float k) { return {a.x * k, a.y * k, a.z * k}; }
INL f3 operator*(float k, f3 a) { return a * k; }
INL f3 operator/(f3 a, float k) { return a * (1 / k); }
INL f3 &operator+=(f3 &a, f3 b) { a = a + b; return a; }
INL f3 &operator*=(f3 &a, f3 b) { a = a * b; return a; }
INL f3 &operator*=(f3 &a, float b) { a = a * b; return a; }
INL float dot(f3 a, f3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
INL f3 cross(f3 a, f3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
INL f3 norm(f3 a) { return a * (1 / sqf(mx(dot(a, a), 1e-20f))); }
INL f3 mix(f3 a, f3 b, float t) { return a + (b - a) * t; }
INL f3 maxf(f3 a, float b) { return {mx(a.x, b), mx(a.y, b), mx(a.z, b)}; }
INL float luma(f3 c) { return c.x * 0.2126f + c.y * 0.7152f + c.z * 0.0722f; }
constexpr float p22(float x) { // compile-time x^2.2
  if (x <= 0) return 0; double y = x, l = 0, t = (y - 1) / (y + 1), p = t; for (int i = 1; i < 60; i += 2) { l += 2 * p / i; p *= t * t; }
  double e = l * 2.2, s = 1, q = 1; for (int i = 1; i < 40; i++) { q *= e / i; s += q; } return (float)s;
}
constexpr double root5(double x) { double y = 1; for (int i = 0; i < 60; i++) y = (4 * y + x / (y * y * y * y)) / 5; return y; }
template <int N> struct Dec { static constexpr float v = (float)((N / 1000.0) * (N / 1000.0) * root5(N / 1000.0)); };   // x^2.2, worked out by the compiler
#define DEC(x) Dec<(int)((x) * 1000 + 0.5)>::v
#define SRGB(r, g, b) f3{DEC(r), DEC(g), DEC(b)}

// four lanes
INL f4 F4(float x) { return (f4){x, x, x, x}; }
INL i4 I4(int x) { return (i4){x, x, x, x}; }
INL f4 sel(i4 m, f4 a, f4 b) { return (f4)(((i4)a & m) | ((i4)b & ~m)); }
INL i4 sel(i4 m, i4 a, i4 b) { return (a & m) | (b & ~m); }
INL f4 min4(f4 a, f4 b) { return sel(a < b, a, b); }
INL f4 max4(f4 a, f4 b) { return sel(a > b, a, b); }
INL i4 toi(f4 a) { return __builtin_convertvector(a, i4); }
INL f4 tof(i4 a) { return __builtin_convertvector(a, f4); }
INL f4 load4(const float *p) { f4 r; __builtin_memcpy(&r, p, 16); return r; }
INL void store4(float *p, f4 v) { __builtin_memcpy(p, &v, 16); }
#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
INL f4 sqrt4(f4 a) { return (f4)wasm_f32x4_sqrt((v128_t)a); }
INL f4 floor4(f4 a) { return (f4)wasm_f32x4_floor((v128_t)a); }
INL s8 mulq15(s8 a, s8 b) { return (s8)wasm_i16x8_q15mulr_sat((v128_t)a, (v128_t)b); }
INL int any4(i4 m) { return wasm_v128_any_true((v128_t)m); }
INL int bits4(i4 m) { return wasm_i32x4_bitmask((v128_t)m); }
INL s8 adds8(s8 a, s8 b) { return (s8)wasm_i16x8_add_sat((v128_t)a, (v128_t)b); }
INL s8 pack32(i4 a, i4 b) { return (s8)wasm_i16x8_narrow_i32x4((v128_t)a, (v128_t)b); }
#else
#include <immintrin.h>
INL f4 sqrt4(f4 a) { return (f4)_mm_sqrt_ps((__m128)a); }
INL f4 floor4(f4 a) { return (f4)_mm_floor_ps((__m128)a); }
INL s8 mulq15(s8 a, s8 b) { return (s8)_mm_mulhrs_epi16((__m128i)a, (__m128i)b); }
INL int any4(i4 m) { return !_mm_testz_si128((__m128i)m, (__m128i)m); }
INL int bits4(i4 m) { return _mm_movemask_ps((__m128)m); }
INL s8 adds8(s8 a, s8 b) { return (s8)_mm_adds_epi16((__m128i)a, (__m128i)b); }
INL s8 pack32(i4 a, i4 b) { return (s8)_mm_packs_epi32((__m128i)a, (__m128i)b); }
#endif

// colours are kept as the square root of light: products stay products, and eight bits go a long way.
// CMAX is the brightest exposed value that is kept.
#define CMAX 8.0f
INL u32 pack11(f3 c) { // linear, exposed -> sqrt 11:11:10
  float k = 1 / CMAX; int r = (int)(sqf(sat(c.x * k)) * 2047.f + 0.5f), g = (int)(sqf(sat(c.y * k)) * 2047.f + 0.5f), b = (int)(sqf(sat(c.z * k)) * 1023.f + 0.5f);
  return ((u32)r << 21) | ((u32)g << 10) | (u32)b;
}
typedef u32 u4 __attribute__((vector_size(16)));
INL f4 un11(u32 v) { u4 q = (u4){v, v, v, v} * (u4){1, 1u << 11, 1u << 22, 0} >> 21; return __builtin_convertvector((i4)q, f4) * (f4){1.f / 2047, 1.f / 2047, 1.f / 2046, 0}; }
INL u32 pk11(f4 c) { i4 q = toi(min4(max4(c, F4(0)), F4(1)) * (f4){2047, 2047, 1023, 0} + F4(0.5f)); return (u32)q[0] << 21 | (u32)q[1] << 10 | (u32)q[2]; }
INL f3 unpack11s(u32 v) { return {(float)(v >> 21) * (1.f / 2047), (float)((v >> 10) & 2047) * (1.f / 2047), (float)(v & 1023) * (1.f / 1023)}; }

typedef u8 b16_ __attribute__((vector_size(16)));
INL f4 un8(u32 v) { b16_ a = (b16_)(i4){(int)v, 0, 0, 0}; return tof((i4)__builtin_shufflevector(a, a, 0, 4, 4, 4, 1, 4, 4, 4, 2, 4, 4, 4, 3, 4, 4, 4)); }   // 0..255
INL f4 un565(u16 v) { u4 q = (u4){v, v, v, 0} & (u4){0xf800, 0x7e0, 31, 0}; return __builtin_convertvector((i4)q, f4) * (f4){2.f / 63488, 2.f / 2016, 2.f / 31, 0} - F4(1); }   // -1..1
// noise, as in the game's shaders
INL float hash12(float x, float y) {
  float a = fract(x * 0.1031f), b = fract(y * 0.1031f), c = a, d = a * (b + 33.33f) + b * (c + 33.33f) + c * (a + 33.33f);
  a += d; b += d; c += d; return fract((a + b) * c);
}
extern float *g_lat;                                    // 256 x 256 table of random values
INL float lat(int x, int y) { return g_lat[((y & 255) << 8) | (x & 255)]; }
INL float vnoise(float x, float y) {
  float ix = flr(x), iy = flr(y), fx = x - ix, fy = y - iy; int i = (int)ix, j = (int)iy;
  float ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), a = lat(i, j), b = lat(i + 1, j), c = lat(i, j + 1), d = lat(i + 1, j + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}
INL float fbm3(float x, float y) { float s = 0, a = 0.5f; for (int i = 0; i < 3; i++) { s += a * vnoise(x, y); x = x * 2.03f + 17.1f; y = y * 2.03f + 17.1f; a *= 0.5f; } return s; }

// memory: one bump allocator, never freed; but a piece no longer wanted can be given to whoever asks next
u8 *alloc(size_t n); void hole(u8 *p, size_t n);
double now();
#ifdef LITE_PROF
extern "C" __attribute__((import_module("env"), import_name("now"))) double now_();
inline double tm[16]; struct Tm { int k; double a; Tm(int q) : k(q), a(now_()) {} ~Tm() { tm[k] += now_() - a; } };
extern "C" __attribute__((visibility("default"), used)) inline double prof(int k) { double v = tm[k]; tm[k] = 0; return v; }
#define TIME(k) Tm tm_(k)
#else
#define TIME(k)
#endif
