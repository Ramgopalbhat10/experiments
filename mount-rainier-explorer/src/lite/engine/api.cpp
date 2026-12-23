// The no-GPU renderer as a WebAssembly module: what render-worker.js calls, and the threads' work-sharing.
#include "shade.h"
#define API extern "C" __attribute__((visibility("default")))
extern u8 __heap_base; static size_t heap = 0, top = 0;
extern "C" void *memcpy(void *d, const void *s, size_t n) { u8 *a = (u8 *)d; const u8 *b = (const u8 *)s; while (n >= 16) { __builtin_memcpy_inline(a, b, 16); a += 16; b += 16; n -= 16; } while (n--) *a++ = *b++; return d; }
extern "C" void *memset(void *d, int v, size_t n) { u8 *a = (u8 *)d; while (n--) *a++ = (u8)v; return d; }
static void wake(); static struct { size_t a, b; } holes[512]; static int nholes = 0;
void hole(u8 *p, size_t n) { // (a neighbour given back earlier makes one larger hole with it)
  size_t a = ((size_t)p + 63) & ~(size_t)63, b = ((size_t)p + n + 63) & ~(size_t)63; if (b <= a) return;
  for (int i = 0; i < nholes;) { if (holes[i].b > holes[i].a && (holes[i].b == a || holes[i].a == b)) { if (holes[i].b == a) a = holes[i].a; else b = holes[i].b; } else if (holes[i].b > holes[i].a) { i++; continue; } holes[i] = holes[--nholes]; }
  if (b == ((heap + 63) & ~(size_t)63)) { heap = a; return; } if (nholes < 512) holes[nholes++] = {a, b}; }
u8 *alloc(size_t n) {
  if (!heap) { heap = (size_t)&__heap_base; wake(); }
  int best = -1; for (int i = 0; i < nholes; i++) if (holes[i].b >= holes[i].a + n && (best < 0 || holes[i].b - holes[i].a < holes[best].b - holes[best].a)) best = i;
  if (best >= 0) { size_t p = holes[best].a; holes[best].a = (p + n + 63) & ~(size_t)63; __builtin_memset((void *)p, 0, n); return (u8 *)p; }
  size_t p = (heap + 63) & ~(size_t)63; heap = p + n; if (p < top) __builtin_memset((void *)p, 0, (heap < top ? heap : top) - p); if (heap > top) top = heap; size_t have = __builtin_wasm_memory_size(0) * 65536; if (heap + 65536 > have && __builtin_wasm_memory_grow(0, (heap + 65536 - have) / 65536 + 16) == (size_t)-1) __builtin_trap(); return (u8 *)p; }
