#!/usr/bin/env python3
"""Townspeople: MakeHuman bodies shaped, skinned with photographed skin, dressed in fitted or generated clothes, rigged, atlased.
usage: folk.py MPFB2_DIR MH_ASSETS_DIR OUT_DIR WORK_DIR [only]   then: node tools/folk_pack.mjs WORK_DIR OUT_DIR NODE_MODULES"""
import sys, gzip, json, math, os, glob, numpy as np
from PIL import Image, ImageFilter
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter, distance_transform_edt
D, X, out, work = sys.argv[1:5]; AT = 1024
# ---- base body
V0, VT, FV, FT, FG = [], [], [], [], []; cur = None
for l in open(D+'/3dobjs/base.obj'):
    if l.startswith('v '): V0.append([float(x) for x in l.split()[1:4]])
    elif l.startswith('vt '): VT.append([float(x) for x in l.split()[1:3]])
    elif l.startswith('g '): cur = l.split()[1]
    elif l.startswith('f '):
        q = [x.split('/') for x in l.split()[1:]]
        for i in range(1, len(q)-1): FV.append([int(q[k][0])-1 for k in (0, i, i+1)]); FT.append([int(q[k][1])-1 if len(q[k]) > 1 and q[k][1] else 0 for k in (0, i, i+1)]); FG.append(cur)
V0 = np.array(V0); VT = np.array(VT); FV = np.array(FV); FT = np.array(FT); FG = np.array(FG); NV = len(V0); G = {k: FV[FG == k] for k in set(FG)}
def target(n):
    d = np.zeros((NV, 3)); a = np.array([[float(x) for x in l.split()] for l in gzip.open(f'{D}/targets/{n}.target.gz', 'rt') if l.strip() and l[0] != '#']).reshape(-1, 4); d[a[:, 0].astype(int)] = a[:, 1:]; return d
rig = json.load(open(D+'/rigs/standard/rig.game_engine.json')); names = list(rig); ix = {n: i for i, n in enumerate(names)}; NB = len(names); W = np.zeros((NV, NB))
for n, w in json.load(open(D+'/rigs/standard/weights.game_engine.json'))['weights'].items():
    if n in ix: a = np.array(w).reshape(-1, 2); W[a[:, 0].astype(int), ix[n]] = a[:, 1]
W[W.sum(1) < 1e-6, ix['spine_03']] = 1; W /= W.sum(1, keepdims=True)
groups = json.load(open(D+'/mesh_metadata/basemesh_vertex_groups.json')); order = []
def add_(n):
    if n in order: return
    if rig[n].get('parent'): add_(rig[n]['parent'])
    order.append(n)
for n in names: add_(n)
IO = np.array([order.index(n) for n in names]); norm = lambda a: a/np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)
def rot(ax, an): ax = norm(np.array(ax, float)); K = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]]); return np.eye(3)+math.sin(an)*K+(1-math.cos(an))*K@K
def aim(a, b): a, b = norm(a), norm(np.array(b, float)); c = np.cross(a, b); s = np.linalg.norm(c); return np.eye(3) if s < 1e-6 else rot(c, math.atan2(s, a@b))
def shape(sex, age, weight, kid, seed):
    v = V0.copy(); r = np.random.default_rng(seed)
    for a, k in (('african', .30), ('asian', .26), ('caucasian', .44)): v += k*(1-kid)*target(f'macrodetails/{a}-{sex}-{age}')+(kid*k*target(f'macrodetails/{a}-{sex}-child') if kid else 0)
    v += (1-kid)*target(f'macrodetails/universal-{sex}-{age}-averagemuscle-{weight}weight')+(kid*target(f'macrodetails/universal-{sex}-child-averagemuscle-averageweight') if kid else 0)
    for a in ('nose/nose-hump', 'nose/nose-greek', 'nose/nose-nostrils-width', 'nose/nose-flaring', 'chin/chin-width', 'chin/chin-height', 'chin/chin-prominent', 'chin/chin-bones', 'mouth/mouth-scale-horiz', 'mouth/mouth-upperlip-height', 'mouth/mouth-lowerlip-volume', 'mouth/mouth-cupidsbow'):
        k = r.uniform(-.55, .55)
        try: v += abs(k)*target(a+('-incr' if k > 0 else '-decr'))
        except FileNotFoundError: pass
    return v*.1
def joints(v):
    def j(e): s = groups[e['cube_name']]; return v[s[0][0]:s[0][1]+1].mean(0) if 'cube_name' in e else None
    H = {n: j(rig[n]['head']) if 'cube_name' in rig[n]['head'] else np.zeros(3) for n in names}; T = {n: j(rig[n]['tail']) if 'cube_name' in rig[n]['tail'] else H[n]+[0, .05, 0] for n in names}; return H, T
def vnorm(v, f):
    n = np.zeros_like(v); c = np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]])
    for i in range(3): np.add.at(n, f[:, i], c)
    return norm(n)
def smooth(v, f, it, k=.5):
    for _ in range(it):
        s = np.zeros_like(v); c = np.zeros(len(v))
        for a, b in ((0, 1), (1, 2), (2, 0)): np.add.at(s, f[:, a], v[f[:, b]]); np.add.at(s, f[:, b], v[f[:, a]]); np.add.at(c, f[:, a], 1); np.add.at(c, f[:, b], 1)
        v = v+(s/np.maximum(c, 1).reshape(-1, *[1]*(v.ndim-1))-v)*k
    return v
def sub(f, *arr):
    n = len(arr[0]); e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1); u, inv = np.unique(e, axis=0, return_inverse=True); x, y, z = inv.reshape(3, -1)+n; a, b, c = f.T
    return (np.concatenate([np.stack(t, 1) for t in ((a, x, z), (x, b, y), (z, y, c), (x, y, z))]), *[np.concatenate([q, q[u].mean(1)]) for q in arr])
def compact(f, *arr): u, i = np.unique(f, return_inverse=True); return (i.reshape(-1, 3), *[a[u] for a in arr])
def hang(v, o, d, ref, slack, taper, nb=40, cap=.045):
    t = (v-o)@d; r = v-o-np.outer(t, d); R = np.linalg.norm(r, axis=1); x = norm(np.cross(d, ref)); y = np.cross(d, x); a = np.arctan2(r@y, r@x); u = r/np.maximum(R, 1e-6)[:, None]; bins = ((a+np.pi)/(2*np.pi)*nb).astype(int) % nb; env = np.zeros(nb); last = np.full(nb, t.min()); R2 = R.copy()
    for i in np.argsort(t):
        b = bins[i]; e = max(env[(b+k) % nb]-taper*(t[i]-last[(b+k) % nb])-(.012*abs(k)) for k in (-1, 0, 1)); R2[i] = min(max(R[i]+slack, e), R[i]+slack+cap)
        if R2[i] >= env[b]-taper*(t[i]-last[b]): env[b] = R2[i]; last[b] = t[i]
    return o+np.outer(t, d)+u*R2[:, None]
def folds(v, seed, f=1.):
    r = np.random.default_rng(seed); s = np.zeros(len(v))
    for i in range(7): k = r.normal(size=3)*np.array([12, 4.5, 12])*f*r.uniform(.6, 1.7); s += np.abs(np.sin(v@k+r.uniform(0, 7)+1.4*np.sin(v@(r.normal(size=3)*6))))*r.uniform(.4, 1)
    return s/7*2-.9
# ---- textures
rgb = lambda p: np.asarray(Image.open(p).convert('RGBA')).astype(np.float32)/255
lin = lambda a: np.where(a <= .04045, a/12.92, ((a+.055)/1.055)**2.4); srgb = lambda a: np.where(a <= .0031308, a*12.92, 1.055*np.maximum(a, 1e-9)**(1/2.4)-.055)
def noise(h, w, s, r): return gaussian_filter(r.normal(size=(h, w)).astype(np.float32), s, mode='wrap')*s*2.5
def weave(h, w, r, amt=.05): y, x = np.mgrid[0:h, 0:w]; return 1+amt*(np.sin(x*2.1)*np.sin(y*2.1))+amt*.6*r.normal(size=(h, w))+noise(h, w, 22, r)*.04
def cloth(kind, w, h, seed):
    """Printed or woven cloth, w x h metres at 512 px a metre, rows from the hem up. Neutral where the wearer's dye multiplies it."""
    P = 420; r = np.random.default_rng(seed); H, W_ = int(h*P), int(w*P); a = np.ones((H, W_, 3), np.float32)*.82; y, x = np.mgrid[0:H, 0:W_]/P
    if kind == 'plain': pass
    elif kind == 'stripe': a *= np.where((x % .045) < .004, .62, 1)[..., None]
    elif kind == 'check': a *= (1-.24*((x % .06) < .010)-.24*((y % .06) < .010)-.10*((x % .06 > .03) & (x % .06 < .036)))[..., None]
    elif kind == 'buti':     # small sprigs on a half-drop repeat, and a woven border at the hem
        p = .085; row = np.floor(y/p); u = (x/p+.5*(row % 2)) % 1-.5; v = (y/p) % 1-.5; an = np.arctan2(v, u); rr = np.hypot(u, v); fl = rr < .17+.07*np.cos(5*an); a = np.where(fl[..., None], np.array([1.0, .86, .55], np.float32)*.96, a)
    elif kind == 'block':    # block-printed paisley-like rosettes in two sizes
        p = .11; row = np.floor(y/p); u = (x/p+.5*(row % 2)) % 1-.5; v = (y/p) % 1-.5; an = np.arctan2(v, u); rr = np.hypot(u, v); a = np.where(((rr < .30+.05*np.cos(8*an)) & (rr > .22+.05*np.cos(8*an)))[..., None], .42, a); a = np.where((rr < .10+.05*np.cos(4*an))[..., None], np.array([.95, .55, .35], np.float32), a); u2 = (u+1) % 1-.5; v2 = (v+1) % 1-.5; a = np.where((np.hypot(u2, v2) < .06)[..., None], .45, a)
    if kind == 'sprig': return cloth('buti', w, h+.10, seed)[:H]
    if kind in ('buti', 'border'):
        b = y < .085; z = (np.abs((x/.05) % 1-.5)*2 < (y/.085 % 1)*.9+.05); a = np.where(b[..., None], np.where(z[..., None], np.array([.98, .80, .40], np.float32), np.array([.50, .30, .16], np.float32)), a); a = np.where(((y > .085) & (y < .094))[..., None], np.array([.98, .82, .45], np.float32), a)
    a *= weave(H, W_, r)[..., None]; return np.dstack([np.clip(a, 0, 1), np.ones((H, W_), np.float32)])[::-1]
