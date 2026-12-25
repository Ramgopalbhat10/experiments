#!/usr/bin/env python3
"""Townspeople: MakeHuman bodies shaped, skinned with photographed skin, dressed in fitted or generated clothes, rigged, atlased.
usage: folk.py MPFB2_DIR MH_ASSETS_DIR OUT_DIR WORK_DIR [only]   then: node tools/folk_pack.mjs WORK_DIR OUT_DIR NODE_MODULES"""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gzip, json, math, os, glob, numpy as np
from PIL import Image, ImageFilter
from scipy.spatial import cKDTree
from attire import *
from scipy.ndimage import gaussian_filter, distance_transform_edt
D, X, out, work = sys.argv[1:5]; AT = 1024; DRAPE = os.environ.get('BPY_PYTHON')   # a python with bpy installed: clothes get simulated folds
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
LOOK = dict(   # what every face here shares, before anyone's own features
  both={'eyes/{}-eye-scale-incr': .30, 'eyes/{}-eye-height2-incr': .35, 'eyes/{}-eye-epicanthus-out': .5, 'eyes/{}-eye-bag-incr': .22, 'eyes/{}-eye-eyefold-convex': .25, 'mouth/mouth-upperlip-volume-incr': .35, 'mouth/mouth-lowerlip-volume-incr': .40, 'mouth/mouth-lowerlip-height-incr': .20, 'nose/nose-nostrils-width-incr': .30, 'nose/nose-volume-incr': .25, 'nose/nose-width2-incr': .20, 'nose/nose-point-down': .15, '{}cheek-volume': 0},
  male={'nose/nose-scale-vert-incr': .15, 'nose/nose-hump-incr': .30, 'chin/chin-bones-incr': .15, 'head/head-rectangular': .20, 'mouth/mouth-laugh-lines-in': .35, 'torso/measure-waist-circ-incr': .40, 'torso/torso-vshape-decr': .55, 'torso/torso-muscle-pectoral-decr': .4, 'torso/measure-shoulder-dist-decr': .15},
  female={'head/head-oval': .40, 'chin/chin-bones-decr': .45, 'chin/chin-width-decr': .20, 'cheek/{}-cheek-volume-incr': .35, 'mouth/mouth-cupidsbow-incr': .25, 'nose/nose-scale-horiz-decr': .10, 'eyes/{}-eye-corner2-up': .15, 'torso/measure-waist-circ-incr': .25})
def shape(sex, age, weight, kid, seed, face_=None):
    v = V0.copy(); r = np.random.default_rng(seed); face_ = face_ or {}
    for a, k in (('african', .30), ('asian', .10), ('caucasian', .60)): v += k*(1-kid)*target(f'macrodetails/{a}-{sex}-{age}')+(kid*k*target(f'macrodetails/{a}-{sex}-child') if kid else 0)
    v += (1-kid)*target(f'macrodetails/universal-{sex}-{age}-averagemuscle-{weight}weight')+(kid*target(f'macrodetails/universal-{sex}-child-averagemuscle-averageweight') if kid else 0)
    T_ = {}
    for d in (LOOK['both'], {} if kid else LOOK[sex], face_):
        for k, x in d.items(): T_[k] = x
    for a in ('nose/nose-hump', 'nose/nose-scale-horiz', 'nose/nose-flaring', 'chin/chin-width', 'chin/chin-height', 'chin/chin-prominent', 'mouth/mouth-scale-horiz', 'mouth/mouth-trans-{}', 'forehead/forehead-scale-vert'):
        k = r.uniform(-.38, .38)*(.5 if kid else 1); n = a.format('up' if k > 0 else 'down') if '{}' in a else a+('-incr' if k > 0 else '-decr'); T_[n] = T_.get(n, 0)+abs(k)
    for n, k in T_.items():
        for sd in (('l', 'r') if '{}' in n else ('',)):
            try: v += k*(.5 if kid and n.startswith('torso') else 1)*target(n.format(sd))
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
PEOPLE = 'things' not in os.path.basename(sys.argv[0])
def cloth(kind, w, h, seed):
    """Printed or woven cloth, w x h metres at 512 px a metre, rows from the hem up. Neutral where the wearer's dye multiplies it."""
    P = 420; r = np.random.default_rng(seed); H, W_ = int(h*P), int(w*P); a = np.ones((H, W_, 3), np.float32)*.82; y, x = np.mgrid[0:H, 0:W_]/P
    if kind == 'plain': pass
    elif kind == 'stripe': a *= np.where((x % .045) < .004, .62, 1)[..., None]
    elif kind == 'check':    # shirting: a broad pale band, a narrow dark one beside it and a hairline between, both ways
        g = lambda q: .13*((q % .034) < .0095)+.20*(((q-.0125) % .034) < .0022)+.10*(((q-.0245) % .034) < .0011); a *= (1-g(x)-g(y))[..., None]*np.where((((x % .034) < .0095) ^ ((y % .034) < .0095))[..., None], np.array([.97, .99, 1.03], np.float32), 1)
    elif kind == 'buti':     # small sprigs on a half-drop repeat, and a woven border at the hem
        p = .085; row = np.floor(y/p); u = (x/p+.5*(row % 2)) % 1-.5; v = (y/p) % 1-.5; an = np.arctan2(v, u); rr = np.hypot(u, v); fl = rr < .17+.07*np.cos(5*an); a = np.where(fl[..., None], np.array([1.0, .86, .55], np.float32)*.96, a)
    elif kind == 'block':    # block-printed paisley-like rosettes in two sizes
        p = .11; row = np.floor(y/p); u = (x/p+.5*(row % 2)) % 1-.5; v = (y/p) % 1-.5; an = np.arctan2(v, u); rr = np.hypot(u, v); a = np.where(((rr < .30+.05*np.cos(8*an)) & (rr > .22+.05*np.cos(8*an)))[..., None], .42, a); a = np.where((rr < .10+.05*np.cos(4*an))[..., None], np.array([.95, .55, .35], np.float32), a); u2 = (u+1) % 1-.5; v2 = (v+1) % 1-.5; a = np.where((np.hypot(u2, v2) < .06)[..., None], .45, a)
    if kind == 'sprig': return cloth('buti', w, h+.10, seed)[:H]
    if kind in ('buti', 'border'):
        b = y < .070; z = (np.abs((x/.018) % 1-.5)*2 < np.clip((y-.030)/.040, 0, 1)*.95) ^ (y < .030) ^ (np.abs(y-.016) < .004); a = np.where(b[..., None], np.where(z[..., None], np.array([.98, .80, .40], np.float32), np.array([.50, .30, .16], np.float32)), a); a = np.where(((y > .074) & (y < .080))[..., None], np.array([.98, .82, .45], np.float32), a)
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
                e1, e2 = p.v[g[:, 1]]-p.v[g[:, 0]], p.v[g[:, 2]]-p.v[g[:, 0]]; aw = np.linalg.norm(np.cross(e1, e2), axis=1).sum(); u1, u2 = p.uv[g[:, 1]]-p.uv[g[:, 0]], p.uv[g[:, 2]]-p.uv[g[:, 0]]; au = np.abs((u1*[tw, th])[:, 0]*(u2*[tw, th])[:, 1]-(u1*[tw, th])[:, 1]*(u2*[tw, th])[:, 0]).sum(); s = p.dens*math.sqrt(aw/max(au, 1e-9))*np.array([tw, th], float); size = (b1-b0)*s; size = size*min(1, 1.6*p.dens*np.ptp(p.v[g].reshape(-1, 3), axis=0).max()/max(size.max(), 1e-9))
            boxes.append([pi, i, b0, b1, size])
    def packit(k):
        o = sorted(range(len(boxes)), key=lambda i: -boxes[i][4][1]); sky = [(0, 0, AT)]; pos = {}
        for i in o:
            w_, h_ = [max(1, int(math.ceil(x*k)))+6 for x in boxes[i][4]]; best = None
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
    A = np.zeros((AT, AT, 4), np.float32); A[..., :3] = .3; N = np.zeros((AT, AT, 4), np.float32); N[...] = [.5, .5, .8, .5]; mask = np.zeros((AT, AT), bool)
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
        else: rg, me = p.rough, p.sss if p.kind == 'thing' or not PEOPLE else .5+.5*p.sss   # people: skin above the middle, metal below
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
        n = getattr(p, "n0", None)
        if n is None:   # weld positions so uv seams do not show in the shading
            u_, inv = np.unique(np.round(p.v, 5), axis=0, return_inverse=True); inv = inv.reshape(-1); n = vnorm(p.v, p.f); s = np.zeros((len(u_), 3)); np.add.at(s, inv, n); n = norm(s)[inv]
        if p.kind == 'hair' and p.whole > 200: c = np.array(extra['joints'][order.index('head')])+[0, .06, .02]; n = norm(n*.35+norm(p.v-c))
        t = np.argsort(-p.w, 1)[:, :3]; ww = np.take_along_axis(p.w, t, 1); ww /= ww.sum(1, keepdims=True); info.append(dict(f0=int(sum(i['nf'] for i in info)), nf=len(p.f), alpha=p.alpha, tint=p.tint, imp=p.imp, kind=p.kind)); P['v'].append(np.hstack([p.v, n, p.uv2+[[p.tint, 0]], p.shade[:, None], (IO[t[:, 0]]+IO[t[:, 1]]*64+IO[t[:, 2]]*4096)[:, None], ww[:, :2]])); P['f'].append(p.f+base); base += len(p.v)
    os.makedirs(work, exist_ok=True); np.concatenate(P['v']).astype(np.float32).tofile(f'{work}/{name}.v'); np.concatenate(P['f']).astype(np.uint32).tofile(f'{work}/{name}.f')
    json.dump(dict(name=name, parts=info, **extra), open(f'{work}/{name}.json', 'w'))
    import skirt; skirt.mark(work, name, order)
    Image.fromarray((A*255).astype(np.uint8)).save(f'{work}/{name}_c.png'); Image.fromarray((np.clip(N, 0, 1)*255).astype(np.uint8)).save(f'{work}/{name}_n.png'); print(name, 'scale', round(k, 2), 'tris', sum(len(p.f) for p in parts), [(p.kind, len(p.f)) for p in parts], flush=True)
