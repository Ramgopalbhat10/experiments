// bloodlite runtime: traps, a size-class allocator and the float functions of std.f32/std.f64.
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
static volatile uint32_t last_trap_;
__attribute__((export_name("blood_last_trap_code"))) uint32_t blood_last_trap_code(void){ return last_trap_; }
static _Noreturn __attribute__((noinline,cold)) void trap_(uint32_t c){ last_trap_ = c; __builtin_trap(); }
static inline uint64_t bc_(uint64_t i, uint64_t n, uint32_t c){ if (__builtin_expect(i >= n, 0)) trap_(c); return i; }
#define OV(T, C) \
static inline C add_##T(C a, C b, uint32_t c){ C r; if (__builtin_expect(__builtin_add_overflow(a,b,&r),0)) trap_(c); return r; } \
static inline C sub_##T(C a, C b, uint32_t c){ C r; if (__builtin_expect(__builtin_sub_overflow(a,b,&r),0)) trap_(c); return r; } \
static inline C mul_##T(C a, C b, uint32_t c){ C r; if (__builtin_expect(__builtin_mul_overflow(a,b,&r),0)) trap_(c); return r; } \
static inline C div_##T(C a, C b, uint32_t c){ if (b == 0) trap_(c); return a / b; } \
static inline C rem_##T(C a, C b, uint32_t c){ if (b == 0) trap_(c); return a % b; }
OV(u8,uint8_t) OV(u16,uint16_t) OV(u32,uint32_t) OV(i8,int8_t) OV(i16,int16_t) OV(i32,int32_t) OV(i64,int64_t)
static inline uint64_t add_u64(uint64_t a, uint64_t b, uint32_t c){ uint64_t r = a+b; if (__builtin_expect(r<a,0)) trap_(c); return r; }
static inline uint64_t sub_u64(uint64_t a, uint64_t b, uint32_t c){ if (__builtin_expect(b>a,0)) trap_(c); return a-b; }
static inline uint64_t mul_u64(uint64_t a, uint64_t b, uint32_t c){ if (__builtin_expect(((a|b)>>32)!=0,0)) { if (a && b > UINT64_MAX/a) trap_(c); } return a*b; }
static inline uint64_t div_u64(uint64_t a, uint64_t b, uint32_t c){ if (b == 0) trap_(c); return a / b; }
static inline uint64_t rem_u64(uint64_t a, uint64_t b, uint32_t c){ if (b == 0) trap_(c); return a % b; }
#define slice_(TY, S, A, B, C) ({ __typeof__(S) s_ = (S); uint64_t a_ = (A), b_ = (B); if (a_ > b_ || b_ > s_.len) trap_(C); (__typeof__(S)){ s_.p + a_, b_ - a_ }; })
#define K_u8_MAX 255
#define K_u32_MAX 0xffffffffu
#define K_i32_MAX 0x7fffffff
#define K_u64_MAX 0xffffffffffffffffull
#define K_f32_PI 3.1415927f
#define K_f32_TAU 6.2831855f
#define K_f32_HALF_PI 1.5707964f
#define K_f32_MAX 3.4028235e38f
#define K_f32_INFINITY __builtin_inff()
#define K_f64_PI 3.141592653589793
// allocator: power-of-two classes over a bump pointer
extern unsigned char __heap_base; static uintptr_t bump_; static void *freel_[40];
typedef struct { void *p; uint64_t len, cap; } vec_;
static int cls_(uint64_t n){ int c = 5; while ((1ull<<c) < n) c++; return c; }
static void *alloc_(uint64_t n){ int c = cls_(n+16); void *f = freel_[c]; if (f) { freel_[c] = *(void**)f; return f; }
  if (!bump_) bump_ = ((uintptr_t)&__heap_base + 31) & ~31u; uintptr_t p = bump_ + 16; bump_ += 1ull<<c;
  uintptr_t have = __builtin_wasm_memory_size(0)*65536u; if (bump_ > have) { if (__builtin_wasm_memory_grow(0, (bump_-have+65535)/65536 + 64) == (size_t)-1) trap_(1); }
  ((uint32_t*)p)[-1] = c; return (void*)p; }
static void free_(void *p){ if (!p) return; int c = ((uint32_t*)p)[-1]; *(void**)p = freel_[c]; freel_[c] = p; }
static __attribute__((noinline)) void grow_(vec_ *v, uint64_t sz){ uint64_t nc = v->cap ? v->cap*2 : 8; void *n = alloc_(nc*sz); if (v->len) __builtin_memcpy(n, v->p, v->len*sz); free_(v->p); v->p = n; v->cap = nc; }
static inline void drop_vec_(void *v){ free_(((vec_*)v)->p); ((vec_*)v)->p = 0; ((vec_*)v)->len = ((vec_*)v)->cap = 0; }
__attribute__((export_name("blood_alloc"))) void *blood_alloc(size_t n, size_t a){ return alloc_(n); }
__attribute__((export_name("blood_free"))) void blood_free(void *p, size_t n){ free_(p); }
static inline uint32_t to_bits_f32(float x){ union { float f; uint32_t u; } v = { .f = x }; return v.u; }
static inline float from_bits_f32(uint32_t x){ union { uint32_t u; float f; } v = { .u = x }; return v.f; }
#define CV(F, FT, T, C, LO, HI) static inline C F##_to_##T(FT x){ return x != x ? 0 : x <= (FT)(LO) ? (C)(LO) : x >= (FT)(HI) ? (C)(HI) : (C)x; }
CV(f32,float,u8,uint8_t,0,255) CV(f32,float,u16,uint16_t,0,65535) CV(f32,float,u32,uint32_t,0,4294967295u) CV(f32,float,u64,uint64_t,0,18446744073709551615ull) CV(f32,float,i32,int32_t,-2147483647-1,2147483647) CV(f32,float,i16,int16_t,-32768,32767) CV(f32,float,i8,int8_t,-128,127)
CV(f64,double,u32,uint32_t,0,4294967295u) CV(f64,double,u64,uint64_t,0,18446744073709551615ull) CV(f64,double,i32,int32_t,-2147483647-1,2147483647)
static inline double sin_(double x){ double q = __builtin_floor(x*0.15915494309189535+0.5); x -= q*6.283185307179586; if (x > 1.5707963267948966) x = 3.141592653589793-x; else if (x < -1.5707963267948966) x = -3.141592653589793-x;
  double z = x*x; return x*(1+z*(-1.6666666666666666e-1+z*(8.333333333333333e-3+z*(-1.984126984126984e-4+z*(2.7557319223985893e-6+z*(-2.505210838544172e-8+z*1.6059043836821613e-10)))))); }