def island(uv, f, whole):
    if whole: return np.zeros(len(f), int)
    k = np.unique(np.round(uv, 5), axis=0, return_inverse=True)[1].reshape(-1); p = np.arange(k.max()+1)
    fk = k[f]
    for _ in range(400):
        m = p[fk].min(1); q = p.copy(); [np.minimum.at(q, fk[:, i], m) for i in range(3)]; q = q[q]
        if (q == p).all(): break
        p = q
    return np.unique(p[fk[:, 0]], return_inverse=True)[1]
# ---- one part: verts (v), faces, uv, weights, texture, kind
class Part:
    rtex = None
    def __init__(s, v, f, uv, w, tex, dens, kind, tint=0, alpha=False, whole=False, nrm=None, shade=None, rough=.8, sss=0., bump=1., imp=1.):
        s.v, s.f, s.uv, s.w, s.tex, s.dens, s.kind, s.tint, s.alpha, s.whole, s.nrm, s.rough, s.sss, s.bump, s.imp = v, f, uv, w, tex, dens, kind, tint, alpha, whole, nrm, rough, sss, bump, imp; s.shade = np.ones(len(v)) if shade is None else shade
def expand(v, f, ft, vt, *arr):   # one vertex per (position, uv) pair
    k = np.stack([f.ravel(), ft.ravel()], 1); u, i = np.unique(k, axis=0, return_inverse=True); return (v[u[:, 0]], i.reshape(-1, 3), vt[u[:, 1]], *[a[u[:, 0]] for a in arr])
def readobj(p):
    v, vt, f, ft = [], [], [], []
    for l in open(p, errors='ignore'):
        if l.startswith('v '): v.append([float(x) for x in l.split()[1:4]])
        elif l.startswith('vt '): vt.append([float(x) for x in l.split()[1:3]])
        elif l.startswith('f '):
            q = [x.split('/') for x in l.split()[1:]]
            for i in range(1, len(q)-1): f.append([int(q[k][0])-1 for k in (0, i, i+1)]); ft.append([int(q[k][1])-1 for k in (0, i, i+1)])
    return np.array(v), np.array(vt), np.array(f), np.array(ft)
def find(n): d = [p for p in glob.glob(f'{X}/*/*/{n}') if os.path.isdir(p)]; assert d, n; return d[0]
def fitted(v, name, tris=None):
    """A MakeClothes garment: each vertex hangs off three body vertices. Returns verts, faces, uv, weights, body verts it hides."""
    d = find(name); mc = glob.glob(d+'/*.mhclo')[0]; rows, dele, sc, mode = [], [], {}, None
    for l in open(mc, errors='ignore'):
        t = l.split()
        if not t or t[0][0] == '#': continue
        if t[0] in ('x_scale', 'y_scale', 'z_scale'): sc['xyz'.index(t[0][0])] = (int(t[1]), int(t[2]), float(t[3])); continue
        if t[0] in ('verts', 'weights'): mode = 'v' if t[0] == 'verts' else None; continue
        if t[0] == 'delete_verts': mode = 'd'; continue
        if mode == 'v' and (t[0].lstrip('-').isdigit()):
            q = [float(x) for x in t]; rows.append(q if len(q) >= 9 else [q[0], q[0], q[0], 1, 0, 0, 0, 0, 0])
        elif mode == 'd':
            i = 0
            while i < len(t):
                if i+2 < len(t) and t[i+1] == '-': dele += range(int(t[i]), int(t[i+2])+1); i += 3
                elif t[i].isdigit(): dele.append(int(t[i])); i += 1
                else: i += 1
    q = np.array([r[:9] for r in rows]); a = q[:, :3].astype(int); b = q[:, 3:6]; off = q[:, 6:9]*.1
    for i, (p, r, den) in sc.items(): off[:, i] *= abs(v[p, i]-v[r, i])*10/den
    ov, vt, f, ft = readobj(glob.glob(d+'/*.obj')[0]); cv = (v[a]*b[:, :, None]).sum(1)+off; cw = (W[a]*np.clip(b, 0, 1)[:, :, None]).sum(1); cw /= np.maximum(cw.sum(1, keepdims=True), 1e-9)
    cv, f, uv, cw = expand(cv, f, ft, vt, cw); return cv, f, uv, cw, set(dele), d
def tex(d, pat): p = [q for q in sorted(glob.glob(d+'/*.*')) if q.lower().endswith(('png', 'jpg', 'jpeg')) and pat(os.path.basename(q).lower())]; return rgb(p[0]) if p else None
def ltex(d): return tex(d, lambda n: not any(k in n for k in ('norm', 'bump', 'height', 'rough', '_ao', 'spec', 'thumb')))
def neutral(t, keep=.25):   # let the dye decide the colour, keep folds and seams
    m = t[..., 3] > .5; l = lin(t[..., :3])@np.array([.3, .59, .11]); L = l/np.maximum(np.percentile(l[m], 60), .02)*.62; c = lin(t[..., :3])*(L/np.maximum(l, 1e-3))[..., None]; r = c*keep+L[..., None]*(1-keep); return np.dstack([np.clip(srgb(r), 0, 1), t[..., 3]]).astype(np.float32)