def relax(parts, J):
    """Nobody holds their fingers out straight: close every hand a little, more towards the little finger."""
    for c in 'lr':
        mid = J['middle_01_'+c]-J['hand_'+c]; across = J['index_01_'+c]-J['pinky_01_'+c]; pal = norm(np.cross(mid, across)); pal = pal if pal[1] < 0 else -pal; chain = {}
        for fi, (n, a) in enumerate(dict(thumb=(4, 12, 16), index=(16, 26, 18), middle=(21, 32, 22), ring=(26, 36, 24), pinky=(30, 38, 26)).items()):
            M = np.eye(4)
            for k in (1, 2, 3):
                b = f'{n}_0{k}_{c}'; e = f'{n}_0{k+1}_{c}'; d = norm((J[e] if e in J else J[b]*2-J[f'{n}_0{k-1}_{c}'])-J[b]); axis = np.cross(d, pal if n != 'thumb' else norm(pal*.6-norm(across)*.8)); m = np.eye(4); m[:3, :3] = rot(axis, math.radians(a[k-1])); m[:3, 3] = J[b]-m[:3, :3]@J[b]; M = M@m; chain[ix[b]] = M
        for p in parts:
            cols = list(chain); wf = p.w[:, cols].sum(1); i = np.where(wf > .01)[0]
            if not len(i): continue
            mats_ = np.stack([chain[k] for k in cols]); A = np.einsum('vb,bij->vij', p.w[i][:, cols], mats_)+(1-wf[i])[:, None, None]*np.eye(4); p.v[i] = np.einsum('vij,vj->vi', A[:, :3, :3], p.v[i])+A[:, :3, 3]
            if getattr(p, 'n0', None) is not None: p.n0 = np.array(p.n0); p.n0[i] = norm(np.einsum('vij,vj->vi', A[:, :3, :3], p.n0[i]))