static inline double cos_(double x){ return sin_(x+1.5707963267948966); }
static double atan_(double x){ int s = x < 0; if (s) x = -x; int i = x > 1; if (i) x = 1/x; int h = x > 0.41421356; if (h) x = (x-0.41421356237309503)/(1+x*0.41421356237309503);
  double z = x*x, r = x*(1+z*(-1.0/3+z*(1.0/5+z*(-1.0/7+z*(1.0/9+z*(-1.0/11+z*(1.0/13+z*(-1.0/15+z/17)))))))); if (h) r += 0.39269908169872414; if (i) r = 1.5707963267948966-r; return s ? -r : r; }
static double exp_(double x){ if (x > 709) return __builtin_inf(); if (x < -708) return 0; double k = __builtin_floor(x*1.4426950408889634+0.5); double r = x-k*0.6931471805599453;
  double e = 1+r*(1+r*(1.0/2+r*(1.0/6+r*(1.0/24+r*(1.0/120+r*(1.0/720+r*(1.0/5040+r/40320))))))); union { double d; int64_t i; } u = { .d = e }; u.i += (int64_t)k<<52; return u.d; }
static double ln_(double x){ if (x <= 0) return x == 0 ? -__builtin_inf() : __builtin_nan(""); union { double d; int64_t i; } u = { .d = x }; int64_t e = ((u.i>>52)&2047)-1023; u.i = (u.i&0xfffffffffffffll)|(1023ll<<52); double m = u.d; if (m > 1.4142135623730951) { m *= 0.5; e++; }
  double t = (m-1)/(m+1), z = t*t; return e*0.6931471805599453+2*t*(1+z*(1.0/3+z*(1.0/5+z*(1.0/7+z*(1.0/9+z*(1.0/11+z/13)))))); }
static double atan2_(double y, double x){ if (x > 0) return atan_(y/x); if (x < 0) return atan_(y/x)+(y < 0 ? -3.141592653589793 : 3.141592653589793); return y > 0 ? 1.5707963267948966 : y < 0 ? -1.5707963267948966 : 0; }
#define FL(T, C, S) \
static inline C m_sqrt_##T(C x){ return __builtin_sqrt##S(x); } static inline C m_abs_##T(C x){ return __builtin_fabs##S(x); } \
static inline C m_floor_##T(C x){ return __builtin_floor##S(x); } static inline C m_ceil_##T(C x){ return __builtin_ceil##S(x); } static inline C m_trunc_##T(C x){ return __builtin_trunc##S(x); } \
static inline C m_round_##T(C x){ return x < 0 ? -__builtin_floor##S(-x+(C)0.5) : __builtin_floor##S(x+(C)0.5); } static inline C m_fract_##T(C x){ return x-__builtin_floor##S(x); } \
static inline C m_sin_##T(C x){ return (C)sin_(x); } static inline C m_cos_##T(C x){ return (C)cos_(x); } static inline C m_tan_##T(C x){ return (C)(sin_(x)/cos_(x)); } \
static inline C m_atan_##T(C x){ return (C)atan_(x); } static inline C m_atan2_##T(C y, C x){ return (C)atan2_(y,x); } \
static inline C m_asin_##T(C x){ return (C)atan2_(x, __builtin_sqrt(1-(double)x*x)); } static inline C m_acos_##T(C x){ return (C)(1.5707963267948966-atan2_(x, __builtin_sqrt(1-(double)x*x))); } \
static inline C m_exp_##T(C x){ return (C)exp_(x); } static inline C m_exp2_##T(C x){ return (C)exp_(x*0.6931471805599453); } static inline C m_ln_##T(C x){ return (C)ln_(x); } static inline C m_log2_##T(C x){ return (C)(ln_(x)*1.4426950408889634); } \
static inline C m_pow_##T(C x, C y){ return x == 0 ? (y == 0 ? 1 : 0) : (C)exp_(y*ln_(x)); } static inline C m_signum_##T(C x){ return x < 0 ? -1 : 1; } \
static inline C m_min_##T(C a, C b){ return a < b ? a : b; } static inline C m_max_##T(C a, C b){ return a > b ? a : b; } static inline C m_hypot_##T(C a, C b){ return __builtin_sqrt##S(a*a+b*b); } \
static inline C m_clamp_##T(C x, C a, C b){ return x < a ? a : x > b ? b : x; } static inline C m_lerp_##T(C a, C b, C t){ return a+(b-a)*t; } \
static inline C m_smoothstep_##T(C a, C b, C x){ C t = m_clamp_##T((x-a)/(b-a),0,1); return t*t*(3-2*t); } \
static inline C fmod_##T(C a, C b){ return a-b*__builtin_trunc##S(a/b); } static inline C m_rem_euclid_##T(C a, C b){ C r = a-b*__builtin_floor##S(a/b); return r; }
FL(f32,float,f) FL(f64,double,)