wt = lambda pre: W[:, [i for i, n in enumerate(names) if any(n.startswith(p) for p in pre)]].sum(1)
W_ARM = wt(['upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky']); W_LEG = wt(['thigh', 'calf', 'foot', 'ball']); W_HAND = wt(['hand', 'thumb', 'index', 'middle', 'ring', 'pinky']); W_FOOT = wt(['foot', 'ball']); W_HEAD = wt(['head', 'neck'])
UP = np.array([0, 1., 0]); FWD = np.array([0, 0, 1.])
def atlas(parts, name, extra, hc=None, density=1.6):
    """Crop every texture to the islands in use, pack them into one square, and write the merged mesh."""
    boxes = []
    for pi, p in enumerate(parts):
        isl = island(p.uv, p.f, p.whole); p.isl = isl; th, tw = p.tex.shape[:2]
        fl = np.floor(p.uv.min(0)); p.uv = p.uv-fl*(p.uv.max(0)-fl > 1.001)*0
        for i in range(isl.max()+1):
            g = p.f[isl == i]; b0, b1 = p.uv[g].reshape(-1, 2).min(0), p.uv[g].reshape(-1, 2).max(0)
            if p.whole: s = p.whole/max((b1-b0)*[tw, th])*np.array([tw, th], float); size = (b1-b0)*s
            else:
                e1, e2 = p.v[g[:, 1]]-p.v[g[:, 0]], p.v[g[:, 2]]-p.v[g[:, 0]]; aw = np.linalg.norm(np.cross(e1, e2), axis=1).sum(); u1, u2 = p.uv[g[:, 1]]-p.uv[g[:, 0]], p.uv[g[:, 2]]-p.uv[g[:, 0]]; au = np.abs((u1*[tw, th])[:, 0]*(u2*[tw, th])[:, 1]-(u1*[tw, th])[:, 1]*(u2*[tw, th])[:, 0]).sum(); s = p.dens*math.sqrt(aw/max(au, 1e-9))*np.array([tw, th], float); size = (b1-b0)*s
            boxes.append([pi, i, b0, b1, size])
    def packit(k):
        o = sorted(range(len(boxes)), key=lambda i: -boxes[i][4][1]); sky = [(0, 0, AT)]; pos = {}
        for i in o:
            w_, h_ = [int(math.ceil(x*k))+6 for x in boxes[i][4]]; best = None
            if w_ > AT: return None
            for a in range(len(sky)):   # skyline
                x, yy, wd = sky[a]
                if x+w_ > AT: break
                y0, rem, b = 0, w_, a
                while rem > 0 and b < len(sky): y0 = max(y0, sky[b][1]); rem -= sky[b][2]; b += 1
                if y0+h_ <= AT and (best is None or y0+h_ < best[0]): best = (y0+h_, x, y0)
            if best is None: return None
            t_, x, y0 = best; pos[i] = (x, y0, w_, h_); ns = []
            for sx, sy, sw in sky:
                if sx+sw <= x or sx >= x+w_: ns.append((sx, sy, sw)); continue
                if sx < x: ns.append((sx, sy, x-sx))
                if sx+sw > x+w_: ns.append((x+w_, sy, sx+sw-x-w_))
            ns.append((x, t_, w_)); sky = sorted(ns)
        return pos
    k = density
    while (pos := packit(k)) is None: k *= .96
    A = np.zeros((AT, AT, 4), np.float32); A[..., :3] = .3; N = np.zeros((AT, AT, 4), np.float32); N[..., :3] = [.5, .5, .8]; mask = np.zeros((AT, AT), bool)
    for bi, (pi, i, b0, b1, size) in enumerate(boxes):
        p = parts[pi]; x, y0, w_, h_ = pos[bi]; sc = np.array([w_-6, h_-6])/np.maximum(b1-b0, 1e-6); th, tw = p.tex.shape[:2]; mg = 3/sc; r0, r1 = b0-mg, b1+mg   # source window
        def grab(t):
            th, tw = t.shape[:2]; xs = np.arange(int(np.floor(r0[0]*tw)), int(np.ceil(r1[0]*tw))+1) % tw; ys = np.arange(int(np.floor((1-r1[1])*th)), int(np.ceil((1-r0[1])*th))+1) % th; c = t[np.ix_(ys, xs)]; bx = ((r0[0]*tw)-np.floor(r0[0]*tw), (1-r1[1])*th-np.floor((1-r1[1])*th)); box = (bx[0], bx[1], min(bx[0]+(r1[0]-r0[0])*tw, c.shape[1]), min(bx[1]+(r1[1]-r0[1])*th, c.shape[0]))
            return np.dstack([np.asarray(Image.fromarray(c[..., j]).resize((w_, h_), Image.LANCZOS, box=box)) for j in range(c.shape[2])])
        t = grab(p.tex)
        if p.alpha: a = t[..., 3:4]; idx = distance_transform_edt(a[..., 0] < .5, return_distances=False, return_indices=True); t = np.dstack([t[..., :3][idx[0], idx[1]], a[..., 0]])
        else: t[..., 3] = 1
        A[y0:y0+h_, x:x+w_] = np.clip(t, 0, 1); l = t[..., :3].mean(-1); hgt = (l-gaussian_filter(l, 6))/max(l.mean(), .05); gx, gy = np.gradient(gaussian_filter(hgt, .7), axis=(1, 0)); st = p.bump*2.2; nx, ny = -gx*st, gy*st
        if p.rtex is not None: r = grab(p.rtex); rg = r[..., 0]; me = r[..., 1]
        else: rg, me = p.rough, p.sss
        if p.nrm is not None: g = grab(p.nrm)[..., :3]*2-1; nx, ny = nx*.3*(p.bump > 0)+g[..., 0], ny*.3*(p.bump > 0)+g[..., 1]
        n = np.dstack([np.clip(nx*.5+.5, 0, 1), np.clip(ny*.5+.5, 0, 1), np.broadcast_to(rg, l.shape)]);
        if p.kind == 'skin': n[..., 2] = np.clip(p.rough-(l-gaussian_filter(l, 20))*.8, .3, .7)
        N[y0:y0+h_, x:x+w_, :3] = n; N[y0:y0+h_, x:x+w_, 3] = me
        vs = np.unique(p.f[p.isl == i]); un = getattr(p, 'uv2', None)
        if un is None: p.uv2 = np.zeros_like(p.uv)
        p.uv2[vs] = np.stack([(x+3+(p.uv[vs, 0]-b0[0])*sc[0])/AT, (y0+3+(b1[1]-p.uv[vs, 1])*sc[1])/AT], 1)
        if hasattr(p, 'scalp') and p.scalp[vs].max() > .1:   # splat the scalp shadow per triangle
            from PIL import ImageDraw
            im = Image.new('F', (AT, AT)); dr = ImageDraw.Draw(im); g = p.f[p.isl == i]
            for t3 in g[p.scalp[g].max(1) > .02]: dr.polygon([tuple(p.uv2[a]*AT) for a in t3], fill=float(p.scalp[t3].mean()))
            s = gaussian_filter(np.asarray(im), 5)[..., None]; A[..., :3] = A[..., :3]*(1-s*.92)+hc*.8*s*.92
    P = {k_: [] for k_ in 'vnusbf'}; base = 0; info = []; ns = []
    for p in parts:
        n = getattr(p, 'n0', None); 
        if n is None:   # weld positions so uv seams do not show in the shading
            u_, inv = np.unique(np.round(p.v, 5), axis=0, return_inverse=True); inv = inv.reshape(-1); n = vnorm(p.v, p.f); s = np.zeros((len(u_), 3)); np.add.at(s, inv, n); n = norm(s)[inv]
        if p.kind == 'hair' and p.whole > 200: c = np.array(extra['joints'][order.index('head')])+[0, .06, .02]; n = norm(n*.35+norm(p.v-c))
        t = np.argsort(-p.w, 1)[:, :3]; ww = np.take_along_axis(p.w, t, 1); ww /= ww.sum(1, keepdims=True); info.append(dict(f0=int(sum(i['nf'] for i in info)), nf=len(p.f), alpha=p.alpha, tint=p.tint, imp=p.imp, kind=p.kind)); P['v'].append(np.hstack([p.v, n, p.uv2+[[p.tint, 0]], p.shade[:, None], (IO[t[:, 0]]+IO[t[:, 1]]*64+IO[t[:, 2]]*4096)[:, None], ww[:, :2]])); P['f'].append(p.f+base); base += len(p.v)
    os.makedirs(work, exist_ok=True); np.concatenate(P['v']).astype(np.float32).tofile(f'{work}/{name}.v'); np.concatenate(P['f']).astype(np.uint32).tofile(f'{work}/{name}.f')
    json.dump(dict(name=name, parts=info, **extra), open(f'{work}/{name}.json', 'w'))
    Image.fromarray((A*255).astype(np.uint8)).save(f'{work}/{name}_c.png'); Image.fromarray((np.clip(N, 0, 1)*255).astype(np.uint8)).save(f'{work}/{name}_n.png'); print(name, 'scale', round(k, 2), 'tris', sum(len(p.f) for p in parts), [(p.kind, len(p.f)) for p in parts], flush=True)