def build(name, sex='male', age='young', weight='average', kid=0., seed=1, skin='young_asian_male', tone=(156, 102, 74), hair=None, hairc=(17, 14, 13), wear=(), brow='eyebrow001', face=(), smile=0., nohair=0., untuck=False, look=None, beard=0., stache=0., stubble=.5, kohl=0., bindi=None, lips=None, plaits=0, gajra=False, gold=(), bald=0.):
    v = shape(sex, age, weight, kid, seed, look)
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
        s = folds(q, seed, ff); q = q if nextdrape[0] else q+vnorm(q, f)*(s*amp)[:, None]
        if uv is None:   # box-project by dominant side so nothing stretches; split faces at the seam
            q_ = smooth(q, f, 10); sgn = np.cross(q_[f[:, 1]]-q_[f[:, 0]], q_[f[:, 2]]-q_[f[:, 0]])[:, 2] > 0; k = np.stack([f.ravel(), np.repeat(sgn, 3)], 1); u_, i = np.unique(k, axis=0, return_inverse=True); f = i.reshape(-1, 3); q = q[u_[:, 0]]; w = w[u_[:, 0]]; s = s[u_[:, 0]]; zd_ = np.abs(q[:, 2]-ch[2]); D_ = np.percentile(zd_, 97); ax_ = np.abs(q[:, 0]); uv = np.stack([np.where(u_[:, 1] == 1, 0, 1.9)+q[:, 0]+np.sign(q[:, 0])*np.maximum(D_-zd_, 0)*.6*np.clip(ax_/.09, 0, 1)**1.5, q[:, 1]-zd_*.6*np.clip((ax_-.10)/.10, 0, 1)*np.clip((q[:, 1]-J['pelvis'][1]-.06)/.24, 0, 1)], 1)
        lo = uv.min(0)-.01; sz = uv.max(0)-lo+.01; drp = nextdrape[0]; nextdrape[0] = None; parts.append(Part(q, f, (uv-lo)/sz, w, cloth(pat, sz[0], sz[1], seed), dens, 'cloth', tint, shade=np.ones(len(q)) if drp else np.clip(1-dark*.5+dark*s, .5, 1.15), imp=imp, rough=.86)); parts[-1].drape = drp; parts[-1].uvlo, parts[-1].uvsz = lo, sz; return parts[-1]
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
        hide.update(np.where((v[:, 1] > hemy+.02) & ((W_ARM < .4) | (np.abs(v[:, 0]) < sl-.03)) & (W_HEAD < .3) & (v[:, 1] < ny-.02-deep))[0]); nextdrape[0] = dict(name='torso', pin=lambda a: np.maximum(ramp(a[:, 1], ny-.035-deep*.6, ny-.02-deep*.6), ramp(-a[:, 1], -hemy-.012, -hemy)*(1 if any(g[0] == 'skirt' for g in wear) else 0)), grow=.055 if slack > .003 else .012, bend=.25, below=worn('legs')); addcloth(q, f, w, pat, tint, seed+3, .006 if slack > .006 else .002)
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
        hide.update(np.where((v[:, 1] < y0-.03) & (v[:, 1] > y1+.05) & (W_LEG > .3))[0]); nextdrape[0] = dict(name='skirt', pin=lambda a: ramp(a[:, 1], y0-.045, y0-.015), grow=.03 if pleat else .045, bend=.5 if pleat else .3, below=worn('legs'), limit=.25, self=int(pleat)); addcloth(q[u_[:, 0]], f, w[u_[:, 0]], pat, tint, seed+7, .010, .6, uv=uv)
    def legs_(bottom, pat, tint, slack, top=None, cuff=.0):
        for s, c in ((1, 'l'), (-1, 'r')):
            sel = (y < (top or cr+.12)) & (y > bottom) & (v[tf].mean(1)[:, 0]*s > -.012) & (arm < .3); f, q, w, r0 = garment(sel, .006); d = norm(J['calf_'+c]-J['thigh_'+c]); d2 = norm(J['foot_'+c]-J['calf_'+c]); a1 = hang(q, J['thigh_'+c]+[0, .04, 0], d, FWD, slack, .2, cap=.03+slack); a2 = hang(a1, J['calf_'+c]-d2*.02, d2, FWD, slack*.9, .08-cuff, cap=.03+slack)
            k = np.clip((kn+.06-r0[:, 1])/.12, 0, 1)[:, None]; q = smooth(a1*(1-k)+a2*k, f, 2); under.append(q); tp_ = q[:, 1].max(); nextdrape[0] = dict(name='legs', pin=lambda a, tp_=tp_: ramp(a[:, 1], tp_-.05, tp_-.02), grow=.06, bend=.25); addcloth(q, f, w, pat, tint, seed+5+s, .008)
        hide.update(np.where((v[:, 1] > bottom+.02) & (v[:, 1] < cr+.1) & (W_LEG > .3))[0])
    def drape(kind, pat, tint):
        allc = np.concatenate([p.v for p in parts]+[v[body[(W_ARM[body].mean(1) < .5) & (W_HEAD[body].mean(1) < .3)]].reshape(-1, 3)]); kd = cKDTree(allc); pel, s3, s1, sho, cl = J['pelvis'], J['spine_03'], J['spine_01'], J['upperarm_l'], J['clavicle_l']
        if kind == 'pallu': K = [pel+[-.17, .03, .04], pel+[-.09, .10, .15], s1+[.01, .10, .20], s3+[.07, .02, .19], (sho+cl)/2+[.0, .055, .03], s3+[.10, .0, -.17], s1+[.11, .0, -.20], pel+[.12, -.10, -.20], pel+[.13, -.38, -.17]]; wd = [.10, .16, .20, .17, .11, .17, .24, .30, .34]
        elif kind == 'scarf': K = [s1+[.12, -.02, .20], s3+[.11, -.03, .19], (sho+cl)/2+[-.01, .05, .03], s3+[.09, -.02, -.16], s1+[.10, -.06, -.19], pel+[.11, -.12, -.17]]; wd = [.13, .13, .09, .12, .16, .18]
        elif kind == 'gamcha': K = [s1+[.13, .02, .17], s3+[.13, -.03, .17], sho+[-.045, .065, .02], s3+[.12, -.02, -.15], s1+[.12, .0, -.17]]; wd = [.17, .16, .13, .16, .17]
        K = np.array(K); s = np.linspace(0, len(K)-1.001, 46); i = s.astype(int); fr = (s-i)[:, None]; g = lambda j: K[np.clip(j, 0, len(K)-1)]; cu = .5*(2*g(i)+(g(i+1)-g(i-1))*fr+(2*g(i-1)-5*g(i)+4*g(i+1)-g(i+2))*fr**2+(3*g(i)-g(i-1)-3*g(i+1)+g(i+2))*fr**3); wd = np.interp(s, np.arange(len(K)), wd); m = 17; u = np.linspace(-.5, .5, m); tn_ = norm(np.gradient(cu, axis=0)); c3 = np.array([0, 0, ch[2]])
        outw = norm((cu-c3)*[1, 0, 1]+[0, .02, 0]); outw = np.where((cu[:, 1] > sho[1]+.01)[:, None], UP, outw); ac = norm(np.cross(tn_, outw)); ac = norm(np.array([np.convolve(np.pad(ac[:, k], 3, 'edge'), np.ones(7)/7, 'valid') for k in range(3)]).T); q = (cu[:, None]+ac[:, None]*(u[None, :, None]*wd[:, None, None])).reshape(-1, 3); a, b = np.meshgrid(np.arange(45), np.arange(m-1), indexing='ij'); a = (a*m+b).ravel(); f = np.concatenate([np.stack([a, a+1, a+m+1], 1), np.stack([a, a+m+1, a+m], 1)])
        for it in range(14):
            dist, nn = kd.query(q, 6); pn = allc[nn].mean(1); od = norm((q-c3)*[1, .0, 1]+[0, .02, 0]); od = np.where((q[:, 1] > sho[1]-.01)[:, None], norm(od*.4+UP), od); dep = ((q-pn)*od).sum(1); q = q+od*np.clip(.015-dep, -.012 if it < 9 else 0, .06)[:, None]*.8; q = smooth(q, f, 1, .35)
        fold = np.sin(np.tile(u, 46)*2*np.pi*3.5+np.repeat(s, m)*.6); q = q+vnorm(q, f)*(np.abs(fold)*.011*np.interp(np.repeat(wd, m), [.1, .34], [1.1, .8]))[:, None]
        bodyi = np.where((W_ARM < .25) & (W_HEAD < .3) & (v[:, 1] > kn))[0]; kd2 = cKDTree(v[bodyi]); w = W[bodyi[kd2.query(q, 24)[1]]].mean(1); L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(cu, axis=0), axis=1))]); uv = np.stack([np.repeat(L, m), np.tile(u, 46)*.6+.3], 1); sh = .84+.2*np.abs(fold)
        q2 = q-vnorm(q, f)*.003; lo = np.array([-.01, -.01]); sz = np.array([L[-1]+.02, .62]); t = cloth(pat, sz[0], sz[1], seed+9)
        parts.append(Part(np.concatenate([q, q2]), np.concatenate([f, f[:, ::-1]+len(q)]), np.tile((uv-lo)/sz, (2, 1)), np.tile(w, (2, 1)), t, 260, 'cloth', tint, shade=np.ones(len(q)*2), rough=.8)); sy = sho[1]+.02; parts[-1].drape = dict(name='drape', twin=1, pin=lambda a: np.maximum(ramp(a[:, 1], sy-.03, sy), (np.linalg.norm(a-K[0], axis=1) < .10)*1.), grow=.02, bend=.3, mass=.2, below=worn('shirt', 'skirt', 'legs'), limit=.3)
    envp = np.concatenate([v[tf].reshape(-1, 3)[W_ARM[tf].reshape(-1) < .25], v[body].reshape(-1, 3)[(W_ARM[body].reshape(-1) < .25) & (W_HEAD[body].reshape(-1) < .3)]]); env_ = Envelope(envp, J['pelvis']*[1, 0, 1]); nkj = J['neck_01']; bb_ = v[np.unique(body)]; bw_ = W[np.unique(body)]; torso_ = bw_[:, [i for i, n in enumerate(names) if n.startswith(('upperarm', 'lowerarm', 'hand', 'head', 'neck', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1) < .25; kdb = cKDTree(bb_[torso_])
    def fallw(q, wide=.20):   # weights for cloth that hangs from the hips: body's own above the crotch, then shared between the legs
        w = bw_[torso_][kdb.query(q, 12)[1]].mean(1); k = np.clip(q[:, 0]/wide+.5, 0, 1); k = k*k*(3-2*k); pel = J['pelvis']; dn = np.clip((pel[1]-.05-q[:, 1])/.35, 0, 1)*.8; low = np.clip((kn+.06-q[:, 1])/.16, 0, 1); u = np.zeros_like(w); u[:, ix['pelvis']] = 1-dn
        for s_, kk in (('l', k), ('r', 1-k)): u[:, ix['thigh_'+s_]] = dn*kk*(1-low*.8); u[:, ix['calf_'+s_]] = dn*kk*low*.8
        t = np.clip((pel[1]+.10-q[:, 1])/.14, 0, 1)[:, None]; w = w*(1-t)+u*t; return w/w.sum(1, keepdims=True)
    def sew(sleeve='short', hem=.86, collar='shirt', pat='plain', tint=1, slack=.016, slit=0., flare=0., grow=.05, bend=.25, placket=1., fit=.10, neck=(.075, .05, .02), pocket=False, imp=1.2, dens=330, acc=None, clip_=None):
        """One garment cut whole: tights lifted off the body, cut at neck, cuffs and waist, then carried down to the hem in a single piece."""
        hy = hem*kn/.5 if hem < .8 else J['pelvis'][1]+(hem-.86); waist = max(J['spine_01'][1]+.01, hy); env_ = Envelope(np.concatenate([envp, *under]), J['pelvis']*[1, 0, 1]); cm = v[tf].mean(1); sel = (cm[:, 1] > waist-.06) & (cm[:, 1] < nkj[1]+.09); f, q, w, r0 = garment(sel, .005); f, q, w, r0 = sub(f, q, w, r0)
        sgn = np.sign(r0[:, 0]); shl = {1: J['upperarm_l'], -1: J['upperarm_r']}; el_ = {1: J['lowerarm_l'], -1: J['lowerarm_r']}; wr = {1: J['hand_l'], -1: J['hand_r']}; aw = w[:, [i for i, n in enumerate(names) if n.startswith(('upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1); val = np.full(len(q), 9.)
        for sg in (1, -1):
            m = (sgn == sg) & (aw > .3); d1, d2 = norm(el_[sg]-shl[sg]), norm(wr[sg]-el_[sg]); l1, l2 = np.linalg.norm(el_[sg]-shl[sg]), np.linalg.norm(wr[sg]-el_[sg]); s1, s2 = (r0[m]-shl[sg])@d1, (r0[m]-el_[sg])@d2
            val[m] = dict(none=.025-s1, short=l1*.80-s1, half=l1*.93-s1, roll=.055-s2, long=l2-.012-s2, three=l2*.55-s2)[sleeve]
        if collar in ('shirt', 'band'): ncut = nkj[1]+.022-(r0[:, 2]-nkj[2])*.55-r0[:, 1]
        else: wd, df, db = neck; fr = np.clip((r0[:, 2]-nkj[2]+.035)/.07, 0, 1); fr = fr*fr*(3-2*fr); top = nkj[1]+.012; dep = df*fr+db*(1-fr)+.012; e_ = np.where(r0[:, 1] > top, np.abs(r0[:, 0])/wd, np.hypot(r0[:, 0]/wd, (top-r0[:, 1])/dep) if collar != 'square' else ((r0[:, 0]/wd)**4+((top-r0[:, 1])/dep)**4)**.25); ncut = (e_-1)*.05;
        f, q, w, r0, aw, ncut = clip(f, val, q, w, r0, aw, ncut); f, q, w, r0, aw = clip(f, ncut, q, w, r0, aw); f, q, w, r0, aw = clip(f, r0[:, 1]-waist, q, w, r0, aw)
        k = np.clip(aw*1.6-.3, 0, 1); t = hang(q, np.array([0, J['clavicle_l'][1], ch[2]]), -UP, FWD, slack, fit, cap=.05); res = t.copy(); lo_ = r0[:, 1] < waist+.002
        for sg, cc in ((1, 'l'), (-1, 'r')):
            m = (aw > .02) & (np.sign(r0[:, 0]) == sg)
            if m.sum() < 9: continue
            d1, d2 = norm(el_[sg]-shl[sg]), norm(wr[sg]-el_[sg]); a1 = hang(q[m], shl[sg]-d1*.05, d1, UP+FWD*.2, slack*.9, .10, 24, cap=.020 if slack > .006 else .002)
            if sleeve in ('long', 'three', 'roll'): a2 = hang(a1, el_[sg]-d2*.02, d2, UP+FWD*.2, .005 if sleeve != 'roll' else .008, .10, 24, cap=.014); kk = np.clip(((r0[m]-el_[sg])@d2+.05)/.10, 0, 1)[:, None]; a1 = a1*(1-kk)+a2*kk
            res[m] = t[m]*(1-k[m][:, None])+a1*k[m][:, None]
        q = smooth(res, f, 2); b = edges(f); q0 = q.copy(); q[b] = q0[b]; q[lo_, 1] = waist
        L = loops(f); wl = max((l for l in L if np.abs(r0[l, 1]-waist).max() < .004), key=len); nl = max((l for l in L if r0[l, 1].min() > nkj[1]-.35 and aw[l].max() < .7 and np.abs(r0[l, 0].mean()) < .02), key=lambda l: r0[l, 1].mean()); 
        for l in L:   # hemmed edges run smooth
            if l is wl or len(l) < 8: continue
            e_ = q[l].copy(); o_e = e_.copy()
            for _ in range(10): e_ = (np.roll(e_, 1, 0)+2*e_+np.roll(e_, -1, 0))/4
            kd_ = cKDTree(q[l]); d_, n_l = kd_.query(q); q = q+(e_-o_e)[n_l]*np.clip(1-d_/.02, 0, 1)[:, None]
        nd_ = np.clip(1-cKDTree(q[nl]).query(q)[0]/.05, 0, 1)[:, None]; q = q*(1-nd_)+(r0+(q-r0)*.25)*nd_; V_, F_, W2 = [q], [f], [w]; o_ = len(q); hard = [np.zeros(len(q))]
        if hy < waist-.02:
            R = rows(q[wl], env_, hy, slack*.8, flare, relax=fit); ed_ = {tuple(e) for e in np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]).tolist()}; g = sheet(R, flip=(int(wl[0]), int(wl[1])) not in ed_); idx = np.concatenate([wl, np.arange(len(wl)*(len(R)-1))+o_]); g = idx[g]
            if slit: a_ = np.arctan2(q[wl, 0]-env_.c[0], q[wl, 2]-env_.c[2]); y_ = R[..., 1]; nw = len(wl); ro_ = np.repeat(np.arange(len(R)-1), 2*nw); co_ = np.tile(np.arange(nw), 2*(len(R)-1)); bad = np.isin(co_, [np.abs(a_-np.pi/2).argmin(), np.abs(a_+np.pi/2).argmin()]) & (y_[ro_, co_] < slit*kn/.5); g = g[~bad]
            q2 = R[1:].reshape(-1, 3); V_.append(q2); F_.append(g); W2.append(fallw(q2)); hard.append(np.zeros(len(q2))); o_ += len(q2)
        if collar in ('shirt', 'band'):
            c_ = q[nl].mean(0); a_ = np.arctan2(q[nl][:, 0]-c_[0], q[nl][:, 2]-c_[2]); o2 = np.argsort(a_); l_ = nl[o2]; A_ = a_[o2]; base_ = q[l_]; out = norm(np.stack([np.sin(A_), 0*A_, np.cos(A_)], 1)); hgt = .026 if collar == 'band' else .021; cl_ = np.clip(1-(np.abs(A_)-.10)/.5, 0, 1); up_ = [base_, base_+UP*hgt*.5+out*.001-FWD*0, base_+UP*(hgt*(1-.18*cl_))[:, None]-out*.002]; Rk = np.array(up_); g = sheet(Rk); op = lambda g, n: g[(np.abs(A_[g % n]).min(1) > .07)]
            def put_(Rk, g, wx): nonlocal o_; V_.append(Rk.reshape(-1, 3)); F_.append(op(g, len(l_))+o_); W2.append(np.tile(wx, (len(Rk), 1))); hard.append(np.ones(Rk.shape[0]*Rk.shape[1])); o_ += Rk.shape[0]*Rk.shape[1]
            put_(Rk, g if np.cross(Rk[1, 1]-Rk[0, 1], Rk[0, 2]-Rk[0, 1])@out[1] < 0 else g, w[l_])
            if collar == 'shirt': tip = np.exp(-((np.abs(A_)-.30)/.30)**2); leaf = np.array([Rk[-1]+out*(.0015+.013*t_**.7*(1+.5*tip))[:, None] if False else Rk[-1]+out*(.0020+.016*t_**.8*(1+.5*tip))[:, None]-UP*((.034+.026*tip)*t_-.003*math.sin(t_*3.14))[:, None] for t_ in (0., .12, .4, .7, 1.)]); put_(leaf, sheet(leaf, flip=True), w[l_])
        q = np.concatenate(V_); w = np.concatenate(W2); f = np.concatenate(F_); w = smooth(w, f, 24 if sleeve in ('long', 'three') else 10); w = w/w.sum(1, keepdims=True); hd_ = np.concatenate(hard); kw_ = np.clip(1-np.abs(q[:, 1]-waist)/.05, 0, 1)[:, None]*(aw.max()*0+1); kw_[:len(aw)][aw > .3] = 0; kw_[hd_ > .5] = 0; b = edges(f); kw_[b] = 0; q = q*(1-kw_)+smooth(q, f, 14)*kw_; n_ = vnorm(q, f); cen = q-np.array([0, 0, ch[2]])
        # facing: everything looks away from the body
        if ((n_*norm(cen*[1, 0, 1])).sum(1)[aw.size*0:][hd_ < .5]).mean() < 0: f = f[:, ::-1]
        kc = cKDTree(q[hd_ > .5]) if (hd_ > .5).any() else None; pinned = (lambda a: np.maximum((kc.query(a)[0] < .004)*1., ramp(a[:, 1], nkj[1]-.012, nkj[1]+.004)*(np.abs(a[:, 0]) < .09))) if kc else (lambda a, n0=q[nl]: np.clip(1.6-cKDTree(n0).query(a)[0]/.010, 0, 1))
        shell.append(q); hide.update(np.where((v[:, 1] > hy+.02) & (W_HEAD < .3) & (v[:, 1] < nkj[1]-(.02 if collar in ('shirt', 'band') else max(neck[1], neck[2])+.03)) & (W_ARM < .4))[0])
        for sg in (1, -1): d1, d2 = norm(el_[sg]-shl[sg]), norm(wr[sg]-el_[sg]); m = (np.sign(v[:, 0]) == sg) & (W_ARM > .35); s1 = (v-shl[sg])@d1; s2 = (v-el_[sg])@d2; l1, l2 = np.linalg.norm(el_[sg]-shl[sg]), np.linalg.norm(wr[sg]-el_[sg]); hide.update(np.where(m & (dict(none=0-s1, short=l1*.80-s1, half=l1*.93-s1, roll=.055-s2, long=l2-.012-s2, three=l2*.55-s2)[sleeve] > .035))[0])
        hide.update(np.where((W_HEAD < .3) & (np.abs(v[:, 0]) > (.085 if collar in ('shirt', 'band') else neck[0]+.03)) & (v[:, 1] < nkj[1]+.04) & (v[:, 1] > nkj[1]-.12) & (W_ARM < .7))[0])
        for p in parts:   # nobody will see the tops of the trousers
            if getattr(p, 'drape', None) and p.drape['name'] in ('legs', 'pants', 'skirt') and hem < .92: p.trim = hy+(.07 if hem > .7 else .05)
        nextdrape[0] = dict(name='shirt', pin=pinned, grow=grow, bend=bend, below=worn('legs', 'pants', 'skirt'), limit=.22); p = addcloth(q, f, w, pat, tint, seed+3, dens=dens, imp=imp)
        # stitch in the placket, its buttons, the pocket and a doubled hem
        lo, sz = p.uvlo, p.uvsz; H_, W_ = p.tex.shape[:2]; X_ = lo[0]+(np.arange(W_)+.5)/W_*sz[0]; Y_ = lo[1]+(1-(np.arange(H_)+.5)/H_)*sz[1]; X_, Y_ = np.meshgrid(X_, Y_); mul = np.ones((H_, W_)); line = lambda d, w_=.0010: np.exp(-(d/w_)**2); front = np.abs(X_) < .4
        mul *= 1-.35*line(Y_-hy-.022)*(np.abs(X_) < 9)
        if placket: y1 = nkj[1]+.03-placket*(nkj[1]-hy) if placket < 1 else hy; z_ = front & (Y_ > y1); mul *= 1-z_*(.42*line(X_-.016)+.25*line(X_-.013, .0007)+.30*line(X_+.016)); yb = nkj[1]-.045; 
        if placket:
            while yb > y1+.03: d_ = np.hypot(X_, Y_-yb); mul = np.where(d_ < .0058, np.where(np.hypot(np.abs(X_)-.0016, Y_-yb) < .0011, .35, 1.12 if d_ is not None else 1), mul*(1-.45*np.exp(-((d_-.0066)/.0012)**2))); yb -= .083
        if pocket: px, py = X_-.085, Y_-(J['spine_03'][1]+.035); d_ = np.maximum(np.abs(px)-.052, np.abs(py)-.058); mul *= 1-front*(.40*line(d_)+.18*line(d_+.004, .0007)*(py > .05))
        p.tex = p.tex.copy(); p.tex[..., :3] = np.clip(p.tex[..., :3]*mul[..., None], 0, 1); return p
    def wrap_(y0, y1, pat, tint, slack=.012, flare=.05, pleats=0, grow=.03, bend=.35, dens=330, tail=0.):
        """Cloth wound round the hips: a lungi or the skirt of a sari, with its tucked pleats in front."""
        y0 = J['pelvis'][1]+y0; y1 = y1*kn/.5; n = 150; a_ = -np.pi+(np.arange(n)+.5)/n*2*np.pi; r_ = env_(a_, np.full(n, y0))+slack*.5; top = np.stack([env_.c[0]+np.sin(a_)*r_, np.full(n, y0), env_.c[2]+np.cos(a_)*r_], 1)
        fold = (lambda a, t: (np.clip(1-np.abs(a-.08)/.42, 0, 1)**.5)*(.012+.022*t)*(((a-.08)*pleats/.84*1.0 % 1)**.7)*(.35+.65*t)+.012*np.exp(-((a-.08)/.35)**2)) if pleats else (lambda a, t: .010*np.exp(-((a-.25)/.05)**2)*(1-.3*t))
        R = rows(top, env_, y1, slack, flare, relax=.18, pleat=fold); f = sheet(R, flip=True); q = R.reshape(-1, 3); n_ = vnorm(q, f); f = f if (n_*norm((q-env_.c)*[1, 0, 1])).sum() > 0 else f[:, ::-1]; w = fallw(q, .52 if pleats else .34); under.append(q); hide.update(np.where((v[:, 1] < y0-.03) & (v[:, 1] > y1+.05) & (W_LEG > .3))[0])
        uv = np.stack([np.tile(np.arange(n)/n*2.6, len(R)), q[:, 1]], 1); nextdrape[0] = dict(name='skirt', edge=.03, pin=lambda a: ramp(a[:, 1], y0-.05, y0-.02), grow=grow, bend=bend, below=worn('legs'), limit=.25)
        g = uv[f]; wr_ = (g[..., 0].max(1)-g[..., 0].min(1)) > 1.3; k2 = np.stack([f.ravel(), (np.repeat(wr_, 3) & (uv[f.ravel(), 0] < 1.3)).astype(int)], 1); u_, i = np.unique(k2, axis=0, return_inverse=True); f = i.reshape(-1, 3); return addcloth(q[u_[:, 0]], f, w[u_[:, 0]], pat, tint, seed+7, uv=uv[u_[:, 0]]+np.stack([u_[:, 1]*2.6, 0*u_[:, 1]], 1), dens=dens)
    def cap_(tint):   # crocheted skull cap: the crown of the head lifted off
        n = bn; hd = J['head'][1]; top = v[body].max((0, 1))[1]; f = body[(v[body].min(1)[:, 1] > top-.080) & (W_HEAD[body].mean(1) > .9)]; f, q, w = compact(f, v+n*.013, W); f, q, w = sub(f, q, w); q = smooth(q, f, 3); b = edges(f); q[b, 1] = np.minimum(q[b, 1], np.median(q[b, 1])); q[b, 1] = np.median(q[b, 1]); addcloth(q, f, w, 'check', tint, seed+1, .0, dark=.05, imp=2)
    def hijab(tint, veil=False):   # a long scarf over the head, falling to the chest; with `veil`, only the eyes are left
        e = v[G['helper-l-eye']].mean((0, 1)); sel = (W_HEAD[body].max(1) > .02) & (W_ARM[body].max(1) < .3); f, q, w, n_ = compact(body[sel], v, W, bn); f, q, w, n_ = sub(f, q, w, n_); r0 = q.copy(); top = q[:, 1].max(); yr = nkj[1]+.035; fr = r0[:, 2] > e[2]-.045
        x_, y_ = np.abs(r0[:, 0]), r0[:, 1]; open_ = np.where(fr, ((x_/.056)**2.4+(np.abs(y_-e[1]-.004)/.0165)**2.4)**(1/2.4)-1 if veil else np.hypot(x_/.0575, (y_-e[1]+.022)/np.where(y_ > e[1]-.022, .062, .068))-1, 9)*.03
        q = q+norm(n_)*.010; q = smooth(q, f, 10); q = hang(q, np.array([0, top, J['head'][2]+.01]), -UP, FWD, .004, .22, cap=.05); q = smooth(q, f, 5); lowf_ = (np.clip((e[1]-.018-r0[:, 1])/.02, 0, 1)*fr)[:, None] if veil else 0; q = q*(1-lowf_)+smooth(q+norm(n_)*.004, f, 34)*lowf_; near_ = np.clip(1-np.abs(open_)/.03, 0, 1)[:, None]*.75*fr[:, None]; q = q*(1-near_)+(r0+norm(n_)*.0045)*near_
        f, q, w, r0, open_ = clip(f, open_, q, w, r0, open_); f, q, w, open_ = clip(f, q[:, 1]-yr, q, w, open_); l = max((l for l in loops(f) if np.abs(q[l, 1]-yr).max() < .004), key=len); up_ = (W_ARM < .75) & (v[:, 1] > J['spine_01'][1]) & (W_HEAD < .6); pts = v[np.intersect1d(np.where(up_)[0], np.unique(body))]; c_ = np.array([0, 0, q[l, 2].mean()]); e2 = Envelope(np.concatenate([pts, *[z_[z_[:, 1] > J['spine_01'][1]][np.abs(z_[z_[:, 1] > J['spine_01'][1]][:, 0]) < J['upperarm_l'][0]+.05] for z_ in shell]]), c_)
        R = rows(q[l], e2, J['spine_03'][1]-.02, .010, 0., relax=-.9); ed_ = {tuple(e_) for e_ in np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]).tolist()}; g = sheet(R, flip=(int(l[0]), int(l[1])) not in ed_); idx = np.concatenate([l, np.arange(len(l)*(len(R)-1))+len(q)]); q2 = R[1:].reshape(-1, 3); allb = np.unique(body); allb = allb[(W_ARM[allb] < .8)]; w2 = W[allb][cKDTree(v[allb]).query(q2, 16)[1]].mean(1); q_ = np.concatenate([q, q2]); f = np.concatenate([f, idx[g]]); w = np.concatenate([w, w2]); n2 = vnorm(q_, f); f = f if (n2*norm(q_-c_)).sum() > 0 else f[:, ::-1]; pin_ = q[(open_ < .006)]; kp = cKDTree(pin_)
        hide.update(np.where((W_HEAD > .05) & ~((v[:, 2] > e[2]-.05) & ((np.abs(v[:, 0]) < .066) & (np.abs(v[:, 1]-e[1]-.004) < .030) if veil else (np.hypot(v[:, 0]/.068, (v[:, 1]-e[1]+.022)/.078) < 1))))[0])
        nextdrape[0] = dict(name='hijab', pin=lambda a: np.maximum(np.clip(1.5-kp.query(a)[0]/.008, 0, 1), ramp(a[:, 1], yr-.03, yr-.005) if veil else ramp(a[:, 1], top-.02, top)), grow=.03, bend=.22, mass=.3, below=worn('shirt'), limit=.6); addcloth(q_, f, w, 'plain', tint, seed+2, imp=1.6, dens=300)
    shell = []; under = []; nextdrape = [None]; ramp = lambda a, lo, hi: np.clip((a-lo)/(hi-lo), 0, 1); worn = lambda *k: [p for p in parts if getattr(p, 'drape', None) and p.drape['name'] in k]
    for g in wear:
        k, a = g[0], g[1:]
        if k == 'fit':
            nm, tint = a[0], a[1]; opt = a[2] if len(a) > 2 else {}; q, f, uv, w, dl, d = fitted(v, nm); hide |= dl; t = ltex(d); n = tex(d, lambda s: 'norm' in s); aol = tex(d, lambda s: '_ao' in s)
            if aol is not None: t = t.copy(); im = Image.fromarray((aol[..., 0]*255).astype(np.uint8)).resize(t.shape[1::-1]); t[..., :3] *= (.35+.65*np.asarray(im)/255)[..., None]
            if tint or opt.get('grey'): t = neutral(t, opt.get('keep', .15))
            if opt.get('mul'): t = t.copy(); t[..., :3] *= np.array(opt['mul'], np.float32)
            parts.append(Part(q, f, uv, w, t, opt.get('dens', 330), 'cloth', tint, nrm=n, rough=opt.get('rough', .85), imp=opt.get('imp', 1.), bump=opt.get('bump', 1.2)))
            tp_ = q[:, 1].max(); nk_ = J['neck_01'][1]
            if nm in (BD, POLO, TS): parts[-1].drape = dict(name='shirt', pin=lambda a, nk_=nk_: ramp(a[:, 1], nk_-.055, nk_-.03), grow=.05, bend=.25, below=worn('pants', 'skirt'))
            elif nm in (TR, SH): parts[-1].drape = dict(name='pants', edge=.03, pin=lambda a, tp_=tp_: ramp(a[:, 1], tp_-.075, tp_-.045), grow=.055 if nm != JN else .04, bend=.3 if nm != JN else 1.2, mass=.35)
        elif k == 'torso': torso(a[0], J['pelvis'][1]+.06+(a[1]-.82) if a[1] < .9 else J['pelvis'][1]+.10+(a[1]-.92)*v[body].max((0,1))[1]/1.7, *a[2:4], **(a[4] if len(a) > 4 else {}))
        elif k == 'skirt': skirt(a[0]*kn/.5 if a[0] else J['pelvis'][1]+.10, a[1]*kn/.5, *a[2:4], **(a[4] if len(a) > 4 else {}))
        elif k == 'legs': legs_(a[0]*kn/.5, *a[1:4], top=cr+.02)
        elif k == 'sew': sew(**a[0])
        elif k == 'wrap': wrap_(**a[0])
        elif k == 'drape': drape(*a)
        elif k == 'cap': cap_(a[0])
        elif k == 'hijab': hijab(*a)
    tops = [p for p in parts if p.tint == 1 and p.kind == 'cloth' and p.v[:, 1].max() > J['spine_03'][1]]
    if tops and untuck:
        c = J['pelvis']; ang = lambda a: ((np.arctan2(a[:, 0]-c[0], a[:, 2]-c[2])/(2*np.pi)+.5)*24).astype(int) % 24; t_ = tops[0].v; t_ = t_[np.abs(t_[:, 0]) < .24]; lowy = np.full(24, 9.); np.minimum.at(lowy, ang(t_), t_[:, 1])
        for p in parts:
            if p is tops[0] or p.v[:, 1].max() > J['spine_03'][1]: continue
            m = p.v[p.f].mean(1); p.f = p.f[m[:, 1] < lowy[ang(m)]+.035]; p.f, p.v, p.uv, p.w, p.shade = compact(p.f, p.v, p.uv, p.w, p.shade)
    if DRAPE:   # let it all hang
        for p in parts:
            if getattr(p, 'drape', None) and p.drape['name'] == 'shirt': p.drape['below'] = worn('pants', 'skirt')
        import drape; GF = np.array(json.load(open(work+'/stand.json'))) if os.path.exists(work+'/stand.json') else None
        def mats(k):
            R = {}; O = {}; M = np.zeros((NB, 4, 4))
            for n in order:
                p_ = rig[n].get('parent'); g = R[p_] if p_ else np.eye(3); c = n[-1]; sg = 1 if c == 'l' else -1; dr = None
                if n.startswith('upperarm'): dr = J['lowerarm_'+c]-J['upperarm_'+c]; to = np.array([.20*sg, -1, .03])
                elif n.startswith('lowerarm'): dr = J['hand_'+c]-J['lowerarm_'+c]; to = np.array([.06*sg, -1, .30])
                if dr is not None: a, b = norm(g@dr), norm(to); full = math.acos(np.clip(a@b, -1, 1)); ax_ = np.cross(a, b); g = (rot(ax_, full*k) if np.linalg.norm(ax_) > 1e-5 else np.eye(3))@g
                R[n] = g; O[n] = O[p_]+R[p_]@(H[n]-H[p_]) if p_ else H[n].copy(); m = np.eye(4); m[:3, :3] = g; m[:3, 3] = O[n]-g@H[n]; M[ix[n]] = m
            return M
        drape.run((sub, smooth, vnorm, norm, compact), parts, v[np.unique(body)], np.unique(body, return_inverse=True)[1].reshape(-1, 3), W[np.unique(body)], J, None, mats, DRAPE, name)
    relax(parts, J)
    for p in parts:
        if getattr(p, 'trim', None): p.f = p.f[p.v[p.f][:, :, 1].min(1) < p.trim]
    if any(g[0] == 'fit' and g[1] == TR for g in wear) or any(g[0] == 'legs' for g in wear): hide.update(np.where((W_LEG > .3) & (v[:, 1] > .135))[0])
    # visible skin
    hidden = np.zeros(NV, bool); hidden[list(hide)] = True; vis = ~hidden[body].all(1); sf, st = body[vis], bt[vis]; sd = glob.glob(f'{X}/*/skins/{skin}/'); st_img = ltex(sd[0]); q, f, uv, w, hw, fw, hn = expand(v, sf, st, VT, W, W_HEAD, W_FOOT, bn)
    from drape import raster
    c = lin(st_img[..., :3]); m = (c.min(-1) > .01); fi = (uv[f[(hw[f].mean(1) > .9)]].mean(1)*np.array(st_img.shape[1::-1])).astype(int); smp = c[np.clip(st_img.shape[0]-1-fi[:, 1], 0, st_img.shape[0]-1), np.clip(fi[:, 0], 0, st_img.shape[1]-1)]; mean = np.median(smp, 0); goal = lin(np.array(tone)/255.); lw = np.array([.3, .6, .1]); lum_ = c@lw; ml = mean@lw
    # the photograph gives pores, creases and blemishes; the colour is painted from its light and dark
    rel = np.clip(lum_/ml, .05, 1.8)**.80; warm = (c/np.maximum(lum_, 1e-3)[..., None])/(mean/ml); hue = goal[None, None]*np.clip(warm, .8, 1.25)**.28; hue = hue/(hue@lw)[..., None]*(goal@lw); c = hue*rel[..., None]; c = c*(np.array([1.10, .97, .86])**np.clip(1-rel, -.3, .6)[..., None])
    TS_ = st_img.shape[0]; fq = f; at_ = raster(uv, np.hstack([q, hn, hw[:, None]]), fq, TS_, TS_) if uv.max() <= 1.0001 else None; Pq, Nq, Hq = at_[..., :3], at_[..., 3:6], at_[..., 6] > .5; rg_ = np.random.default_rng(seed+50); nz = lambda s_: (lambda z: z/z.std())(gaussian_filter(rg_.normal(size=(TS_//4, TS_//4)).astype(np.float32), s_, mode='wrap')).repeat(4, 0).repeat(4, 1)
    eye = v[G['helper-l-eye']].mean((0, 1)); front = Nq[..., 2] > -.1; ax_ = np.abs(Pq[..., 0]); py, pz = Pq[..., 1], Pq[..., 2]; lipd = np.linalg.norm(target('mouth/mouth-lowerlip-volume-incr'), axis=1)+np.linalg.norm(target('mouth/mouth-upperlip-volume-incr'), axis=1); li = np.argsort(-lipd)[:60]; mou = v[li].mean(0); mou[0] = 0; near0 = v[body].reshape(-1, 3); chin = near0[(np.abs(near0[:, 0]) < .012) & (near0[:, 2] > mou[2]-.045) & (near0[:, 1] < mou[1]-.018) & (near0[:, 1] > mou[1]-.09)]; chy = chin[:, 1][chin[:, 2] > chin[:, 2].max()-.018].min()
    sm = lambda x, a, b: (lambda t: t*t*(3-2*t))(np.clip((x-a)/(b-a), 0, 1)); de = np.hypot((ax_-eye[0])/1.45, (py-eye[1]+.003)*(1.0)); orb = np.exp(-(de/.0165)**2)*front*Hq; inner = np.exp(-np.hypot((ax_-eye[0]*.52)/.8, py-eye[1]+.004)**2/.009**2)*front*Hq
    c = c*(1-(.30*orb+.22*inner)[..., None]*np.array([.78, 1.0, 1.02])); mu_ = np.hypot(ax_/.040, (py-mou[1])/.026); c = c*(1-.13*np.exp(-(mu_-.9)**2/.18)*front*Hq)[..., None]; fore = sm(py, eye[1]+.028, eye[1]+.065)*Hq*front; c = c*(1-.10*fore*sm(ax_, .02, .06))[..., None]; c = c*(1+.045*np.clip(nz(9), -2, 2)+.030*np.clip(nz(2.2), -2, 2))[..., None]
    lipm = raster(uv, lipd[np.unique(np.stack([sf.ravel(), st.ravel()], 1), axis=0)[:, 0]][:, None]/lipd.max(), fq, TS_, TS_)[..., 0]; lipm = sm(lipm, .30, .52)*front*(ax_ < .034); lc = goal*np.array([.78, .66, .84]) if lips is None else lin(np.array(lips)/255.); c = c*(1-lipm[..., None]*.85)+lc*np.clip(rel, .5, 1.5)[..., None]*lipm[..., None]*.85
    er_ = sum(np.linalg.norm(target(f'ears/{sd}-ear-trans-up'), axis=1) for sd in 'lr'); er_ = np.clip((er_/er_.max()-.25)/.35, 0, 1); earq = raster(uv, er_[np.unique(np.stack([sf.ravel(), st.ravel()], 1), axis=0)[:, 0]][:, None], fq, TS_, TS_)[..., 0]
    # hair: where it grows, as a height above a line drawn round the head
    zc = J['head'][2]-.012; phi = lambda a: np.degrees(np.arctan2(np.abs(a[..., 0]), a[..., 2]-zc)); fem = sex == 'female'; hf = .061 if fem else .063+bald
    T_ = np.interp(np.arange(-20, 201), [0, 18, 34, 50, 62, 74, 84, 96, 110, 128, 150, 180], [hf, hf+.001, hf+(.001 if fem else .006), hf-(.008 if fem else .002), .022 if fem else .030, -.016 if fem else -.026, -.018 if fem else -.024, .004, -.022, -.044, -.060, -.066]); T_ = gaussian_filter(T_, 4.5, mode='nearest'); hl = lambda a: a[..., 1]-eye[1]-np.interp(phi(a), np.arange(-20, 201), T_); hq = hl(Pq)+.0016*np.clip(nz(1.1), -2, 2); grow_ = sm(hq, -.004, .007)*Hq*(1 if hair else 0)*(1-earq)
    ph = phi(Pq); lipell = np.hypot(ax_/.030, (py-mou[1])/.0105); bt_ = np.interp(ph, [0, 20, 45, 70, 80], [mou[1]-.012, mou[1]+.000, mou[1]+.012, eye[1]-.030, eye[1]+.004]); jaw = (1-earq)*sm(bt_-py, -.004, .008)*sm(py, chy-.050, chy-.012)*(1-sm(ph, 80, 92))*sm(lipell, .95, 1.35)*Hq*(1-sm(pz, 9, 10)); mst = sm(1-np.abs(py-(mou[1]+.0155)+.10*ax_-.0015)/.0085, 0, .45)*sm(.034-ax_, 0, .008)*front*Hq*sm(lipell, .9, 1.2); hc = np.array(hairc, np.float32)/255; hcl = lin(hc)
    if sex == 'male' and not kid: st_ = np.clip(jaw*max(stubble, beard*.9)+mst*max(stubble, stache*.95, beard*.8), 0, .92)*(.72+.28*np.clip(nz(.6), -1.5, 1.5)); c = c*(1-np.clip(st_, 0, .95)[..., None]*np.array([.80, .74, .68]))+hcl*np.clip(st_, 0, 1)[..., None]*.6
    c = c*(1-grow_*.94)[..., None]+(hcl*.9+.002)*(1+.35*np.clip(nz(.7), -2, 2))[..., None]*grow_[..., None]
    bq, bf, buv, bw, _, bd = fitted(v, brow); kb = cKDTree(bq); lq, lf, luv, lw_, _, ld = fitted(v, 'eyelashes01'); kl = cKDTree(lq); idx_ = np.where((de < .032) & front & Hq); pts_ = Pq[idx_]; db_, dl_ = kb.query(pts_)[0], kl.query(pts_)[0]; dk = np.exp(-(db_/.0046)**2)*.38*(pts_[:, 1] > eye[1]+.008); kh = np.exp(-(dl_/(.0014+.0010*kohl))**2)*(.35+.60*kohl); c[idx_] = c[idx_]*(1-np.maximum(dk, kh))[:, None]+hcl*.5*np.maximum(dk, kh)[:, None]
    if bindi: byy = bq[:, 1].mean()+.0085; d_ = np.hypot(Pq[..., 0], py-byy); k_ = sm(d_, .0050, .0042)*front*Hq; c = c*(1-k_[..., None])+lin(np.array(bindi)/255.)*k_[..., None]
    si = np.dstack([np.clip(srgb(c), 0, 1), np.ones(c.shape[:2])]).astype(np.float32); skin_i = len(parts)
    for lab, sel, dens, imp in (('face', hw[f].mean(1) > .5, 2900, 3.4), ('hand', W_HAND is not None and (w[:, [i for i, n in enumerate(names) if n.startswith(('hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1)[f].mean(1) > .5), 760, 1.0), ('rest', None, 300, .7)):
        if lab == 'rest': sel = ~(hw[f].mean(1) > .5) & ~(w[:, [i for i, n in enumerate(names) if n.startswith(('hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1)[f].mean(1) > .5)
        if sel.sum():
            ff, a, b, e = compact(f[sel], q, uv, w); n0_ = compact(f[sel], hn)[1]
            if lab == 'face' and len(ff) < 9000: ff, a, b, e, n0_ = sub(ff, a, b, e, n0_); n0_ = norm(n0_); a = a+n0_*0
            parts.append(Part(a, ff, b, e, si, dens, 'skin', rough=.52, sss=1., bump=.65, imp=imp)); parts[-1].n0 = n0_
    solid = lambda col, rough, metal: (np.dstack([np.broadcast_to(np.array(col, np.float32), (16, 16, 3)), np.ones((16, 16), np.float32)]).astype(np.float32), rough, metal)
    def trinket(items, bone, mat, tint=4, px=14, imp=.5):
        V_, F_, U_ = join(items); w_ = np.zeros((len(V_), NB))
        if isinstance(bone, str): w_[:, ix[bone]] = 1
        else: w_ = bone(V_)
        t_, ro, me = mat; parts.append(Part(V_, F_, U_, w_, t_, 0, 'trinket', tint, whole=px, rough=ro, sss=-me, bump=0, imp=imp))
    skinw = lambda P: bw_[cKDTree(bb_).query(P, 4)[1]].mean(1); GOLD = solid((.93, .66, .25), .30, .95); bodyk = cKDTree(bb_); bodyn = vnorm(v, body)[np.unique(body)]
    # eyes, brows, lashes, hair
    ey_ = rgb(X+'/system/eyes/materials/brown_eye.png')[..., :3]; ir = ey_.max(-1) < .55; ey_ = np.where(ir[..., None], ey_*.55, np.clip(ey_*[.93, .88, .82], 0, 1)); q, f, uv, w, _, d = fitted(v, 'low-poly'); parts.append(Part(q, f, uv, w, np.dstack([ey_, np.ones(ey_.shape[:2])]).astype(np.float32), 4, 'eye', whole=110, rough=.07, bump=0, imp=1.5))
    def dye(t, c): l = t[..., :3]@np.array([.3, .59, .11], np.float32); m = t[..., 3] > .4; l = l/max(np.percentile(l[m], 70), .02); return np.dstack([np.clip(l[..., None]*c, 0, 1), t[..., 3]]).astype(np.float32)
    if not any(g[0] == 'hijab' and len(g) > 2 for g in wear): parts.append(Part(bq, bf, buv, bw, dye(ltex(bd), hc*.8), 4, 'hair', alpha=True, whole=120, rough=.7, imp=.8))
    parts.append(Part(lq, lf, luv, lw_, dye(ltex(ld), hc*.4), 4, 'hair', alpha=True, whole=90, rough=.7, imp=.8))
    hm = (W_HEAD > .5); hb = body[hm[body].all(1)]; hbf, hbq, hbw, hbn = compact(hb, v, W, bn); hbf, hbq, hbw, hbn = sub(hbf, hbq, hbw, hbn); hbn = norm(hbn); surf = (cKDTree(hbq), hbq, hbn); rh = np.random.default_rng(seed+90); headw = lambda n_: np.tile(np.eye(NB)[ix['head']], (n_, 1))
    def roots(val, n_):
        a = val[hbf].min(1) > 0; g = hbf[a]; ar = np.linalg.norm(np.cross(hbq[g[:, 1]]-hbq[g[:, 0]], hbq[g[:, 2]]-hbq[g[:, 0]]), axis=1); t_ = rh.choice(len(g), n_, p=ar/ar.sum()); b = rh.dirichlet((1, 1, 1), n_); return (hbq[g[t_]]*b[..., None]).sum(1), norm((hbn[g[t_]]*b[..., None]).sum(1))
    def cardpart(V_, F_, U_, N_, sd, col, px=150, w_=None, **kw):
        L_, A_ = strands(128, 256, sd, **kw); cnt = parts.append(Part(V_, F_, U_, headw(len(V_)) if w_ is None else w_, np.dstack([np.clip(L_[..., None]*np.array(col)*2.4, 0, 1), A_]).astype(np.float32), 4, 'leaf', alpha=True, whole=px, rough=.52, bump=.4, imp=1.1)); parts[-1].n0 = N_
    if hair and hair in ('side', 'back', 'crop', 'centre'):
        val = np.where(cKDTree(v[er_ > .4]).query(hbq)[0] < .0030, -.02, hl(hbq)); long_ = hair == 'centre'; x0 = 0. if long_ else .026*(1 if seed % 2 else -1)
        # a close cap of hair under the loose cards
        cf, cq, cw, cn, cv = clip(hbf, val-.002, hbq, hbw, hbn, val); lift_ = np.interp(cv, [0, .015, .06], [.0002, .0016, .0060 if not long_ else .0055])*(.6 if hair == 'crop' else 1); cq = cq+cn*lift_[:, None]; stk, _ = strands(256, 256, seed+4, n=60, tip=0, thin=1.2); stk = np.maximum(stk, np.roll(stk, 90, 1)*.9); side_ = np.clip(np.abs(cn[:, 0])*1.6-.3, 0, 1)
        cu = np.stack([(cq[:, 1]*(side_)+cq[:, 2]*(1-side_))*9 if not long_ else np.arctan2(cq[:, 1]-eye[1], cq[:, 0])*.9, (np.abs(cq[:, 0]-x0)*(1-side_)-cq[:, 1]*side_)*3 if not long_ else cq[:, 2]*4], 1); cu = (cu-cu.min(0))/np.maximum(np.ptp(cu, axis=0), 1e-6); parts.append(Part(cq, cf, cu, headw(len(cq)), np.dstack([np.clip(stk[..., None]*hc*2.0, 0, 1), np.ones_like(stk)]).astype(np.float32), 4, 'cap', whole=230, rough=.55, bump=.5, imp=.8)); parts[-1].n0 = cn
        nr = 620 if not long_ else 420; ro, rn = roots(val-.001, nr); topk = sm(rn[:, 1], .15, .75)[:, None]; sg_ = np.sign(ro[:, 0]-x0+rh.normal(size=nr)*.002)[:, None]; frk = sm(ro[:, 2], zc+.03, zc+.09)[:, None]; one_ = np.ones((nr, 1)); zero = np.zeros((nr, 1))
        if long_: tgt = np.array([0, eye[1]-.030, near0[:, 2][W_HEAD[body].reshape(-1) > .9].min()]); fl = norm(tgt-ro)+np.hstack([sg_*.55*topk, zero, zero]); ln, wd_, lf_ = .085, .017, .0065
        elif hair == 'back': fl = np.hstack([sg_*.12, zero, -one_])*topk+np.hstack([zero, -one_*.8, -one_*.6])*(1-topk); ln, wd_, lf_ = .055, .013, .010
        elif hair == 'crop': fl = np.hstack([sg_*.2, .1*one_, one_*.7])*topk+np.hstack([zero, -one_, -one_*.35])*(1-topk); ln, wd_, lf_ = .022, .010, .006
        else: fl = np.hstack([sg_*1.0, -.1*one_, -(.25+.5*(1-frk))])*topk+np.hstack([zero, -one_, -one_*.55])*(1-topk); fl = fl+np.hstack([zero, frk*.3*topk, zero]); ln, wd_, lf_ = .058, .013, .013
        fade = np.interp(hl(ro), [0, .02, .06], [.32, .6, 1.]) if not long_ else np.interp(hl(ro), [0, .02], [.8, 1.]); kt = topk[:, 0]; lift2 = lf_*(.35+.65*kt)*np.clip(fade, .4, 1); V_, F_, U_, N_ = cards(ro+rn*.001, rn, fl, ln*fade*rh.uniform(.75, 1.15, nr)*(.55+.45*kt if not long_ else 1), wd_*rh.uniform(.8, 1.3, nr), 4 if not long_ else 5, surf, lift2+rh.uniform(0, .0025, nr), rh, curl=.10 if not long_ else .025); cardpart(V_, F_, U_, N_, seed+6, hc, n=22 if not long_ else 18, tip=.5 if not long_ else .25)
        # and a soft edge along the forehead
        eg = (np.abs(val) < .006) & (phi(hbq) < 100); en = 130; pk = rh.choice(np.where(eg)[0], en); V_, F_, U_, N_ = cards(hbq[pk]+rh.normal(size=(en, 3))*.0015, hbn[pk], (np.array([0, .4, -1.])+np.stack([np.sign(hbq[pk, 0]-x0)*.35, 0*pk, 0*pk], 1)) if hair != 'crop' else np.array([[0, .2, 1.]]).repeat(en, 0), .017*rh.uniform(.6, 1.2, en), .010, 2, surf, .0022, rh, curl=.12); cardpart(V_, F_, U_, N_, seed+8, hc, n=11, tip=.75, thin=.42)
    elif hair: q, f, uv, w, _, d = fitted(v, hair); parts.append(Part(q, f, uv, w, dye(ltex(d), hc*1.25), 4, 'hair', alpha=True, whole=400, rough=.72, imp=1.3))
    if sex == 'male' and not kid and (beard > .3 or stache > .3):   # a beard with hairs in it
        P_ = hbq; ph2 = phi(P_); a2 = np.abs(P_[:, 0]); le = np.hypot(a2/.030, (P_[:, 1]-mou[1])/.0115); b_top = np.interp(ph2, [0, 20, 45, 70, 80], [mou[1]-.013, mou[1]-.002, mou[1]+.009, eye[1]-.034, eye[1]+.002]); jv = np.minimum.reduce([(b_top-P_[:, 1])/.01, (P_[:, 1]-chy+.026)/.01, (84-ph2)/8, (le-1.05)*3, np.where(cKDTree(v[er_ > .4]).query(P_)[0] < .006, -1, 1)]); mv = np.minimum.reduce([(.0080-np.abs(P_[:, 1]-(mou[1]+.0155)+.10*a2-.0015))/.004, (.030-a2)/.006, (le-1.0)*3, np.where(P_[:, 2] > mou[2]-.05, 1, -1)])
        if beard > .3:
            nb_ = 420; ro, rn = roots(jv, nb_); ln = .010+.038*beard**2; V_, F_, U_, N_ = cards(ro, rn, np.stack([np.sign(ro[:, 0])*.10*np.ones(nb_), -np.ones(nb_), .12*np.ones(nb_)], 1)+rn*.35, ln*rh.uniform(.6, 1.15, nb_)*np.interp(ro[:, 1], [chy, eye[1]-.02], [1.15, .35])*np.interp(phi(ro), [38, 66], [1, .12]), .011, 3, surf, .004+.012*beard**2, rh, curl=.12, droop=.15); cardpart(V_, F_, U_, N_, seed+12, hc, n=17, tip=.75, thin=.50, wave=.35)
        if stache > .3: nm_ = 150; ro, rn = roots(mv, nm_); V_, F_, U_, N_ = cards(ro, rn, np.stack([np.sign(ro[:, 0])*(.35+18*np.abs(ro[:, 0])), -np.ones(nm_)*.9, .2*np.ones(nm_)], 1), (.006+.005*stache)*rh.uniform(.8, 1.2, nm_), .0060, 3, surf, .0022+.0015*stache, rh, curl=.05); cardpart(V_, F_, U_, N_, seed+13, hc, n=9, tip=.6, thin=.55)
    ribbon = solid((.75, .75, .75), .6, 0); back_ = near0[:, 2][(W_HEAD[body].reshape(-1) > .9)].min()
    if plaits:
        for sg in ((0,) if plaits == 1 else (1, -1)):
            if sg == 0: K_ = [[0, eye[1]+.004, back_-.004], [0, eye[1]-.050, back_-.012]]+[[.012*math.sin(i*1.3), y_, None] for i, y_ in enumerate(np.linspace(nkj[1]+.01, J['pelvis'][1]+.02, 7))]; rr_ = .0165
            else: K_ = [[sg*.066, eye[1]-.020, zc-.035], [sg*.074, eye[1]-.060, zc-.030]]+[[sg*(.072+.006*i), y_, 'f'] for i, y_ in enumerate(np.linspace(nkj[1]+.03, J['spine_02'][1], 5))]; rr_ = .0125
            K2 = []
            for x_, y_, z_ in K_:
                if not isinstance(z_, (int, float)): near_ = np.concatenate([bb_[torso_]]+shell); m_ = near_[(np.abs(near_[:, 0]-x_) < .045) & (np.abs(near_[:, 1]-y_) < .025)]; z_ = (m_[:, 2].min()-.020 if z_ is None else m_[:, 2].max()+.016) if len(m_) else K2[-1][2]
                K2.append([x_, y_, z_])
            (V_, F_, U_), Pp, rp = plait(K2, rr_, seed); wp = skinw(V_); hk = np.clip((V_[:, 1]-nkj[1]+.05)/.16, 0, 1)[:, None]; wp = wp*(1-hk)+headw(len(V_))*hk; stk, _ = strands(128, 256, seed+21, n=20, tip=0, thin=1.3); U_ = np.stack([U_[:, 0], U_[:, 1]], 1); parts.append(Part(V_, F_, U_, wp, np.dstack([np.clip(np.maximum(stk, .3)[..., None]*hc*2.2, 0, 1), np.ones_like(stk)]).astype(np.float32), 4, 'plait', whole=170, rough=.5, bump=.5, imp=1.))
            tie = Pp[int(len(Pp)*.90)]; tk = norm(Pp[int(len(Pp)*.93)]-tie); trinket([ring(tie+tk*k_, tk, .0085*rr_/.0165, .0030, 12, 5) for k_ in (0, .004)]+([ball(tie+np.array([s_*.016, .004, .004]), .012, 7, 5, .6) for s_ in (1, -1)] if plaits == 2 else []), skinw, ribbon, 3, 10)
    bunc = None
    if hair == 'centre' and not plaits:   # coiled at the nape
        bunc = np.array([0, eye[1]-.012, back_-.026]); a_ = np.linspace(0, 2*np.pi*2.6, 70); rr_ = np.linspace(.036, .010, 70); Pb = bunc+np.stack([np.cos(a_)*rr_, np.sin(a_)*rr_, -np.linspace(-.006, .016, 70)], 1); V_, F_, U_ = tube(Pb, np.linspace(.019, .013, 70), 9); stk, _ = strands(128, 256, seed+21, n=22, tip=0, thin=1.3); parts.append(Part(V_, F_, U_, headw(len(V_)), np.dstack([np.clip(np.maximum(stk, .3)[..., None]*hc*2.2, 0, 1), np.ones_like(stk)]).astype(np.float32), 4, 'plait', whole=150, rough=.5, bump=.5, imp=1.))
    if hair == 'centre':   # the parting, and sindoor in it for the married
        m_ = (np.abs(hbq[:, 0]) < .006) & (hl(hbq) > .001) & (hbn[:, 1] > .1) & (hbq[:, 2] > zc-.02); o_ = hbq[m_]; o_ = o_[np.argsort(-o_[:, 2])]; t_ = np.linspace(o_[0, 2], o_[-1, 2], 14); P_ = np.stack([0*t_, np.interp(-t_, -o_[:, 2], o_[:, 1]), t_], 1); P_[1:-1] = (P_[:-2]+P_[1:-1]+P_[2:])/3; n_ = norm(P_-np.array([0, eye[1]+.02, zc])); P_ = P_+n_*np.linspace(.0022, .0062, 14)[:, None]
        trinket([tube(P_, np.r_[.0004, np.full(12, .0013), .0004], 5)], 'head', solid(tuple(np.array(tone)/255*.80), .7, 0), 4, 20, .4)
        if gajra: trinket([tube(P_[:5]+n_[:5]*.0006, .0014, 5)], 'head', solid((.62, .05, .05), .8, 0), 4, 10, .4)
    if gajra:   # a string of jasmine
        c_ = bunc if bunc is not None else np.array([0, eye[1]-.028, back_-.006]); R_ = .050 if bunc is not None else .030; fl_ = []
        for i in range(34): a_ = math.pi*(.02+.96*i/33)+(0 if i % 2 else .05)+math.pi*0; p_ = c_+np.array([math.cos(a_)*R_*1.02, math.sin(a_)*R_, .012+rh.uniform(-.004, .004)])+rh.normal(size=3)*.0015; fl_.append(ball(p_, rh.uniform(.0052, .0072), 5, 3, .8))
        trinket(fl_, 'head', solid((.93, .92, .80), .7, 0), 4, 10, .8)
    lobe = {}; 
    for sd, sg in (('l', 1), ('r', -1)): t_ = np.linalg.norm(target(f'ears/{sd}-ear-lobe-incr'), axis=1); lv = v[t_ > t_.max()*.5]; lobe[sd] = lv[lv[:, 1].argmin()]
    for g in gold:
        if g == 'jhumka': trinket([x_ for sd in 'lr' for p_ in [lobe[sd]+[(.002 if sd == 'l' else -.002), .003, .002]] for x_ in (ball(p_, .0042, 8, 5), tube([p_-[0, .004, 0], p_-[0, .007, 0], p_-[0, .0135, 0], p_-[0, .0142, 0]], [.0015, .0045, .0080, .0066], 10), ball(p_-[0, .016, 0], .0022, 6, 4))], 'head', GOLD)
        elif g == 'stud': t_ = np.linalg.norm(target('nose/nose-flaring-incr'), axis=1)*(v[:, 0] > .004); trinket([ball(v[t_.argmax()]+[.0012, .001, .001], .0022, 7, 5)], 'head', GOLD, px=8, imp=.2)
        elif g[0] == 'chain':
            a_ = np.linspace(0, 2*np.pi, 60); dr = g[1]; P_ = np.stack([np.sin(a_)*.075, nkj[1]+.012-dr*((1+np.cos(a_))/2)**1.6, nkj[2]+np.cos(a_)*.085+dr*.2*((1+np.cos(a_))/2)], 1); cl_all = np.concatenate([bb_]+shell); cn_all = np.concatenate([bodyn]+[norm(z_-np.array([0, 0, ch[2]])*1.-z_*[0, 1, 0]) for z_ in shell]); kc_ = cKDTree(cl_all)
            for _ in range(5): dd, ii = kc_.query(P_, 4); m_ = cl_all[ii].mean(1); mn = norm(cn_all[ii].mean(1)); P_ = P_+mn*(.0035-((P_-m_)*mn).sum(1))[:, None]; P_[1:-1] = (P_[:-2]+2*P_[1:-1]+P_[2:])/4; P_[0] = P_[-1] = (P_[1]+P_[-2])/2
            trinket([tube(P_, g[2] if len(g) > 2 else .0014, 5), ball(P_[0]+[0, -.004, .002], .0055, 8, 5, .8)], skinw, GOLD if len(g) < 4 else solid(g[3], .5, 0), 4, 26)
        elif g[0] == 'bangle':
            for sd in 'lr':
                ax2 = norm(J['hand_'+sd]-J['lowerarm_'+sd]); its, col = [], []
                for k_ in range(g[1]): c0 = J['hand_'+sd]-ax2*(.016+.0062*k_); m_ = bb_[(np.abs((bb_-c0)@ax2) < .008) & (np.linalg.norm(bb_-c0, axis=1) < .06)]; c1 = m_.mean(0); c1 = c1-ax2*((c1-c0)@ax2); R_ = np.linalg.norm(m_-c1-np.outer((m_-c1)@ax2, ax2), axis=1).max()+.0030; its.append(ring(c1+rh.normal(size=3)*.001, ax2+rh.normal(size=3)*.07, R_, .0021, 20, 5))
                trinket(its[::2], 'lowerarm_'+sd, GOLD, 4, 14, .4); 
                if len(its) > 1: trinket(its[1::2], 'lowerarm_'+sd, solid((.80, .80, .80), .18, 0), 3, 14, .4)
        elif g == 'watch': ax2 = norm(J['hand_l']-J['lowerarm_l']); c0 = J['hand_l']-ax2*.020; m_ = bb_[(np.abs((bb_-c0)@ax2) < .010) & (np.linalg.norm(bb_-c0, axis=1) < .06)]; c1 = m_.mean(0); R_ = np.linalg.norm(m_-c1-np.outer((m_-c1)@ax2, ax2), axis=1).max(); trinket([ring(c1+ax2*k_, ax2, R_+.001, .0032, 20, 5) for k_ in (-.006, 0, .006)], 'lowerarm_l', solid((.05, .045, .04), .4, 0), 4, 12, .3)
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
        gx, gy = np.gradient(gaussian_filter(H_, .6), axis=(1, 0)); st = .95; Nn = np.dstack([np.clip(-gx*st*.5+.5, 0, 1), np.clip(gy*st*.5+.5, 0, 1), np.clip(.47-H_*.02+.05*nz(5)*.5-nail*.20+tape*.45, .22, .95), (1-tape)*(1-nail*.4)*.5+.5])
        Image.fromarray((np.dstack([np.clip(srgb(c), 0, 1), np.ones((AT, AT))])*255).astype(np.uint8)).save(dst+f'{page}_c.png'); Image.fromarray((np.clip(Nn, 0, 1)*255).astype(np.uint8)).save(dst+f'{page}_n.png')
    U = U2
    t = np.argsort(-ws, 1)[:, :3]; ww = np.take_along_axis(ws, t, 1); ww /= ww.sum(1, keepdims=True); up = np.clip(((P_-E)@norm(-E))/.02*.5+.5, 0, 1)
    with open(out+'/hand.bin', 'wb') as o_: np.array([len(P_), F.size], np.uint32).tofile(o_); np.concatenate([np.ravel(bones), np.ravel(axes), E]).astype(np.float32).tofile(o_); np.hstack([P_, N_, U, t, ww]).astype(np.float32).tofile(o_); F.astype(np.uint32).tofile(o_)
    print('arm', len(P_), 'verts', len(F), 'tris, forearm', round(float(np.linalg.norm(E)), 3), 'hand', round(float(P_[:, 2].max()), 3))
TS, POLO, BD, BOHO = 'toigo_basic_tucked_t-shirt', 'namuhekam_male_polo_shirt', 'elvs_male_shirt_untucked_bd1', 'elvs_male_boho_top1'; TR, JN, SH, SANDAL = 'elvs_male_trouser', 'punkduck_male_classic_jeans', 'elvs_male_trouser_short_1', 'elvs_male_flip_flop_sandals1'
sandal = ('fit', SANDAL, 0, dict(dens=150, mul=(.45, .33, .26), imp=.12)); jeans = ('fit', JN, 0, dict(mul=(.62, .66, .78))); pant = ('fit', TR, 2, {})
T1, T2 = 'mindfront_male_trousers_1', 'mindfront_male_trousers_2'; denim = ('fit', T1, 2, dict(dens=300, keep=.30, imp=1.6)); slacks = ('fit', T2, 2, dict(dens=300, imp=1.6)); slip = ('fit', 'punkduck_comfortable_sneakers', 0, dict(dens=300, imp=.35, rough=.7)); oxford = ('fit', 'mindfront_shoes_oxford_male', 0, dict(dens=260, mul=(.55, .42, .34), imp=.35, rough=.42))
LEGS = ('legs', .11, 'plain', 2, .012); CH = lambda **k: ('sew', k)
FIG = dict(
  m_shirt=dict(seed=3, skin='middleage_asian_male', tone=(124, 80, 56), hair='side', brow='eyebrow004', stache=1., stubble=.55, look={'stomach/stomach-pregnant-incr': .30, 'head/head-age-incr': .5, 'head/head-fat-incr': .25}, gold=('watch',), wear=(slacks, CH(pat='check', hem=.825, pocket=True, sleeve='half', slack=.010, grow=.022, fit=.14), oxford)),
  m_polo=dict(seed=5, skin='young_asian_male', tone=(140, 92, 66), hair='side', brow='eyebrow006', beard=.42, stache=.6, stubble=.7, look={'head/head-oval': .2}, wear=(denim, CH(pat='plain', hem=.82, sleeve='roll', pocket=True, slack=.010, grow=.020, fit=.14), slip)),
  m_tee=dict(seed=8, skin='young_african_male', tone=(92, 57, 40), hair='crop', brow='eyebrow002', stache=.8, stubble=.4, look={'head/head-age-incr': .3, 'cheek/{}-cheek-inner-decr': .4}, wear=(denim, CH(pat='stripe', hem=.83, sleeve='short', placket=.32, bend=.35, slack=.009, grow=.018, fit=.14), sandal)),
  m_kurta=dict(seed=11, skin='middleage_caucasian_male', tone=(146, 98, 71), hair='crop', brow='eyebrow007', beard=.95, stache=.35, stubble=.5, look={'nose/nose-hump-incr': .5, 'nose/nose-scale-vert-incr': .3, 'stomach/stomach-pregnant-incr': .25, 'head/head-age-incr': .4}, wear=(LEGS, CH(collar='band', sleeve='roll', hem=.40, placket=.36, slack=.015, grow=.02, pocket=True), ('cap', 4), sandal)),
  m_old=dict(seed=14, age='old', skin='old_asian_male', tone=(106, 68, 48), hair='back', hairc=(122, 118, 112), brow='eyebrow010', stache=1., stubble=.55, bald=.012, look={'cheek/{}-cheek-inner-decr': .5}, wear=(('wrap', dict(y0=.07, y1=.09, pat='check', tint=2, slack=.014)), CH(pat='plain', hem=.79, sleeve='half', pocket=True), ('drape', 'gamcha', 'check', 3), sandal)),
  w_sari=dict(sex='female', seed=21, weight='max', skin='middleage_asian_female', tone=(134, 87, 61), hair='centre', brow='eyebrow011', kohl=.7, bindi=(150, 18, 28), gajra=True, look={'head/head-round': .3, 'head/head-fat-incr': .25}, gold=('jhumka', 'stud', ('chain', .16), ('bangle', 7)), wear=(('wrap', dict(y0=.055, y1=.035, pat='buti', tint=1, pleats=7)), CH(sleeve='half', hem=1.045, collar='square', neck=(.082, .075, .10), slack=.003, grow=.012, placket=0, tint=3), ('drape', 'pallu', 'buti', 1), sandal)),
  w_sari2=dict(sex='female', seed=24, skin='cutoff3d_indian_female_skin', tone=(112, 71, 50), hair='centre', brow='eyebrow011', kohl=.8, bindi=(165, 20, 24), plaits=1, gajra=True, gold=('jhumka', 'stud', ('chain', .10), ('bangle', 5)), wear=(('wrap', dict(y0=.055, y1=.035, pat='border', tint=1, pleats=7)), CH(sleeve='short', hem=1.045, collar='square', neck=(.080, .070, .09), slack=.003, grow=.012, placket=0, tint=3), ('drape', 'pallu', 'border', 1), sandal)),
  w_kameez=dict(sex='female', seed=27, skin='young_asian_female', tone=(148, 98, 71), hair='centre', brow='eyebrow011', kohl=.9, bindi=(40, 10, 14), plaits=1, lips=(128, 48, 50), gold=('jhumka', ('bangle', 3)), wear=(LEGS, CH(pat='block', collar='round', neck=(.078, .062, .035), sleeve='three', hem=.46, placket=0, slack=.012, flare=.12), ('drape', 'scarf', 'plain', 2), sandal)),
  w_kameez2=dict(sex='female', seed=31, weight='max', skin='middleage_asian_female', tone=(128, 83, 58), hair='centre', brow='eyebrow012', kohl=.5, bindi=(150, 18, 28), look={'head/head-round': .35, 'head/head-fat-incr': .35, 'head/head-age-incr': .35}, gold=('jhumka', ('chain', .12), ('bangle', 5)), wear=(LEGS, CH(pat='buti', collar='round', neck=(.076, .055, .035), sleeve='half', hem=.40, placket=0, slack=.014, flare=.10), ('drape', 'scarf', 'plain', 2), sandal)),
  w_abaya=dict(sex='female', seed=36, skin='young_asian_female', tone=(150, 101, 74), brow='eyebrow011', kohl=1., wear=(CH(collar='round', neck=(.075, .02, .02), sleeve='long', hem=.045, placket=0, slack=.030, flare=.30, grow=.06), ('hijab', 1, True), sandal)),
  b_tee=dict(kid=.62, seed=41, skin='young_african_male', tone=(106, 67, 47), hair='crop', brow='eyebrow002', wear=(('fit', SH, 2, dict(imp=.7)), CH(pat='stripe', collar='round', neck=(.066, .018, .012), hem=.81, placket=0))),
  b_shirt=dict(kid=.55, seed=44, skin='young_asian_male', tone=(132, 86, 61), hair='side', brow='eyebrow006', wear=(('fit', SH, 2, dict(imp=.7)), CH(pat='check', hem=.80, pocket=True))),
  g_frock=dict(sex='female', kid=.60, seed=47, skin='young_asian_female', tone=(126, 82, 58), hair='centre', plaits=2, brow='eyebrow011', kohl=.7, bindi=(30, 10, 12), gold=(('bangle', 3),), wear=(LEGS, CH(pat='block', collar='round', neck=(.062, .025, .018), sleeve='short', hem=.55, placket=0, slack=.012, flare=.35))),
  # you: only the legs and trunk are used, see runner_body.py
  runner=dict(seed=61, skin='young_asian_male', tone=(140, 92, 66), wear=(('fit', T1, 0, dict(dens=620, mul=(1.30, 1.42, 1.72), imp=2)), CH(pat='plain', hem=.84, sleeve='half', placket=.34, slack=.009, grow=.018, fit=.14), ('fit', 'punkduck_tennis_shoes', 0, dict(dens=900, imp=1, rough=.75)))),
)
if __name__ == '__main__':
    if not sys.argv[5:] or 'arm' in sys.argv[5:]: arm(glob.glob(X+'/*/skins/young_asian_male/*diffuse*.png')[0], (142, 92, 66), work+'/arm')
    only = [n for n in sys.argv[5:] if n != 'arm'] or ([] if sys.argv[5:] else list(FIG)); from multiprocessing import get_context
    def one(n):
        import traceback
        try: build(n, **FIG[n])
        except Exception: traceback.print_exc(); print('FAILED', n)
    with get_context('fork').Pool(4) as p: p.map(one, only, 1)
    json.dump(dict(figures=[n for n in FIG if n != 'runner'], bones=order, parent=[order.index(rig[n]['parent']) if rig[n].get('parent') else -1 for n in order]), open(work+'/rig.json', 'w'))
