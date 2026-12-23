// The shape of the park, packed: every height is guessed from its neighbours by a panel of predictors, each
// trusted as far as it was right nearby, and what is left goes through an adaptive binary range coder.
//   decoder (WebAssembly, no library):  sh src/land/build.sh
//   encoder:                            tools/pack_land.py builds this file natively with -DENCODE
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef unsigned long long u64;
#ifdef ENCODE
#include <stdio.h>
#include <stdlib.h>
#else
#define EXPORT extern "C" __attribute__((visibility("default")))
extern u8 __heap_base; EXPORT u8 *room() { return &__heap_base; }
extern "C" void *memset(void *p, int v, unsigned long n) { u8 *q = (u8 *)p; while (n--) *q++ = (u8)v; return p; }
#endif
enum { MAXN = 4096, CTX = 24, BINS = 40 };
struct Bit { u16 a, b; };                                  // two estimates of "1", quick and slow, out of 65536
static Bit big[CTX][BINS], low[CTX][8], sgn[27];
static void fresh(Bit *b, int n) { for (int i = 0; i < n; i++) b[i].a = b[i].b = 32768; }
static inline u32 chance(const Bit &b) { u32 p = ((u32)b.a + b.b) >> 5; return p < 24 ? 24 : p > 4072 ? 4072 : p; }   // 12 bits
static inline void learn(Bit &b, int v) { if (v) { b.a += (65535 - b.a) >> 4; b.b += (65535 - b.b) >> 7; } else { b.a -= b.a >> 4; b.b -= b.b >> 7; } }

#ifdef ENCODE
struct Coder { u32 lo = 0, hi = ~0u; u8 *o, *s; Coder(u8 *p) : o(p), s(p) {}
  int bit(Bit &m, int v) { u32 mid = lo + (u32)(((u64)(hi - lo) * chance(m)) >> 12); if (v) hi = mid; else lo = mid + 1; learn(m, v); while (!((lo ^ hi) >> 24)) { *o++ = hi >> 24; lo <<= 8; hi = hi << 8 | 255; } return v; }
  void end() { for (int i = 0; i < 4; i++) { *o++ = hi >> 24; hi <<= 8; } } };
#else
struct Coder { u32 lo = 0, hi = ~0u, x = 0; const u8 *i; Coder(const u8 *p) : i(p) { for (int k = 0; k < 4; k++) x = x << 8 | *i++; }
  int bit(Bit &m, int) { u32 mid = lo + (u32)(((u64)(hi - lo) * chance(m)) >> 12); int v = x <= mid; if (v) hi = mid; else lo = mid + 1; learn(m, v); while (!((lo ^ hi) >> 24)) { lo <<= 8; hi = hi << 8 | 255; x = x << 8 | *i++; } return v; } };
#endif
// a signed remainder: how many bits it has (one by one), the top ones learnt, the rest plain
static int value(Coder &c, int k, int s, int v) {
  u32 m = v < 0 ? -v : v; int n = 0; while (n < 20) { int more = c.bit(big[k][n], m >> n != 0); if (!more) break; n++; } if (!n) return 0;
  u32 r = 1; for (int b = n - 2; b >= 0; b--) { static Bit half; half.a = half.b = 32768; int t = n - 2 - b; r = r << 1 | (u32)c.bit(t < 2 ? low[k][t * 2 + (r & 1) + (n > 3 ? 4 : 0)] : half, m >> b & 1); }
  return c.bit(sgn[s], v < 0) ? -(int)r : (int)r;
}
enum { P = 6 };
static int rowErr[2][MAXN + 4][P]; static int rowRes[2][MAXN + 4];
/** Heights in steps, n x n, in place; encodes from h or decodes into it. */
static void run(Coder &c, u16 *h, int n) {
  for (int i = 0; i < CTX; i++) { fresh(big[i], BINS); fresh(low[i], 8); } fresh(sgn, 27); for (int y = 0; y < 2; y++) for (int x = 0; x < MAXN + 4; x++) { rowRes[y][x] = 0; for (int p = 0; p < P; p++) rowErr[y][x][p] = 0; }
  for (int y = 0; y < n; y++) {
    int (*E)[P] = rowErr[y & 1] + 2, (*F)[P] = rowErr[~y & 1] + 2, *R = rowRes[y & 1] + 2, *Q = rowRes[~y & 1] + 2; u16 *r = h + y * n, *u = r - n, *v = u - n;
    for (int x = 0; x < n; x++) {
      int W, N, NW, NE, WW, NN, NNE; if (!y) { W = x ? r[x - 1] : 0; WW = x > 1 ? r[x - 2] : W; N = NW = NE = NN = NNE = W; } else { N = u[x]; NW = x ? u[x - 1] : N; NE = x + 1 < n ? u[x + 1] : N; W = x ? r[x - 1] : N; WW = x > 1 ? r[x - 2] : W; NN = y > 1 ? v[x] : N; NNE = y > 1 && x + 1 < n ? v[x + 1] : NE; }
      int g[P] = {(W + N - NW) << 3, ((W + NE) << 2) + ((N - NW) << 2) + ((N - NN) << 0), (N * 2 - NN) << 3, (W * 2 - WW) << 3, (N + NE - NNE) << 3, (W << 3) + ((NE - NW) << 2)};
      u32 sum = 0; long long tot = 0; for (int p = 0; p < P; p++) { u32 e = E[x - 1][p] + F[x][p] + F[x + 1][p] + ((F[x - 1][p] + E[x - 2][p]) >> 1); u32 w = (u32)((1u << 30) / ((u64)(e + 6) * (e + 6) >> 2)) + 1; if (w > 1u << 24) w = 1u << 24; sum += w; tot += (long long)w * g[p]; }
      int guess = (int)(tot / (long long)sum), a = (guess + 4) >> 3;
      int A = R[x - 1], B = Q[x], C = Q[x + 1], D = Q[x - 1]; auto ab = [](int q) { return q < 0 ? -q : q; }; int act = ab(A) * 2 + ab(B) * 2 + ab(C) + ab(D) + (ab(W - N) + ab(N - NE) >> 3), k = 0; while (k < CTX - 1 && act > (k < 8 ? k : (4 + (k & 3)) << (k >> 2))) k++;
      auto sg = [](int q) { return q < 0 ? 0 : q ? 2 : 1; }; int s = sg(A) * 9 + sg(B) * 3 + sg(C), d = value(c, k, s, (int)r[x] - a);
      int H = a + d; r[x] = (u16)H; R[x] = d; for (int p = 0; p < P; p++) { int e = (H << 3) - g[p]; E[x][p] = e < 0 ? -e : e; }
    }
    E[n][0] = 0; for (int p = 0; p < P; p++) { E[n][p] = E[n - 1][p]; E[-1][p] = E[0][p]; E[-2][p] = E[0][p]; } R[n] = R[n - 1];
  }
}
#ifdef ENCODE
int main(int c, char **v) { // heights.u16 n out
  int n = atoi(v[2]); u16 *h = (u16 *)malloc(n * n * 2), *g = (u16 *)malloc(n * n * 2); FILE *f = fopen(v[1], "rb"); if (fread(h, 2, n * n, f) != (size_t)n * n) return 1; fclose(f);
  u8 *o = (u8 *)malloc(n * n * 4); Coder k(o); run(k, h, n); k.end(); f = fopen(v[3], "wb"); fwrite(o, 1, k.o - o, f); fclose(f); printf("%ld bytes\n", (long)(k.o - o)); (void)g; return 0;
}
#else
EXPORT void unpack(const u8 *in, u16 *out, int n) { Coder k(in); run(k, out, n); }
#endif