def build(name, sex='male', age='young', weight='average', kid=0., seed=1, skin='young_asian_male', tone=(156, 102, 74), hair=None, hairc=(26, 20, 18), wear=(), brow='eyebrow001', face=(), smile=0., nohair=0., untuck=False):
    v = shape(sex, age, weight, kid, seed)
    if smile: v = v+.1*smile*target('expression/units/caucasian/mouth-corner-puller') if os.path.exists(D+'/targets/expression/units/caucasian/mouth-corner-puller.target.gz') else v
    H, T = joints(v); dy = v[G['body']].min((0, 1))[1]; v = v-[0, dy, 0]; H = {k: a-[0, dy, 0] for k, a in H.items()}; T = {k: a-[0, dy, 0] for k, a in T.items()}
    parts = []; hide = set(); J = H; body = FV[FG == 'body']; bt = FT[FG == 'body']; bn = vnorm(v, body)
    tf = G['helper-tights']; tn = vnorm(v, tf); side = np.sign(v[:, 0]); cr = J['thigh_l'][1]-.02; kn = J['calf_l'][1]; ank = J['foot_l'][1]; ch = J['spine_03']; elbow, wrist, shx = J['lowerarm_l'][0], J['hand_l'][0], J['upperarm_l'][0]
    y, ax, arm = v[tf].mean(1)[:, 1], np.abs(v[tf].mean(1)[:, 0]), W_ARM[tf].mean(1)
    def garment(sel, disp): f, q, w, vv = compact(tf[sel], v+tn*disp, W, v); return sub(f, q, w, vv)
    def edges(f):
        e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); u, c = np.unique(np.sort(e, 1), axis=0, return_counts=True); return np.unique(u[c == 1])
    def cyl(q, o=None):   # metres round, metres up
        o = np.array([0, 0, ch[2]]) if o is None else o; r = q-o; a = np.arctan2(r[:, 0], r[:, 2]); return np.stack([a*.16, q[:, 1]], 1)
    def addcloth(q, f, w, pat, tint, seed, amp=.006, ff=1., imp=1., uv=None, dens=300, dark=.24):
        s = folds(q, seed, ff); q = q+vnorm(q, f)*(s*amp)[:, None]
        if uv is None:   # box-project by dominant side so nothing stretches; split faces at the seam
            n = np.abs(np.cross(q[f[:, 1]]-q[f[:, 0]], q[f[:, 2]]-q[f[:, 0]])); sgn = np.cross(q[f[:, 1]]-q[f[:, 0]], q[f[:, 2]]-q[f[:, 0]])[:, 2] > 0; k = np.stack([f.ravel(), np.repeat(sgn, 3)], 1); u_, i = np.unique(k, axis=0, return_inverse=True); f = i.reshape(-1, 3); q = q[u_[:, 0]]; w = w[u_[:, 0]]; s = s[u_[:, 0]]; uv = np.stack([np.where(u_[:, 1] == 1, q[:, 0], 1.6+q[:, 0])+np.abs(q[:, 2]-ch[2])*np.sign(q[:, 0])*.5, q[:, 1]-np.abs(q[:, 2]-ch[2])*.6*np.clip((np.abs(q[:, 0])-.10)/.10, 0, 1)*(q[:, 1] > J['pelvis'][1])], 1)
        lo = uv.min(0)-.01; sz = uv.max(0)-lo+.01; parts.append(Part(q, f, (uv-lo)/sz, w, cloth(pat, sz[0], sz[1], seed), dens, 'cloth', tint, shade=np.clip(1-dark*.5+dark*s, .5, 1.15), imp=imp, rough=.86))
    def torso(sleeve, hemy, pat, tint, slack=.012, neck=.0, cap=.05, taper=.12, deep=.0):
        sl = dict(short=shx+(elbow-shx)*.85, long=wrist-.012, half=elbow-.02, none=0)[sleeve]; ny = J['neck_01'][1]; c = v[tf].mean(1); nk = (c[:, 1] > ny-.010-deep*np.where(c[:, 2] > J['neck_01'][2], 1, .4)) & (np.abs(c[:, 0]) < .075+deep*.2)
        sel = (y > hemy) & ((arm < .4) | (ax < sl)) & (W_HEAD[tf].mean(1) < .5) & ~nk & (W_LEG[tf].mean(1)*(y < cr-.02) < 2); f, q, w, r0 = garment(sel, .007); aw = w[:, [i for i, n in enumerate(names) if n.startswith(('upperarm', 'lowerarm', 'hand'))]].sum(1); k = np.clip(aw*1.6-.3, 0, 1)
        t = hang(q, np.array([0, J['clavicle_l'][1], ch[2]]), -UP, FWD, slack, taper, cap=cap); res = t.copy()
        for s, cc in ((1, 'l'), (-1, 'r')):
            m = (aw > .02) & (np.sign(r0[:, 0]) == s); d = norm(J['lowerarm_'+cc]-J['upperarm_'+cc]); d2 = norm(J['hand_'+cc]-J['lowerarm_'+cc])
            if m.sum() < 9: continue
            a1 = hang(q[m], J['upperarm_'+cc]-d*.05, d, UP+FWD*.2, slack*.9, .10, 24, cap=.022 if slack > .006 else .002)
            if sl > elbow: a2 = hang(a1, J['lowerarm_'+cc]-d2*.02, d2, UP+FWD*.2, .004, .12, 24, cap=.014); kk = np.clip((np.abs(r0[m, 0])-elbow+.05)/.10, 0, 1)[:, None]; a1 = a1*(1-kk)+a2*kk
            res[m] = t[m]*(1-k[m][:, None])+a1*k[m][:, None]
        q = smooth(res, f, 3); b = edges(f); rest_ = r0[b]; bh = b[(np.abs(rest_[:, 1]-hemy) < .05) & (aw[b] < .3)]; q[bh, 1] = hemy
        for s, cc in ((1, 'l'), (-1, 'r')):   # cut sleeves square to the arm
            bs = b[(np.sign(rest_[:, 0]) == s) & (np.abs(np.abs(rest_[:, 0])-sl) < .05) & (aw[b] > .5)]
            if len(bs): d = norm(J['hand_'+cc]-J['lowerarm_'+cc] if sl > elbow else J['lowerarm_'+cc]-J['upperarm_'+cc]); t_ = q[bs]@d; q[bs] += np.outer(t_.max()-t_, d)
        bn_ = b[(rest_[:, 1] > ny-.20) & (aw[b] < .4)]; q0 = q.copy()
        for _ in range(6): q1 = smooth(q, f, 1); q[bn_] = q1[bn_]
        shell.append(q)
        hide.update(np.where((v[:, 1] > hemy+.02) & ((W_ARM < .4) | (np.abs(v[:, 0]) < sl-.03)) & (W_HEAD < .3) & (v[:, 1] < ny-.02-deep))[0]); addcloth(q, f, w, pat, tint, seed+3, .006 if slack > .006 else .002)
    def skirt(y0, y1, pat, tint, slack=.012, flare=.0, pleat=False, legs=.8):
        f, q = compact(G['helper-skirt'], v); lo = q[:, 1].min(); pel = J['pelvis']; top = max(q[:, 1].max(), pel[1]); 
        t = np.clip((top-q[:, 1])/(top-lo), 0, 1); q = q.copy(); q[:, 1] = top-t*(top-y1); f, q = sub(f, q); f, q = sub(f, q); q = hang(q, pel+[0, .12, 0], -UP, FWD, slack, .10, cap=.05); dn = np.clip((pel[1]-q[:, 1])/max(pel[1]-y1, .1), 0, 1); r = q-pel; r[:, 1] = 0; q = q+r*(flare*dn)[:, None]
        if pleat: fr = np.clip((q[:, 2]-pel[2])/.10, 0, 1); q[:, 2] += np.sin(q[:, 0]*(150-70*dn))*.012*fr*(.3+dn); q = q-r*(.10*dn*(1-dn))[:, None]
        q = smooth(q, f, 1)
        if shell and not pleat:   # meet the bodice at the waist without a step
            c = pel*[1, 0, 1]; z = shell[-1]; k_ = lambda a: np.stack([np.arctan2(a[:, 0]-c[0], a[:, 2]-c[2])*.18, a[:, 1]], 1); z = z[(z[:, 1] < y0+.08) & (z[:, 1] > y0-.12) & (np.abs(z[:, 0]) < .3)]; rz = np.hypot(z[:, 0]-c[0], z[:, 2]-c[2]); kd = cKDTree(k_(z)); rq = np.hypot(q[:, 0]-c[0], q[:, 2]-c[2]); g_ = rz[kd.query(np.stack([k_(q)[:, 0], np.clip(q[:, 1], y0-.03, 9)], 1), 4)[1]].mean(1)+.004; b_ = np.clip((q[:, 1]-(y0-.20))/.16, 0, 1); rn = rq*(1-b_)+g_*b_; q[:, [0, 2]] = c[[0, 2]]+(q[:, [0, 2]]-c[[0, 2]])*(rn/np.maximum(rq, 1e-6))[:, None]
        if under:
            u_ = np.concatenate(under); c = pel*[1, 0, 1]; nb = 48; ang = lambda a: ((np.arctan2(a[:, 0]-c[0], a[:, 2]-c[2])/(2*np.pi)+.5)*nb).astype(int) % nb; hy = lambda a: np.clip(((a[:, 1])/.03).astype(int), 0, 59); gr = np.zeros((nb, 60)); np.maximum.at(gr, (ang(u_), hy(u_)), np.hypot(u_[:, 0]-c[0], u_[:, 2]-c[2])); gr = np.maximum.reduce([np.roll(gr, a, 0) for a in (-1, 0, 1)]); gr = np.maximum(gr, np.maximum(np.roll(gr, 1, 1), np.roll(gr, -1, 1))); gr = gaussian_filter(gr, (1, .7), mode=('wrap', 'nearest')); rq = np.hypot(q[:, 0]-c[0], q[:, 2]-c[2]); need = gr[ang(q), hy(q)]+.010; q[:, [0, 2]] = c[[0, 2]]+(q[:, [0, 2]]-c[[0, 2]])*(np.maximum(need, rq)/np.maximum(rq, 1e-6))[:, None]; q = smooth(q, f, 2)
        keep = q[f].mean(1)[:, 1] < y0; f = f[keep]; f, q = compact(f, q); k = np.clip(q[:, 0]/.20+.5, 0, 1); dn = np.clip((pel[1]-.05-q[:, 1])/.35, 0, 1)*legs; low = np.clip((kn+.06-q[:, 1])/.16, 0, 1); w = np.zeros((len(q), NB))
        w[:, ix['pelvis']] = 1-dn
        for s, kk in (('l', k), ('r', 1-k)): w[:, ix['thigh_'+s]] = dn*kk*(1-low*.8); w[:, ix['calf_'+s]] = dn*kk*low*.8
        r = q-pel; uv = np.stack([np.arctan2(r[:, 0], r[:, 2])*.19, q[:, 1]], 1); fu = uv[f]; wrap = (fu[:, :, 0].max(1)-fu[:, :, 0].min(1)) > .5; k2 = np.stack([f.ravel(), (np.repeat(wrap, 3) & (uv[f.ravel(), 0] < 0)).astype(int)], 1); u_, i = np.unique(k2, axis=0, return_inverse=True); f = i.reshape(-1, 3); uv = uv[u_[:, 0]]+np.stack([u_[:, 1]*2*np.pi*.19, 0*u_[:, 1]], 1)
        hide.update(np.where((v[:, 1] < y0-.03) & (v[:, 1] > y1+.05) & (W_LEG > .3))[0]); addcloth(q[u_[:, 0]], f, w[u_[:, 0]], pat, tint, seed+7, .010, .6, uv=uv)
    def legs_(bottom, pat, tint, slack, top=None, cuff=.0):
        for s, c in ((1, 'l'), (-1, 'r')):
            sel = (y < (top or cr+.12)) & (y > bottom) & (v[tf].mean(1)[:, 0]*s > -.012) & (arm < .3); f, q, w, r0 = garment(sel, .006); d = norm(J['calf_'+c]-J['thigh_'+c]); d2 = norm(J['foot_'+c]-J['calf_'+c]); a1 = hang(q, J['thigh_'+c]+[0, .04, 0], d, FWD, slack, .2, cap=.03+slack); a2 = hang(a1, J['calf_'+c]-d2*.02, d2, FWD, slack*.9, .08-cuff, cap=.03+slack)
            k = np.clip((kn+.06-r0[:, 1])/.12, 0, 1)[:, None]; q = smooth(a1*(1-k)+a2*k, f, 2); under.append(q); addcloth(q, f, w, pat, tint, seed+5+s, .008)
        hide.update(np.where((v[:, 1] > bottom+.02) & (v[:, 1] < cr+.1) & (W_LEG > .3))[0])
    def drape(kind, pat, tint):
        allc = np.concatenate([p.v for p in parts]+[v[body[(W_ARM[body].mean(1) < .5) & (W_HEAD[body].mean(1) < .3)]].reshape(-1, 3)]); kd = cKDTree(allc); pel, s3, s1, sho, cl = J['pelvis'], J['spine_03'], J['spine_01'], J['upperarm_l'], J['clavicle_l']
        if kind == 'pallu': K = [pel+[-.17, .03, .04], pel+[-.09, .10, .15], s1+[.01, .10, .20], s3+[.07, .02, .19], (sho+cl)/2+[.0, .055, .03], s3+[.10, .0, -.17], s1+[.11, .0, -.20], pel+[.12, -.10, -.20], pel+[.13, -.38, -.17]]; wd = [.10, .16, .20, .17, .11, .17, .24, .30, .34]
        elif kind == 'scarf': K = [s1+[.12, -.02, .20], s3+[.11, -.03, .19], (sho+cl)/2+[-.01, .05, .03], s3+[.09, -.02, -.16], s1+[.10, -.06, -.19], pel+[.11, -.12, -.17]]; wd = [.13, .13, .09, .12, .16, .18]
        K = np.array(K); s = np.linspace(0, len(K)-1.001, 46); i = s.astype(int); fr = (s-i)[:, None]; g = lambda j: K[np.clip(j, 0, len(K)-1)]; cu = .5*(2*g(i)+(g(i+1)-g(i-1))*fr+(2*g(i-1)-5*g(i)+4*g(i+1)-g(i+2))*fr**2+(3*g(i)-g(i-1)-3*g(i+1)+g(i+2))*fr**3); wd = np.interp(s, np.arange(len(K)), wd); m = 17; u = np.linspace(-.5, .5, m); tn_ = norm(np.gradient(cu, axis=0)); c3 = np.array([0, 0, ch[2]])
        outw = norm((cu-c3)*[1, 0, 1]+[0, .02, 0]); outw = np.where((cu[:, 1] > sho[1]+.01)[:, None], UP, outw); ac = norm(np.cross(tn_, outw)); ac = norm(np.array([np.convolve(np.pad(ac[:, k], 3, 'edge'), np.ones(7)/7, 'valid') for k in range(3)]).T); q = (cu[:, None]+ac[:, None]*(u[None, :, None]*wd[:, None, None])).reshape(-1, 3); a, b = np.meshgrid(np.arange(45), np.arange(m-1), indexing='ij'); a = (a*m+b).ravel(); f = np.concatenate([np.stack([a, a+1, a+m+1], 1), np.stack([a, a+m+1, a+m], 1)])
        for it in range(14):
            dist, nn = kd.query(q, 6); pn = allc[nn].mean(1); od = norm((q-c3)*[1, .0, 1]+[0, .02, 0]); od = np.where((q[:, 1] > sho[1]-.01)[:, None], norm(od*.4+UP), od); dep = ((q-pn)*od).sum(1); q = q+od*np.clip(.015-dep, -.012 if it < 9 else 0, .06)[:, None]*.8; q = smooth(q, f, 1, .35)
        fold = np.sin(np.tile(u, 46)*2*np.pi*3.5+np.repeat(s, m)*.6); q = q+vnorm(q, f)*(np.abs(fold)*.011*np.interp(np.repeat(wd, m), [.1, .34], [1.1, .8]))[:, None]
        bodyi = np.where((W_ARM < .25) & (W_HEAD < .3) & (v[:, 1] > kn))[0]; kd2 = cKDTree(v[bodyi]); w = W[bodyi[kd2.query(q, 24)[1]]].mean(1); L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(cu, axis=0), axis=1))]); uv = np.stack([np.repeat(L, m), np.tile(u, 46)*.6+.3], 1); sh = .84+.2*np.abs(fold)
        q2 = q-vnorm(q, f)*.003; lo = np.array([-.01, -.01]); sz = np.array([L[-1]+.02, .62]); t = cloth(pat, sz[0], sz[1], seed+9)
        parts.append(Part(np.concatenate([q, q2]), np.concatenate([f, f[:, ::-1]+len(q)]), np.tile((uv-lo)/sz, (2, 1)), np.tile(w, (2, 1)), t, 260, 'cloth', tint, shade=np.tile(sh, 2), rough=.8))
    def cap_(tint):   # crocheted skull cap: the crown of the head lifted off
        n = bn; hd = J['head'][1]; top = v[body].max((0, 1))[1]; f = body[(v[body].min(1)[:, 1] > top-.080) & (W_HEAD[body].mean(1) > .9)]; f, q, w = compact(f, v+n*.013, W); f, q, w = sub(f, q, w); q = smooth(q, f, 3); b = edges(f); q[b, 1] = np.minimum(q[b, 1], np.median(q[b, 1])); q[b, 1] = np.median(q[b, 1]); addcloth(q, f, w, 'check', tint, seed+1, .0, dark=.05, imp=2)
    def hijab(tint):   # a scarf wound round head, neck and shoulders, leaving the face
        e = v[G['helper-l-eye']].mean((0, 1)); c = v[body].mean(1); yy, zz = c[:, 1], c[:, 2]; chin = J['head'][1]-.005; fr = ((zz > e[2]-.045) & (yy > chin-.028) & (yy < e[1]+.042) & (np.abs(c[:, 0]) < .060)); f = body[((W_HEAD[body].mean(1) > .02) | ((yy > J['neck_01'][1]-.09) & (W_ARM[body].mean(1) < .25))) & ~fr]
        f, q, w = compact(f, v+bn*.012, W); f, q, w = sub(f, q, w); q = smooth(q, f, 9); q = q+vnorm(q, f)*(.013+.012*np.clip((J['head'][1]+.02-q[:, 1])/.08, 0, 1))[:, None]; q = smooth(q, f, 2); hide.update(np.unique(body[(W_HEAD[body].mean(1) > .02) & ~fr & ((yy > e[1]+.050) | (zz < e[2]-.050) | (np.abs(c[:, 0]) > .064))])); addcloth(q, f, w, 'plain', tint, seed+2, .004, 1.4, dark=.3, imp=2.)
    shell = []; under = []
    for g in wear:
        k, a = g[0], g[1:]
        if k == 'fit':
            nm, tint = a[0], a[1]; opt = a[2] if len(a) > 2 else {}; q, f, uv, w, dl, d = fitted(v, nm); hide |= dl; t = ltex(d); n = tex(d, lambda s: 'norm' in s); aol = tex(d, lambda s: '_ao' in s)
            if aol is not None: t = t.copy(); im = Image.fromarray((aol[..., 0]*255).astype(np.uint8)).resize(t.shape[1::-1]); t[..., :3] *= (.35+.65*np.asarray(im)/255)[..., None]
            if tint or opt.get('grey'): t = neutral(t, opt.get('keep', .15))
            if opt.get('mul'): t = t.copy(); t[..., :3] *= np.array(opt['mul'], np.float32)
            parts.append(Part(q, f, uv, w, t, opt.get('dens', 330), 'cloth', tint, nrm=n, rough=opt.get('rough', .85), imp=opt.get('imp', 1.), bump=opt.get('bump', 1.2)))
        elif k == 'torso': torso(a[0], J['pelvis'][1]+.06+(a[1]-.82) if a[1] < .9 else J['pelvis'][1]+.10+(a[1]-.92)*v[body].max((0,1))[1]/1.7, *a[2:4], **(a[4] if len(a) > 4 else {}))
        elif k == 'skirt': skirt(a[0]*kn/.5 if a[0] else J['pelvis'][1]+.10, a[1]*kn/.5, *a[2:4], **(a[4] if len(a) > 4 else {}))
        elif k == 'legs': legs_(a[0]*kn/.5, *a[1:4], top=cr+.02)
        elif k == 'drape': drape(*a)
        elif k == 'cap': cap_(a[0])
        elif k == 'hijab': hijab(a[0])
    tops = [p for p in parts if p.tint == 1 and p.kind == 'cloth' and p.v[:, 1].max() > J['spine_03'][1]]
    if tops and untuck:
        c = J['pelvis']; ang = lambda a: ((np.arctan2(a[:, 0]-c[0], a[:, 2]-c[2])/(2*np.pi)+.5)*24).astype(int) % 24; t_ = tops[0].v; t_ = t_[np.abs(t_[:, 0]) < .24]; lowy = np.full(24, 9.); np.minimum.at(lowy, ang(t_), t_[:, 1])
        for p in parts:
            if p is tops[0] or p.v[:, 1].max() > J['spine_03'][1]: continue
            m = p.v[p.f].mean(1); p.f = p.f[m[:, 1] < lowy[ang(m)]+.035]; p.f, p.v, p.uv, p.w, p.shade = compact(p.f, p.v, p.uv, p.w, p.shade)
    # visible skin
    hidden = np.zeros(NV, bool); hidden[list(hide)] = True; vis = ~hidden[body].all(1); sf, st = body[vis], bt[vis]; sd = glob.glob(f'{X}/*/skins/{skin}/'); st_img = ltex(sd[0]); q, f, uv, w, hw, fw, hn = expand(v, sf, st, VT, W, W_HEAD, W_FOOT, bn)
    c = lin(st_img[..., :3]); m = (c.min(-1) > .01); fi = (uv[f[(hw[f].mean(1) > .9)]].mean(1)*np.array(st_img.shape[1::-1])).astype(int); smp = c[np.clip(st_img.shape[0]-1-fi[:, 1], 0, st_img.shape[0]-1), np.clip(fi[:, 0], 0, st_img.shape[1]-1)]; mean = np.median(smp, 0); goal = lin(np.array(tone)/255.); k = goal/mean; lum_ = c@np.array([.3, .6, .1]); ml = mean@np.array([.3, .6, .1]); c = c*k; hue = goal/(goal@np.array([.3, .6, .1])); c = c*.45+(c@np.array([.3, .6, .1]))[..., None]*hue*.55; c = c*(np.maximum(lum_/ml, .02)[..., None]**np.clip((mean.mean()/goal.mean()-1)*.10, -.15, .25)); si = np.dstack([np.clip(srgb(c), 0, 1), np.ones(c.shape[:2])]).astype(np.float32)
    for lab, sel, dens, imp in (('face', hw[f].mean(1) > .5, 1500, 3.2), ('hand', W_HAND is not None and (w[:, [i for i, n in enumerate(names) if n.startswith(('hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1)[f].mean(1) > .5), 760, 1.0), ('rest', None, 420, .7)):
        if lab == 'rest': sel = ~(hw[f].mean(1) > .5) & ~(w[:, [i for i, n in enumerate(names) if n.startswith(('hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1)[f].mean(1) > .5)
        if sel.sum(): ff, a, b, e = compact(f[sel], q, uv, w); parts.append(Part(a, ff, b, e, si, dens, 'skin', rough=.50, sss=1., bump=.8, imp=imp)); parts[-1].n0 = compact(f[sel], hn)[1]
    # eyes, brows, lashes, hair
    q, f, uv, w, _, d = fitted(v, 'low-poly'); parts.append(Part(q, f, uv, w, np.dstack([rgb(X+'/system/eyes/materials/brown_eye.png')[..., :3], np.ones(rgb(X+'/system/eyes/materials/brown_eye.png').shape[:2])]).astype(np.float32), 0, 'eye', whole=90, rough=.08, bump=0, imp=1.5))
    hc = np.array(hairc, np.float32)/255
    def dye(t, c): l = t[..., :3]@np.array([.3, .59, .11], np.float32); m = t[..., 3] > .4; l = l/max(np.percentile(l[m], 70), .02); return np.dstack([np.clip(l[..., None]*c, 0, 1), t[..., 3]]).astype(np.float32)
    for nm, px, col in ((brow, 110, hc*.8), ('eyelashes01', 80, hc*.4)): q, f, uv, w, _, d = fitted(v, nm); parts.append(Part(q, f, uv, w, dye(ltex(d), col), 0, 'hair', alpha=True, whole=px, rough=.7, imp=.8))
    for nm in face: q, f, uv, w, _, d = fitted(v, nm); parts.append(Part(q, f, uv, w, dye(ltex(d), hc), 0, 'hair', alpha=True, whole=180, rough=.7, imp=1.))
    if hair and nohair: q, f, uv, w, _, d = fitted(v, hair); f = f[q[f].mean(1)[:, 1] < T['head'][1]-nohair]; f, q, uv, w = compact(f, q, uv, w); parts.append(Part(q, f, uv, w, dye(ltex(d), hc*1.25), 0, 'hair', alpha=True, whole=400, rough=.72))
    elif hair: q, f, uv, w, _, d = fitted(v, hair); parts.append(Part(q, f, uv, w, dye(ltex(d), hc*1.25), 0, 'hair', alpha=True, whole=400, rough=.72, imp=1.3)); 
    if hair:   # scalp under the cards, painted onto the skin where hair grows
        hv = parts[-1].v; p = [p for p in parts if p.kind == 'skin'][0]; dd = cKDTree(hv).query(p.v)[0]; p.scalp = np.clip(1-(dd-.004)/.007, 0, 1)*(p.v[:, 1] > T['head'][1]-.16)*((p.v[:, 2] < J['head'][2]+.055) | (p.v[:, 1] > T['head'][1]-.075))
    atlas(parts, name, dict(h=float(v[body].max((0, 1))[1]), joints=[[float(x) for x in H[n]] for n in order]), hc)
def arm(skin, tone, dst):
    """The runner's own left arm, elbow to fingertips: subdivided, unposed into a frame (x to the thumb, y out of the palm, z along the fingers, wrist at 0), with a joint axis for every knuckle."""
    v = shape('male', 'young', 'average', 0., 5); H, T = joints(v); sel = FG == 'body'; f, ft = FV[sel], FT[sel]; keep = [n for n in names if n.endswith('_l') and any(k in n for k in ('hand', 'index', 'middle', 'ring', 'pinky', 'thumb', 'lowerarm', 'upperarm'))]
    e, w0, sh = H['lowerarm_l'], H['hand_l'], H['upperarm_l']; g = (W[:, [ix[n] for n in keep]].sum(1) > .9)[f].all(1) & ((((v-e)@norm(w0-e))[f] > -.06).all(1)); f, ft = f[g], ft[g]
    def loop(f, v):   # one round of Loop subdivision
        n = len(v); e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); o = np.concatenate([f[:, 2], f[:, 0], f[:, 1]]); u, inv, c = np.unique(np.sort(e, 1), axis=0, return_inverse=True, return_counts=True); inv = inv.reshape(-1); opp = np.zeros((len(u), 3)); np.add.at(opp, inv, v[o]); mid = np.where((c == 2)[:, None], (v[u[:, 0]]+v[u[:, 1]])*.375+opp*.125, (v[u[:, 0]]+v[u[:, 1]])*.5)
        s, d, bd = np.zeros_like(v), np.zeros(n), np.zeros(n, bool); bd[u[c == 1].ravel()] = True
        for a, b in ((0, 1), (1, 0)): np.add.at(s, u[:, a], v[u[:, b]]); np.add.at(d, u[:, a], 1)
        beta = np.where(d > 3, 3/(8*np.maximum(d, 1)), 3/16)[:, None]; ev = np.where(bd[:, None], v, v*(1-d[:, None]*beta)+s*beta); x, y, z = inv.reshape(3, -1)+n; a, b, c_ = f.T
        return np.concatenate([np.stack(t, 1) for t in ((a, x, z), (x, b, y), (z, y, c_), (x, y, z))]), np.concatenate([ev, mid])
    f, v_, w_ = compact(f, v, W); ft, uv = compact(ft, VT)
    for _ in range(2 if len(f) < 3000 else 1): f2, v_ = loop(f, v_); _f, w_ = sub(f, w_); assert (f2 == _f).all(); f = f2; ft, uv = sub(ft, uv)
    # frame
    z = norm(H['middle_01_l']-w0); x = H['index_01_l']-H['pinky_01_l']; x = norm(x-z*(x@z)); y = np.cross(z, x); R = np.stack([x, y, z]); v_ = (v_-w0)@R.T; at = lambda p: (np.array(p)-w0)@R.T; E = at(e)
    bones, axes = [], []
    for fi in ('index', 'middle', 'ring', 'pinky', 'thumb'):
        P = [at(H[f'{fi}_0{k}_l']) for k in (1, 2, 3)]+[at(T[f'{fi}_03_l'])]; to = np.array([0, 1., 0]) if fi != 'thumb' else norm(np.array([-.62, .78, .0]))
        A = [norm(np.cross(norm(P[k+1]-P[k]), to)) for k in range(3)]
        if fi == 'thumb': bones += P; axes += A+[A[-1]]
        else: bones += [P[0]*.25]+P[:3]; axes += [A[0]]+A
    slot = np.full(NB, 20); 
    for k, fi in enumerate(('index', 'middle', 'ring', 'pinky', 'thumb')):
        for j in (1, 2, 3): slot[ix[f'{fi}_0{j}_l']] = k*4+(j-1 if fi == 'thumb' else j)
    n = vnorm(v_, f); q, uv = f, uv; pair, inv = np.unique(np.stack([f.ravel(), ft.ravel()], 1), axis=0, return_inverse=True); F = inv.reshape(-1, 3); P_, N_, W_, U = v_[pair[:, 0]], n[pair[:, 0]], w_[pair[:, 0]], uv[pair[:, 1]]
    ws = np.zeros((len(P_), 21))
    for k in range(NB): ws[:, slot[k]] += W_[:, k]
    lin = lambda c: np.where(c < .04045, c/12.92, ((c+.055)/1.055)**2.4); srgb = lambda c: np.where(c < .0031308, c*12.92, 1.055*np.maximum(c, 1e-9)**(1/2.4)-.055)
    # two pictures, hand and forearm: the photograph gives the colour, the shape gives the creases, nails and tape it is too coarse to show
    im = Image.open(skin).convert('RGB'); tw, th = im.size; isl = island(U, F, False); hz = [P_[np.unique(F[isl == i])][:, 2].max() for i in range(isl.max()+1)]; U2 = np.zeros_like(U); fing = [[bones[k*4+j] for j in ((1, 2, 3) if k < 4 else (0, 1, 2))]+[at(T[f'{n_}_03_l'])] for k, n_ in enumerate(('index', 'middle', 'ring', 'pinky', 'thumb'))]
    fw = np.stack([ws[:, k*4:k*4+4].sum(1) for k in range(5)], 1); attr = np.hstack([np.ones((len(P_), 1)), P_, N_, fw])
    for page in (0, 1):
        g = np.isin(isl, [i for i in range(len(hz)) if (hz[i] < .1) == bool(page)]); vs = np.unique(F[g]); lo, hi = U[vs].min(0)*[tw, th], U[vs].max(0)*[tw, th]; k = (AT-16)/(hi-lo).max(); src = (lo[0]-8/k, th-hi[1]-8/k, lo[0]+(AT-8)/k, th-hi[1]+(AT-8)/k); c = np.asarray(im.crop((int(src[0])-4, int(src[1])-4, int(src[2])+6, int(src[3])+6)).resize((AT, AT), Image.BICUBIC, box=(src[0]-int(src[0])+4, src[1]-int(src[1])+4, src[2]-int(src[0])+4, src[3]-int(src[1])+4))).astype(np.float32)/255
        U2[vs] = np.stack([(U[vs, 0]*tw-lo[0])*k+8, (hi[1]-U[vs, 1]*th)*k+8], 1)/AT+[page, 0]; M = np.zeros((AT, AT, attr.shape[1]), np.float32)
        for t in F[g]:
            p = (U2[t]-[page, 0])*AT; l_, h_ = np.maximum(np.floor(p.min(0)).astype(int)-1, 0), np.minimum(np.ceil(p.max(0)).astype(int)+2, AT)
            X_, Y_ = np.meshgrid(np.arange(l_[0], h_[0])+.5, np.arange(l_[1], h_[1])+.5); d = (p[1, 1]-p[2, 1])*(p[0, 0]-p[2, 0])+(p[2, 0]-p[1, 0])*(p[0, 1]-p[2, 1])
            if abs(d) < 1e-9: continue
            l0 = ((p[1, 1]-p[2, 1])*(X_-p[2, 0])+(p[2, 0]-p[1, 0])*(Y_-p[2, 1]))/d; l1 = ((p[2, 1]-p[0, 1])*(X_-p[2, 0])+(p[0, 0]-p[2, 0])*(Y_-p[2, 1]))/d; l2 = 1-l0-l1; ok = (l0 > -.1) & (l1 > -.1) & (l2 > -.1); M[l_[1]:h_[1], l_[0]:h_[0]][ok] = (l0[..., None]*attr[t[0]]+l1[..., None]*attr[t[1]]+l2[..., None]*attr[t[2]])[ok]
        on = M[..., 0] > .5; Q, Nq = M[..., 1:4], M[..., 4:7]; r = np.random.default_rng(3+page); nz = lambda s: gaussian_filter(r.normal(size=(AT, AT)).astype(np.float32), s)*s*3.5; mm = .001; ny = Nq[..., 1]
        c = lin(c); back = on & (ny < -.2); mean = np.median(c[back], 0); goal = lin(np.array(tone)/255.); lw = np.array([.3, .6, .1]); L = c@lw; c = c*(goal/mean)*.55+(L/(mean@lw))[..., None]*goal*.45
        palm = gaussian_filter(np.clip((ny-.0)/.5, 0, 1)*on, 6)[..., None]*(1 if page == 0 else .5); c = c*(1-palm)+c*np.array([1.62, 1.66, 1.75])*palm
        H_ = np.zeros((AT, AT), np.float32); dark = np.zeros_like(H_); red = np.zeros_like(H_); nail = np.zeros_like(H_); tape = np.zeros_like(H_); wob = nz(9)
        for k in range(5):
            f_ = np.clip((M[..., 7+k]-.5)*3, 0, 1); ps = fing[k]
            for j in (1, 2):
                if k == 4 and j == 1: j_ = 1
                d_ = norm(ps[j+1]-ps[j-1]); s_ = (Q-ps[j])@d_/mm+wob*.45; dorsal = np.clip(-ny*2, 0, 1); w_ = f_*np.exp(-(s_/9)**4)
                red += w_*dorsal*np.exp(-(s_/5.5)**2)
                for o_, a_ in ((-5.2, .5), (-3.3, .8), (-1.5, 1.), (.4, .9), (2.2, .8), (4.3, .45)): q_ = a_*np.exp(-((s_-o_-wob*.3*np.sign(o_))/.42)**2)*w_*dorsal; H_ -= q_*.9; dark += q_*.35
                for o_, a_ in ((-.9, 1.), (1.3, .75)): q_ = a_*np.exp(-((s_-o_)/.45)**2)*f_*np.clip(ny*2, 0, 1); H_ -= q_*1.1; dark += q_*.5
                H_ += w_*dorsal*np.exp(-(s_/4.5)**2)*.9
            d_ = ps[3]-ps[2]; ln = np.linalg.norm(d_); d_ = d_/ln; s_ = (Q-ps[2])@d_/ln; nd = norm(np.cross(d_, axes[k*4+(3 if k < 4 else 2)])); nd = nd*np.sign(nd[1]+1e-9)*-1 if k < 4 else nd; ac = np.cross(d_, nd); x_ = (Q-ps[2])@ac; hw_ = np.percentile(np.abs(x_[(f_ > .9) & (s_ > .3)]), 97) if ((f_ > .9) & (s_ > .3)).any() else .008; up = (Nq@nd) if k < 4 else np.abs(Nq@nd)*np.sign(-(Nq@norm(np.array([-.62, .78, 0])))+1e-9)
            e_ = ((x_/(hw_*.80))**4+((s_-.80)/.40)**4); inn = np.clip((1-e_)*4, 0, 1)*np.clip((up-.18)*6, 0, 1)*(f_ > .5); nail = np.maximum(nail, inn)
        nail = gaussian_filter(nail, .8); rim = np.clip(gaussian_filter(nail, 3)-nail, 0, 1); 
        if page == 0:   # the lines a palm reader wants
            for pl, wd in (([(.040, .078), (.022, .070), (.006, .046), (.004, .018), (.010, .004)], .75), ([(.041, .078), (.016, .066), (-.010, .056), (-.028, .044)], .6), ([(-.036, .066), (-.014, .074), (.006, .082), (.016, .094)], .65)):
                dd = np.full((AT, AT), 9.); X3, Z3 = Q[..., 0]+wob*.0004, Q[..., 2]
                for (xa, za), (xb, zb) in zip(pl, pl[1:]): tt = np.clip(((X3-xa)*(xb-xa)+(Z3-za)*(zb-za))/((xb-xa)**2+(zb-za)**2), 0, 1); dd = np.minimum(dd, np.hypot(X3-xa-(xb-xa)*tt, Z3-za-(zb-za)*tt))
                q_ = np.exp(-(dd/mm/wd)**2)*np.clip(ny*2, 0, 1)*on; H_ -= q_*1.3; dark += q_*.55
            for k in range(4):   # tendons fan out over the back
                a_, b_ = np.array([.004-.006*k, 0, .02]), fing[k][0]; d_ = norm(b_-a_); q_ = Q-a_; dd = np.linalg.norm(q_-(q_@d_)[..., None]*d_, axis=-1)*np.where(np.abs(Nq@d_) < .6, 1, 2); xx = np.hypot(q_[..., 0]-(q_@d_)*d_[0], 0); H_ += np.exp(-(xx/.0022)**2)*np.clip(-ny*1.6, 0, 1)*np.clip((q_@d_)/.02, 0, 1)*np.clip((.075-(q_@d_))/.02, 0, 1)*1.6
        for (xa, xb, wv, sd) in ((.012, .020, .010, 1.), (-.018, -.006, .012, 2.5), (.0, .004, .016, 4.)):   # and veins cross them
            vx = xa+(xb-xa)*np.clip((Q[..., 2]+.25)/.3, 0, 1)+wv*np.sin(Q[..., 2]*24+sd); q_ = np.exp(-((Q[..., 0]-vx)/.0019)**2)*np.clip(-ny*1.6, 0, 1)*np.clip((.072-Q[..., 2])/.02, 0, 1)*on; H_ += q_*1.0; dark += q_*.05
        # two turns of grubby cotton tape where the string bites
        d_ = fing[0][2]-fing[0][1]; tp = (Q-fing[0][1])@d_/(d_@d_)+wob*.012; tape = np.clip((tp-.12)/.02, 0, 1)*np.clip((.86-tp)/.02, 0, 1)*(M[..., 7] > .5); wrap = (tp*2.6+Q[..., 0]*14) % 1; ed = np.exp(-((wrap-.5)/.045)**2); tc = np.array([.60, .55, .46])*(1-.30*ed)[..., None]*(1+.07*nz(1.4)+.10*nz(9))[..., None]*(1-.40*np.exp(-((tp-.5)/.05)**2))[..., None]
        cell = np.minimum(np.abs(nz(1.5)), 1.2)*.55+np.abs(nz(2.6))*.35; cell = (cell-gaussian_filter(cell, 6))*on; H_ += cell*.55*(1-nail)*np.where(on, 1, 0)
        c = c*(1-.55*np.clip(dark, 0, 1))[..., None]*(1+.035*nz(2)+.05*nz(16)+.10*cell)[..., None]; c = c*(1+np.array([.10, -.10, -.13])*np.clip(red, 0, 1)[..., None]*.8)
        c = c*(1-nail[..., None]*.8)+(goal*np.array([1.75, 1.72, 1.85])*(1+.04*nz(12))[..., None])*nail[..., None]*.8; c = c*(1-.35*np.clip(rim*2.4, 0, 1))[..., None]; c = c*(1-tape[..., None])+tc*tape[..., None]
        d = distance_transform_edt(~on, return_distances=False, return_indices=True); c = c[d[0], d[1]]; tape = tape[d[0], d[1]]; H_ = H_[d[0], d[1]]*(1-nail)*(1-tape)+nail*1.1+tape*(1.8-ed*.8+.25*np.sin(Q[..., 0]*4200)*.4)
        gx, gy = np.gradient(gaussian_filter(H_, .6), axis=(1, 0)); st = .95; Nn = np.dstack([np.clip(-gx*st*.5+.5, 0, 1), np.clip(gy*st*.5+.5, 0, 1), np.clip(.47-H_*.02+.05*nz(5)*.5-nail*.20+tape*.45, .22, .95), (1-tape)*(1-nail*.4)])
        Image.fromarray((np.dstack([np.clip(srgb(c), 0, 1), np.ones((AT, AT))])*255).astype(np.uint8)).save(dst+f'{page}_c.png'); Image.fromarray((np.clip(Nn, 0, 1)*255).astype(np.uint8)).save(dst+f'{page}_n.png')
    U = U2
    t = np.argsort(-ws, 1)[:, :3]; ww = np.take_along_axis(ws, t, 1); ww /= ww.sum(1, keepdims=True); up = np.clip(((P_-E)@norm(-E))/.02*.5+.5, 0, 1)
    with open(out+'/hand.bin', 'wb') as o_: np.array([len(P_), F.size], np.uint32).tofile(o_); np.concatenate([np.ravel(bones), np.ravel(axes), E]).astype(np.float32).tofile(o_); np.hstack([P_, N_, U, t, ww]).astype(np.float32).tofile(o_); F.astype(np.uint32).tofile(o_)
    print('arm', len(P_), 'verts', len(F), 'tris, forearm', round(float(np.linalg.norm(E)), 3), 'hand', round(float(P_[:, 2].max()), 3))
TS, POLO, BD, BOHO = 'toigo_basic_tucked_t-shirt', 'namuhekam_male_polo_shirt', 'elvs_male_shirt_untucked_bd1', 'elvs_male_boho_top1'; TR, JN, SH, SANDAL = 'elvs_male_trouser', 'punkduck_male_classic_jeans', 'elvs_male_trouser_short_1', 'elvs_male_flip_flop_sandals1'
sandal = ('fit', SANDAL, 0, dict(dens=150, mul=(.45, .33, .26), imp=.12)); jeans = ('fit', JN, 0, dict(mul=(.62, .66, .78))); pant = ('fit', TR, 2, {}); MU, BE = 'rehmanpolanski_moustache_viking', 'wdg_scruffy_beard'
FIG = dict(
  m_shirt=dict(seed=3, skin='middleage_asian_male', tone=(148, 96, 68), hair='short02', brow='eyebrow004', face=(MU,), wear=(('fit', BD, 1, {}), pant, sandal), untuck=True),
  m_polo=dict(seed=5, skin='young_asian_male', tone=(164, 110, 80), hair='short04', brow='eyebrow006', wear=(('fit', POLO, 1, {}), jeans, sandal), untuck=True),
  m_tee=dict(seed=8, skin='young_african_male', tone=(116, 72, 50), hair='short04', brow='eyebrow002', face=(MU,), wear=(('fit', TS, 1, {}), jeans, sandal)),
  m_kurta=dict(seed=11, skin='middleage_caucasian_male', tone=(156, 102, 74), hair='short04', brow='eyebrow007', face=(BE,), wear=(('legs', .11, 'plain', 2, .012), ('torso', 'long', .82, 'plain', 1, dict(slack=.004, cap=.03, taper=.22)), ('skirt', None, .44, 'plain', 1, dict(slack=.008)), ('cap', 0), sandal), nohair=.045),
  m_old=dict(seed=14, age='old', skin='old_asian_male', tone=(132, 86, 62), hair='short04', hairc=(150, 146, 140), brow='eyebrow010', face=(MU, BE), wear=(('skirt', None, .10, 'check', 2, dict(slack=.014)), ('fit', BD, 1, {}), sandal)),
  w_sari=dict(sex='female', seed=21, weight='max', skin='middleage_asian_female', tone=(156, 102, 74), hair='rehmanpolanski_hair_bun_brown', brow='eyebrow008', wear=(('torso', 'short', .98, 'plain', 3, dict(slack=.003, cap=.0, taper=.9, deep=.06)), ('skirt', None, .03, 'buti', 1, dict(pleat=True)), ('drape', 'pallu', 'buti', 1), sandal)),
  w_sari2=dict(sex='female', seed=24, skin='cutoff3d_indian_female_skin', tone=(138, 88, 63), hair='rehmanpolanski_hair_bun_brown', brow='eyebrow009', wear=(('torso', 'half', .98, 'plain', 3, dict(slack=.003, cap=.0, taper=.9, deep=.06)), ('skirt', None, .03, 'border', 1, dict(pleat=True)), ('drape', 'pallu', 'border', 1), sandal)),
  w_kameez=dict(sex='female', seed=27, skin='young_asian_female', tone=(158, 106, 78), hair='ponytail01', brow='eyebrow011', wear=(('legs', .11, 'plain', 2, .016), ('torso', 'half', .82, 'block', 1, dict(slack=.008, deep=.03)), ('skirt', None, .47, 'block', 1, dict(slack=.014)), ('drape', 'scarf', 'plain', 2), sandal)),
  w_kameez2=dict(sex='female', seed=31, weight='max', skin='old_asian_female', tone=(144, 95, 69), hair='braid01', brow='eyebrow012', wear=(('legs', .11, 'plain', 2, .020), ('torso', 'long', .82, 'sprig', 1, dict(slack=.010, deep=.02)), ('skirt', None, .42, 'buti', 1, dict(slack=.018)), ('drape', 'scarf', 'plain', 2), sandal)),
  w_abaya=dict(sex='female', seed=36, skin='middleage_caucasian_female', tone=(160, 110, 82), brow='eyebrow010', wear=(('torso', 'long', .82, 'plain', 1, dict(slack=.012)), ('skirt', None, .04, 'plain', 1, dict(slack=.022, flare=.10)), ('hijab', 1), sandal)),
  b_tee=dict(kid=.62, seed=41, skin='young_african_male', tone=(128, 80, 56), hair='short01', brow='eyebrow002', wear=(('fit', TS, 1, {}), ('fit', SH, 2, dict(imp=.7)))),
  b_shirt=dict(kid=.55, seed=44, skin='young_asian_male', tone=(150, 99, 71), hair='short04', brow='eyebrow006', wear=(('fit', POLO, 1, {}), ('fit', SH, 2, dict(imp=.7))), untuck=True),
  g_frock=dict(sex='female', kid=.60, seed=47, skin='young_asian_female', tone=(146, 95, 69), hair='elvs_double_mh_braid', brow='eyebrow011', wear=(('legs', .13, 'plain', 2, .010), ('torso', 'half', .82, 'block', 1, dict(slack=.008, deep=.01)), ('skirt', None, .55, 'block', 1, dict(slack=.014)))),
)
if __name__ == '__main__':
    if not sys.argv[5:] or 'arm' in sys.argv[5:]: arm(glob.glob(X+'/*/skins/young_asian_male/*diffuse*.png')[0], (142, 92, 66), work+'/arm')
    only = [n for n in sys.argv[5:] if n != 'arm'] or ([] if sys.argv[5:] else list(FIG)); from multiprocessing import get_context
    def one(n):
        import traceback
        try: build(n, **FIG[n])
        except Exception: traceback.print_exc(); print('FAILED', n)
    with get_context('fork').Pool(4) as p: p.map(one, only, 1)
    json.dump(dict(figures=list(FIG), bones=order, parent=[order.index(rig[n]['parent']) if rig[n].get('parent') else -1 for n in order]), open(work+'/rig.json', 'w'))