API u8 *take(size_t n) { return alloc(n); }
API void spare(u8 *p, size_t n) { hole(p, n); }
float *g_lat;
#ifdef LITE_THREADS
#define ADD(x, v) __atomic_fetch_add(&(x), v, __ATOMIC_SEQ_CST)
#define GET(x) __atomic_load_n(&(x), __ATOMIC_SEQ_CST)
#define PUT(x, v) __atomic_store_n(&(x), v, __ATOMIC_SEQ_CST)
#define CAS(x, v) __sync_bool_compare_and_swap(&(x), v, (v) + 1)
#define WAIT(x, v, ns) __builtin_wasm_memory_atomic_wait32((int *)&(x), v, ns)
#define WAKE(x) __builtin_wasm_memory_atomic_notify((int *)&(x), 64)
#else
#define ADD(x, v) ((x) += (v), (x) - (v))
#define GET(x) (x)
#define PUT(x, v) ((x) = (v))
#define CAS(x, v) ((x) == (v) ? ((x) = (v) + 1, true) : false)
#define WAIT(x, v, ns) 0
#define WAKE(x) 0
#endif
// (made at the first call: with their starting values in the file, half a megabyte of it would be noughts)
#define ROOM(T, n) alignas(16) static u8 n##_[sizeof(T)]; static T &n = *(T *)n##_
ROOM(World, W); ROOM(Layers, Ly); ROOM(Ground, G); ROOM(TerrainShade, TS); ROOM(Light, L); ROOM(Clip, C); ROOM(Sky, S); ROOM(Pano, P); ROOM(Clouds, CL); ROOM(Frame, F); ROOM(TreeShadow, TR); ROOM(ThingShadow, TH);
struct Here {}; inline void *operator new(size_t, void *p, Here) { return p; }
static void wake() { new (W_, Here()) World; new (Ly_, Here()) Layers; new (G_, Here()) Ground; new (TS_, Here()) TerrainShade; new (L_, Here()) Light; new (C_, Here()) Clip; new (S_, Here()) Sky; new (P_, Here()) Pano; new (CL_, Here()) Clouds; new (F_, Here()) Frame; new (TR_, Here()) TreeShadow; new (TH_, Here()) ThingShadow; Kind::once(); }
static int NT = 1; static float params[256]; static bool up = false;
// ---- shared work: the parts of a frame, and in between the slow things behind it
static volatile int job = 0, kind = 0, nxt = 0, count = 0, done = 0, paused = 1, busy = 0, lockv = 0, more = 0;
OUTL static void part(int k, int i, int t) {
  switch (k) {
    case 0: F.ground(t, i); break; case 1: { int a = i * 64, b = imn(F.no, a + 64); for (; a < b; a++) F.object(t, F.objs[a]); break; }
    case 2: { int a = i * 32, b = imn(F.ns, a + 32); for (; a < b; a++) F.collect(t, a); break; } case 3: F.project(i * 256, imn(F.nord, i * 256 + 256)); break;
    case 4: F.band(i, NT); break; case 5: F.settle(i); break; case 6: F.water(i); break; case 7: F.finish(i); break; case 8: TH.draw(i); break; }
}
// nxt and count only ever go up, and nothing is handed out past count: a thread that arrives late finds nothing, never someone else's part
static volatile int base = 0;
static void share(int t) { for (;;) { int i = GET(nxt); if (i >= GET(count)) return; if (!CAS(nxt, i)) continue; part(GET(kind), i - GET(base), t); ADD(done, 1); } }
static void run(int k, int n) { TIME(k);
  if (NT == 1 || n < 2) { for (int i = 0; i < n; i++) part(k, i, 0); return; }
  PUT(done, 0); PUT(kind, k); PUT(base, GET(nxt)); PUT(count, GET(nxt) + n); ADD(job, 1); WAKE(job); share(0); while (GET(done) < n) {}
}
static void lock() { while (__atomic_exchange_n(&lockv, 1, __ATOMIC_ACQUIRE)) {} } static void unlock() { __atomic_store_n(&lockv, 0, __ATOMIC_RELEASE); }
struct Stage { int n = 0, given = 0, ended = 0; bool on = false; void start(int k) { n = k; given = ended = 0; on = true; } bool over() const { return on && ended == n; } };
static Stage sh, pa[4]; static int paStep = -1, paB = 0; static float mixT = 1; static f3 paSun, shAt = {1e9f, 0, 0}, shSun; static bool wantShade = true, wantPano = true; static float cloudAt = -1e9f, paTime = 0; static int coarse = 0; static bool first1 = true;
struct Pick { int k, a, b; };
static bool pick(Pick &o) {
  if (sh.on && sh.given < sh.n) { o = {0, sh.given++, 0}; return true; }
  int best = -1, bl = 0; float bd = 1e9f; const f3 e = F.cam.e, f = F.cam.f;
  for (int l = Clip::LV - 1; l >= 0 && best < 0; l--) { Clip::Level &v = C.lv[l]; if (v.nw <= 0) continue; if (l < (coarse ? 4 : 7) && paStep >= 0 && pa[paStep].given < pa[paStep].n) break; float s = Clip::texel(l) * Clip::B; for (int k = 0; k < Clip::NB * Clip::NB; k++) if (v.want[k]) { float dx = (v.kx[k] + 0.5f) * s - e.x, dz = (v.kz[k] + 0.5f) * s - e.z, d = sqf(dx * dx + dz * dz) / s; if (l < 9) d -= 3 * (dx * f.x + dz * f.z) / s / mx(d, 0.5f); if (d < bd) { bd = d; best = k; bl = l; } } }
  if (best >= 0) { C.lv[bl].want[best] = 0; C.lv[bl].nw--; o = {1, bl, best}; return true; }
  if (paStep >= 0 && pa[paStep].given < pa[paStep].n) { o = {2 + paStep, pa[paStep].given++, 0}; return true; }
  for (int l = 0; l < Clip::LV; l++) { Clip::Level &v = C.lv[l]; if (v.ns <= 0) continue; for (int k = 0; k < Clip::NB * Clip::NB; k++) if (v.stale[k]) { v.stale[k] = 0; v.ns--; if (v.ready[k]) { o = {6, l, k}; return true; } } }
  return false;
}
OUTL static void doPick(const Pick &p) {
  switch (p.k) { case 0: TR.job(p.a); break; case 1: C.paint(p.a, p.b); break; case 2: S.viewRows(p.a * 4, imn(Sky::SH, p.a * 4 + 4)); break; case 3: S.airRows(p.a * 4, imn(Sky::AZ, p.a * 4 + 4)); break; case 4: P.cloudColumns(paB, p.a * 2, p.a * 2 + 2); break; case 5: for (int c = p.a * 8; c < p.a * 8 + 8; c++) P.column(paB, c); break; case 6: C.light(p.a, p.b); break; }
}
static int lastK = 0;
static float lumAt[2] = {1, 1};   // how bright the hour was that each far view was painted in
static bool slow() { lock(); Pick p; bool ok = pick(p); if (ok) ADD(busy, 1); unlock(); if (!ok) return false; if (NT) lastK = p.k; doPick(p); lastK = p.k * 100 + (p.k == 1 ? p.a : 0); lock(); if (p.k == 0) sh.ended++; else if (p.k >= 2 && p.k <= 5) { Stage &s = pa[p.k - 2]; s.ended++; if (s.ended == s.n && paStep < 3 && ++paStep == 3) lumAt[paB] = L.level() / L.expo; } ADD(busy, -1); unlock(); return true; }
API void helper(int id) {
#ifdef LITE_THREADS
  int seen = GET(job); for (;;) { if (GET(paused)) { int j = GET(job); if (j != seen) { seen = j; share(id); continue; } if (GET(nxt) < GET(count)) share(id); WAIT(job, seen, 2000000); } else if (!slow()) WAIT(job, GET(job), 4000000); }
#endif
}
// all other threads stand still between pause() and resume(), so tables can be changed
API void pause() { PUT(paused, 1); while (GET(busy) > 0) {} }
API void resume() { PUT(paused, 0); ADD(job, 1); (void)WAKE(job); }
API int background(float ms, double (*)()) { (void)ms; return slow() ? 1 + lastK : 0; }
API int used() { int m = 0, a = 0; for (int t = 0; t < NT; t++) { m = imx(m, F.nt[t]); a = imx(a, F.na[t]); } return imx(m, a * 2) * 100 / F.tc; }   // how full the fullest list of triangles is, in %
API int pending() { int n = sh.on ? sh.n - sh.ended : 0; for (int l = 0; l < Clip::LV; l++) n += C.lv[l].nw + C.lv[l].ns; if (paStep >= 0) for (int i = paStep; i < 4; i++) n += pa[i].n - pa[i].ended; return n; }
API int wanting(int from) { int n = 0; for (int l = from; l < Clip::LV; l++) n += C.lv[l].nw; return n; }
// ---- set-up
API float *param() { return params; }
API void init(int threads, int maxPix, int panoW, float *lat, u16 *hgt, u8 *rel, u8 *cov, u8 *flags, u16 *sat, u8 *mos, float *segs, int nseg, u8 *shape, u8 *detail, u8 *weather) {
  NT = imn(threads, Frame::MAXT); g_lat = lat; W.hgt = hgt; W.rel = rel; W.cov = cov; W.flags = flags; W.sat = sat; W.mosaic = mos; W.nseg = nseg; W.segs = (Seg *)alloc(nseg * sizeof(Seg) + 64); for (int i = 0; i < nseg; i++) { const float *s = segs + i * 6; W.segs[i] = {s[0], s[1], s[2], s[3], s[4], (int)s[5]}; } W.indexSegs(); W.init();
  S.init(); G.W = &W; G.L = &Ly; TS.init(&W); C.init(&W, &G, &TS, &L); CL.shape = shape; CL.detail = detail; CL.weather = weather; C.cl = &CL; P.init(&W, &C, &S, &L, panoW); P.cl = &CL; F.init(&W, &C, &P, &S, &L, &TS, maxPix); F.threads(NT); TR.init(&F); C.trees = &TR; TH.init(&F); F.OS = &TH;
}
API void layers(const u8 *rgb, const u8 *nrm) { static u8 lin[256]; for (int i = 0; i < 256; i++) { float c = i / 255.f; c = c <= 0.04045f ? c / 12.92f : powf_((c + 0.055f) / 1.055f, 2.4f); lin[i] = (u8)(sqf(c) * 255 + 0.5f); } Ly.init(rgb, nrm, lin); }
API void lake(int i, float x, float z, float r, float level) { if (i < 64) { C.lake[i] = {x, z, r, level}; C.nlake = imx(C.nlake, i + 1); } }
API void season(int s, float snow) { W.season = s; W.snowline = snow; for (int l = 0; l < Clip::LV; l++) for (int k = 0; k < Clip::NB * Clip::NB; k++) if (!C.lv[l].want[k] && C.lv[l].kx[k] != 1 << 28) { C.lv[l].want[k] = 1; C.lv[l].nw++; } wantPano = true; }
API void clouds(float cover, float oro, float time, float sx, float sz, int on) { CL.cover = cover; CL.oro = oro; CL.time = time; CL.sx = sx; CL.sz = sz; CL.on = on; wantPano = true; C.spoil(Clip::LV - 1); }
static void mips(u32 **px, int w, int h, int lv) { for (int l = 1; l < lv; l++) { int a = imx(1, w >> (l - 1)), ww = imx(1, w >> l), hh = imx(1, h >> l), hs = imx(1, h >> (l - 1)); if (!px[l]) px[l] = (u32 *)alloc(ww * hh * 4); for (int y = 0; y < hh; y++) for (int x = 0; x < ww; x++) { int x1 = imn(x * 2 + 1, a - 1), y0 = imn(y * 2, hs - 1), y1 = imn(y * 2 + 1, hs - 1); const u8 *q[4] = {(u8 *)&px[l - 1][y0 * a + x * 2], (u8 *)&px[l - 1][y0 * a + x1], (u8 *)&px[l - 1][y1 * a + x * 2], (u8 *)&px[l - 1][y1 * a + x1]}; u8 *o = (u8 *)&px[l][y * ww + x]; for (int k = 0; k < 4; k++) o[k] = (q[0][k] + q[1][k] + q[2][k] + q[3][k] + 2) >> 2; } } }
// c, n: whole pictures, of no more use after this
API int addKind(int id, float R, float H, int cw, int ch, int az, int els, u32 *c, u32 *n) { Kind &k = F.kinds[id]; int lv = 1; while (lv < 7 && (cw >> lv) >= 4 && (ch >> lv) >= 4 && !((cw >> (lv - 1)) & 1) && !((ch >> (lv - 1)) & 1)) lv++; k.R = R; k.H = H; k.cw = cw; k.ch = ch; k.az = az; k.els = els; k.lv = lv; u32 *C[8] = {c}, *N[8] = {0, n}; mips(C, cw * az, ch * els, lv); mips(N + 1, cw / 2 * az, ch / 2 * els, lv - 1); k.pack(C, N); for (int l = 1; l < lv; l++) { size_t b = (size_t)(cw >> l) * az * (ch >> l) * els * 4; hole((u8 *)C[l], b); if (l > 1) hole((u8 *)N[l], b); } F.nk = imx(F.nk, id + 1); return lv; }
API void setSet(int i, const Inst *p, int n, int kind, float r0, float r1, float soft, float shadow, float x, float y, float z, float rad, int on) { F.sets[i] = {p, n, kind, r0, r1, soft, shadow, {x, y, z}, rad, on != 0}; F.ns = imx(F.ns, i + 1); }
API void setOn(int i, int on) { F.sets[i].on = on; }
API void addTex(int i, int w, int h, u32 *px, int alpha) { Tex &t = F.tex[i]; if (t.w != w || t.h != h) for (int l = 0; l < 12; l++) t.px[l] = 0; int lv = 1; while (lv < 11 && (w >> lv) > 0 && (h >> lv) > 0) lv++; t.w = w; t.h = h; t.lv = lv; t.alpha = alpha; t.px[0] = px; mips(t.px, w, h, lv); }
API void setMat(int i, float r, float g, float b, int tex, int flags, float alpha, float cut, float er, float eg, float eb, float su, float sv, float far) { F.mats[i] = {{r, g, b}, tex, (u8)flags, alpha, cut, {er, eg, eb}, su, sv, far}; }
API Puff *puffs(int n) { F.np = imn(n, 4096); return F.puffs; }
API void setGeo(int i, const float *pos, const i8 *nrm, const float *uv, const u8 *col, const u32 *idx, int nv, int ni, float x, float y, float z, float r) { F.geos[i] = {pos, nrm, uv, col, idx, nv, ni, x, y, z, r}; }
API Obj *objects() { return F.objs; }
API void patch(int i, float x0, float z0, float x1, float z1, float step, int nx, int nz, float *h) { W.patch[i] = {x0, z0, x1, z1, step, nx, nz, h, 0}; }
API void patches(int n) { W.npatch = n; for (int l = 0; l < Terr::L; l++) F.terr.have[l] = false; for (int l = 0; l < 10; l++) for (int k = 0; k < Clip::NB * Clip::NB; k++) if (C.lv[l].ready[k] && !C.lv[l].want[k]) { float s = Clip::texel(l) * Clip::B, x = C.lv[l].kx[k] * s, z = C.lv[l].kz[k] * s; for (int p = 0; p < n; p++) if (x < W.patch[p].x1 && x + s > W.patch[p].x0 && z < W.patch[p].z1 && z + s > W.patch[p].z0) { C.lv[l].want[k] = 1; C.lv[l].nw++; break; } } }
API void shadows() { wantShade = true; }      // trees have come or gone
API void grade(float r, float g, float b, float warm, float night) { F.grade({r, g, b}, warm, night); }
API void grain(u8 *p) { F.grain.p = p; } API void leafy(int kind, int what) { F.kinds[kind].leafy = what; }
API u8 *pixels() { return F.out; } API float *nearness() { return F.iz; }   // one over the distance, 0 for the sky
API float heightAt(float x, float z) { return W.height(x, z); }
static f3 V(int i) { return {params[i], params[i + 1], params[i + 2]}; }
static float ang(f3 a, f3 b) { return acosf_(dot(a, b)) * 180 / PI; }
static f3 litSun = {0, -2, 0}, litC = {0, 0, 0}, skySun = {0, -2, 0};
// ---- a frame: call between pause() and resume()
static bool stalePano = false, hurry = false; static int held = 0;   // hurry: the hour has jumped, so the new light matters more than smooth motion for a moment
API int frame(int no) {
  const float *q = params; Cam K; K.e = V(0); K.r = V(3); K.u = V(6); K.f = V(9); K.F = q[12]; K.W = (int)q[13]; K.H = (int)q[14]; K.cx = K.W * 0.5f; K.cy = K.H * 0.5f; float t = q[15], dt = t - F.time; F.time = t; F.no = no;
  L.sun = V(16); L.sunC = V(19); L.up = V(22); L.down = V(25); L.expo = q[28]; f3 sun = V(29); P.nightK = q[32]; P.galP = V(160); P.galC = V(163); P.galK = q[166]; P.night0 = V(33); P.night1 = V(36); P.sunDisk = V(39); P.sunE = q[42]; F.fogD = q[43]; F.fogC = V(44) * L.expo; F.rayC = V(112) * L.expo; F.rayMax = q[115]; P.mist = q[116]; P.cshift = V(117); F.woodC = V(92); F.wood.w = q[95]; CL.rad = V(47); CL.a0 = V(50); CL.a1 = V(53); CL.ld = L.sun; CL.time += dt > 0 && dt < 1 ? dt : 0;
  for (int i = 0; i < 8; i++) { F.rings[i] = V(60 + i * 4); F.ringW[i] = q[63 + i * 4]; }
  F.lampOn = q[96] > 0 || q[102] > 0; F.fireC = V(96); F.fireP = V(99); F.torchC = V(102); F.torchP = V(105); F.torchD = V(108); F.glow = q[32]; F.snowRoof = W.season > 1 && K.e.y > 600; F.nlamp = 0; if (F.glow > 0.02f) for (int i = 0; i < 10; i++) if (q[123 + i * 4] > 0) { F.lampP[F.nlamp] = V(120 + i * 4); F.lampW[F.nlamp++] = q[123 + i * 4]; } F.lampOn |= F.nlamp > 0;
  F.cam = K; S.camR = 6360 + mx(K.e.y, 0) * 0.001f + 0.001f; bool jump = !up || q[57] > 0.5f; f3 d = K.e - P.eye[imx(P.cur, 0)]; float far = sqf(dot(d, d)); bool onIt = false; if (paStep >= 0) { f3 o = K.e - P.eye[paB]; onIt = dot(o, o) < 200 * 200; }
  if (far > 200 && !onIt) { jump = true; up = false; first1 = true; }   // somewhere else altogether: no picture until its ground is there
  C.centre(K.e.x, K.e.z); if (up) for (int l = 0; l < Terr::L; l++) F.terr.place(l, W, K.e, false);
  // the light has moved on: shade the hills afresh, then relight the ground bit by bit
  f3 dc = L.sunC - litC; if (ang(L.sun, litSun) > 0.35f || absf(dc.x) + absf(dc.y) + absf(dc.z) > 0.04f * (litC.x + litC.y + litC.z) + 0.004f) { float a0 = litC.x + litC.y + litC.z, a1 = L.sunC.x + L.sunC.y + L.sunC.z; bool big = up && (ang(L.sun, litSun) > 6 || mx(a0, a1) > 2 * mn(a0, a1) + 0.02f); hurry |= big; litSun = L.sun; litC = L.sunC; if (L.sunC.x + L.sunC.y > 1e-4f) TS.sweep(L.sun); C.spoil(Clip::LV - 1); wantPano = !hurry; stalePano = true; }
  if (stalePano && paStep < 0) { int ns = 0; for (int l = 5; l < Clip::LV; l++) ns += C.lv[l].ns; if (!ns) { stalePano = false; wantPano = true; } }
  if (hurry && !stalePano && !wantPano && paStep < 0) hurry = false; else if (hurry && up && ++held % 3) { F.time = t - dt; return 0; }   // the far view was drawn from ground still in the old light
  { f3 e = K.e - shAt; e.y = 0; if ((wantShade || dot(e, e) > 30 * 30 || ang(L.sun, shSun) > 1.2f) && !sh.on) { wantShade = false; TR.start(K.e, L.sun); sh.start(TR.jobs()); shAt = K.e; shSun = L.sun; } if (sh.over()) { sh.on = false; TR.cur = TR.nxt; C.spoil(9); } }
  if (paStep == 3 && pa[3].over()) { int nw = 0; for (int l = 5; l < Clip::LV; l++) nw += C.lv[l].nw; if (nw == 0 || up) { bool first = !up; P.cur = paB; mixT = first ? 1 : 0; paStep = -1; up = true; } }
  if ((jump && !onIt) || (paStep < 0 && mixT >= 1 && (wantPano || far > 5 || t - paTime > 20))) { wantPano = false; paTime = t; paB = P.cur == 0 ? 1 : 0; P.eye[paB] = K.e; P.expoAt[paB] = L.expo; lumAt[paB] = L.level() / L.expo; S.sun = sun; pa[0].start(Sky::SH / 4); pa[1].start(Sky::AZ / 4); pa[2].start((P.CW + 1) / 2); pa[3].start(P.W / 8); paStep = 0; }
  coarse = !up; if (!up) return 0;
  if (P.cur < 0) return 0; mixT = mn(1, mixT + mx(dt, 0.001f) * 2.2f); F.farMix = mixT * mixT * (3 - 2 * mixT); for (int b = 0; b < 2; b++) P.show[b] = sqf(L.level() / (P.expoAt[b] * lumAt[b])); C.expose(L.level());
  { TIME(11); F.begin(K); } { TIME(12); F.overcast(first1 || no == 0); first1 = false; } TH.begin(); F.gorge = false; for (int i = 0; i < W.npatch; i++) { const Patch &p = W.patch[i]; F.gorge |= K.e.x > p.x0 - 300 && K.e.x < p.x1 + 300 && K.e.z > p.z0 - 300 && K.e.z < p.z1 + 300; } run(8, 2); run(0, Terr::L); run(1, (no + 63) / 64); run(2, (F.ns + 31) / 32); { TIME(9); F.sortDraws(NT); } run(3, (F.nord + 255) / 256); { TIME(10); F.bins(); } run(4, F.nb); if (q[58] > 0.5f) { run(5, F.nb); run(6, F.nb); } F.sunGlare(dt); run(7, F.nb); return 1;
}
