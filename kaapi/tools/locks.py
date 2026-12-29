"""Hair as strand cards. Women wear card sets made by hair artists (credits in README.md), fitted to our own skulls; men's short hair, plaits and buns
are laid card by card along the lie of the hair. All of it is painted from one shared page of strands, and hangs from guide strands that src/hair.blood moves."""
import json, struct, math, numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from scipy.interpolate import LinearNDInterpolator
norm = lambda a: a/np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9); sm = lambda x, a, b: (lambda t: t*t*(3-2*t))(np.clip((x-a)/(b-a), 0, 1))
# strips of strands on the page: across it v0..v1, thick to thin. Along a strip u runs from the tip (0) to the root (1). Under them the solid hair and the swatches that hair.py paints ropes, buds and ribbons from.
FOOT = .8125; A = [(.735, .972), (.545, .712), (.018, .122), (.160, .252), (.408, .512), (.312, .358)]; B = [(.786, .962), (.505, .765), (.318, .472), (.160, .250), (.032, .080)]
WIDE = [96, 69, 43, 38, 43, 19, 73, 108, 64, 37, 20, 96, 96]   # of each strip on the page, in pixels; the last two are twice as fine, for short hair
STRIP = [(sum(WIDE[:i])/1024+i*2/1024, (sum(WIDE[:i+1])+i*2)/1024) for i in range(len(WIDE))]; DENSE, FULL, MID, LOOSE, WISP, HAIRS, B0, B1, B2, B3, B4, FINE, FINE2 = range(13)
NG, NN = 12, 8   # guides a head, nodes a guide

def glb(p, want):
    b = open(p, 'rb').read(); m = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20+m]); D = b[28+m:]; T = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}; C = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}; out = []
    def acc(i): a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; t = T[a['componentType']]; n = C[a['type']]; st = v.get('byteStride') or n*np.dtype(t).itemsize; return np.ndarray((a['count'], n), t, D, v.get('byteOffset', 0)+a.get('byteOffset', 0), (st, np.dtype(t).itemsize)).copy()
    def walk(i, M):
        n = j['nodes'][i]; L = np.eye(4)
        if 'matrix' in n: L = np.array(n['matrix']).reshape(4, 4).T
        else: x, y, z, w = n.get('rotation', [0, 0, 0, 1]); L[:3, :3] = np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])*np.array(n.get('scale', [1, 1, 1])); L[:3, 3] = n.get('translation', [0, 0, 0])
        M = M@L
        for q in j['meshes'][n['mesh']]['primitives'] if 'mesh' in n else []:
            if q.get('mode', 4) == 4 and want(j['materials'][q['material']]['name']): out.append((acc(q['attributes']['POSITION'])@M[:3, :3].T+M[:3, 3], acc(q['attributes']['TEXCOORD_0']).astype(float), acc(q['indices']).reshape(-1, 3).astype(int)))
        for c in n.get('children', []): walk(c, M)
    for r in j['scenes'][j.get('scene', 0)]['nodes']: walk(r, np.eye(4))
    return out

class Card:   # P: rows x columns x 3, root first; s: its strip; a, b: where on the strip root and tip lie
    __slots__ = ('P', 's', 'a', 'b', 'q', 'solid', 'free')
    def __init__(c, P, s, a=.985, b=.015, q=0., free=1.): c.P, c.s, c.a, c.b, c.q, c.free = P, s, a, b, q, free
    @property
    def mid(c): return c.P.mean(1)
    @property
    def long(c): return np.linalg.norm(np.diff(c.mid, axis=0), axis=1).sum()

def load(path, strips, scale=.01, step=.021, most=10, want=lambda m: 'air' in m.lower() or 'HAIR' in m):
    """An artist's card set as grids of our own: every sheet of it re-cut along its strands into as few rows as its bend needs."""
    out = []
    for P, U, F in glb(path, want):
        n, l = connected_components(coo_matrix((np.ones(len(F)*2), (np.r_[F[:, 0], F[:, 1]], np.r_[F[:, 1], F[:, 2]])), (len(P), len(P)))); order = np.argsort(l, kind='stable'); at = np.r_[0, np.cumsum(np.bincount(l))]
        for k in range(n):
            i = order[at[k]:at[k+1]]; p, u = P[i]*scale, U[i].copy(); u[:, 1] -= np.floor(np.median(u[:, 1])); u0, u1 = u[:, 0].min(), u[:, 0].max(); m = (u[:, 1] <= .96) & (u[:, 1] >= .008)
            if m.sum() < 9: continue
            v0, v1 = u[m][:, 1].max(), u[m][:, 1].min()
            if v0-v1 < .1 or u1-u0 < .01 or m.sum() < 9: continue
            s = int(np.argmin([abs((a+b)/2-(u0+u1)/2) for a, b in strips])); uq = np.c_[(u[:, 0]-u0)/(u1-u0), (u[:, 1]-v1)/(v0-v1)]; jit = np.random.default_rng(k).normal(size=uq.shape)*1e-6; f = LinearNDInterpolator(uq+jit, p); mid = f(np.c_[np.full(24, .5), np.linspace(.995, .005, 24)]); mid = mid[~np.isnan(mid[:, 0])]
            if len(mid) < 6: continue
            L = np.linalg.norm(np.diff(mid, axis=0), axis=1).sum(); rows = int(np.clip(round(L/step)+1, 4, most)); cols = 3; g = np.stack(np.meshgrid(np.linspace(.004, .996, cols), np.linspace(.996, .004, rows)), -1); q = f(g.reshape(-1, 2)).reshape(rows, cols, 3)
            if np.isnan(q).any(): continue
            out.append(Card(q, s, (v0-.015)/.945, (v1-.015)/.945))
    return out

class Skull:
    """Our own head: where its skin is, and how far out in every direction from the middle of it."""
    def __init__(s, P, N, f, uv, hm, face):
        s.eye = np.array(face['LEye']); a = P[f]; ar = np.linalg.norm(np.cross(a[:, 1]-a[:, 0], a[:, 2]-a[:, 0]), axis=1); rg = np.random.default_rng(1); k = rg.choice(len(f), 60000, p=ar/ar.sum()); b = rg.dirichlet((1, 1, 1), 60000); N = norm(N); p = np.einsum('ij,ijk->ik', b, a[k]); n = norm(np.einsum('ij,ijk->ik', b, N[f[k]])); u = np.einsum('ij,ijk->ik', b, uv[f[k]]); T = hm.shape[0]; h = hm[np.clip(((1-u[:, 1])*T).astype(int), 0, T-1), np.clip((u[:, 0]*T).astype(int), 0, T-1)]
        s.c = np.array([0, s.eye[1]+.030, s.eye[2]-.088]); o = p-s.c; d = norm(o); k = ((n*o).sum(1) > 0); p, n, h, o, d = p[k], n[k], h[k], o[k], d[k]; r = np.linalg.norm(o, axis=1); t = cKDTree(d); j = t.query(d, 24)[1]; k = (r > r[j].max(1)-.006) & ~((np.abs(p[:, 0]) > .068) & (p[:, 1] < s.eye[1]+.014) & (p[:, 1] > s.eye[1]-.062) & (np.abs(p[:, 2]-s.c[2]) < .04)); s.p, s.n, s.h, s.d, s.r = p[k], n[k], h[k], d[k], r[k]; s.td = cKDTree(s.d); s.t = cKDTree(s.p)   # without the ears
    def out(s, d): w, j = s.td.query(d, 16); w = np.exp(-(w/.07)**2)+1e-9; return (s.r[j]*w).sum(1)/w.sum(1)
    def skin(s, p, k=8): w, j = s.t.query(p, k); w = 1/(w+.002); w /= w.sum(1, keepdims=True); q = (s.p[j]*w[..., None]).sum(1); n = norm((s.n[j]*w[..., None]).sum(1)); return q, n, ((p-q)*n).sum(1)

def bare(P, f, hair, face, tmpl):
    """Take their modelled hair off: press it down to a skull, and drop what hung below. tmpl: the tightest of all the heads, direction by direction, in eye-to-lip lengths. hair: how much each corner is hair."""
    eye = np.array(face['LEye']); c = np.array([0, eye[1]+.030, eye[2]-.088]); u = eye[1]-(np.array(face['MUpperLip'])[1]+np.array(face['MBottomLip'])[1])/2; o = P-c; r = np.linalg.norm(o, axis=1); d = o/r[:, None]; w, j = tmpl['t'].query(d, 12); w = np.exp(-(w/.08)**2)+1e-9; lim = (tmpl['r'][j]*w).sum(1)/w.sum(1)*u; k = np.clip(hair*1.6, 0, 1)*(P[:, 1] > eye[1]-.150); inw = 1-.03*sm(eye[1]-.05-P[:, 1], 0, .03); Q = c+d*(r+(np.minimum(r, lim*inw)-r)*k)[:, None]
    hang = (hair > .25) & (P[:, 1] <= eye[1]-.150); return Q, f[~hang[f].any(1)]
def furry(P, uv, keep, page, scalp, face):
    """How much each corner of a head is hair: where it was found to grow, and whatever is dark behind the face."""
    eye = np.array(face['LEye']); T = scalp.shape[0]; at = lambda a, k: a[np.clip(((1-uv[:, 1])*k*a.shape[0]).astype(int), 0, a.shape[0]-1), np.clip((uv[:, 0]*a.shape[1]).astype(int), 0, a.shape[1]-1)]; l = at(page, keep)[:, :3].max(1).astype(float)
    return np.maximum(at(scalp, 1.), (l < 62)*((P[:, 2] < eye[2]-.035-.05*(P[:, 1] < eye[1]-.095)) | (np.abs(P[:, 0]) > .062)*(P[:, 1] > eye[1]-.095))*1.)
def template(heads):
    """heads: (P, f, face). The least radius any of them has in each direction, for the part of a head where hair grows."""
    k = np.arange(3000)+.5; y = 1-2*k/3000; a = k*2.39996; D = np.stack([np.sqrt(1-y*y)*np.cos(a), y, np.sqrt(1-y*y)*np.sin(a)], 1); D = D[D[:, 1] > -.95]; R = []
    for P, f, face in heads:
        eye = np.array(face['LEye']); c = np.array([0, eye[1]+.030, eye[2]-.088]); u = eye[1]-(np.array(face['MUpperLip'])[1]+np.array(face['MBottomLip'])[1])/2; t = P[f]; rg = np.random.default_rng(2); b = rg.dirichlet((1, 1, 1), (len(f), 6)); q = np.einsum('ijk,ikl->ijl', b, t).reshape(-1, 3)-c; r = np.linalg.norm(q, axis=1); q, r = q[r < .3], r[r < .3]; w, j = cKDTree(q/r[:, None]).query(D, 12); R.append(np.where(w[:, 0] < .12, np.quantile(r[j], .85, axis=1), np.nan)/u)
    R = np.stack(R); r = np.nanquantile(R, .10, axis=0); w, j = cKDTree(D).query(D, 14); r = np.nanmean(r[j], 1); return dict(d=D, r=r, t=cKDTree(D))
def prune(cards, sk, most, seed=5):
    """Keep what shows: cards buried under others go first."""
    tris = [(c.P.shape[0]-1)*(c.P.shape[1]-1)*2 for c in cards]
    V = np.concatenate([c.P.reshape(-1, 3) for c in cards]); sh, _ = shade(V, None, sk); at = np.r_[0, np.cumsum([c.P.shape[0]*c.P.shape[1] for c in cards])]; rg = np.random.default_rng(seed); pr = np.array([sh[a:b].mean()**.6*(.25+c.long) for a, b, c in zip(at[:-1], at[1:], cards)])*rg.uniform(.6, 1.4, len(cards)); keep = np.zeros(len(cards), bool); n = 0
    for i in np.argsort(-pr):
        if n+tris[i] <= most: keep[i] = True; n += tris[i]
    return [cards[i] for i in np.argsort(-pr) if keep[i]]

def fit(cards, sk, turn=0., top=.004, grow=1., flat=1.):
    """Bring a set made for another head onto this one: size and place it, then swap that skull for ours under it, direction by direction."""
    V = np.concatenate([c.P.reshape(-1, 3) for c in cards]); up = sk.p[sk.p[:, 1] > sk.eye[1]+.01]; hi = V[:, 1].max(); q = V[V[:, 1] > hi-.115]; lo = lambda a, i: np.quantile(a[:, i], .02); h_ = lambda a, i: np.quantile(a[:, i], .98); k = np.mean([(h_(up, i)-lo(up, i))/(h_(q, i)-lo(q, i)) for i in (0, 2)])*1.045*grow; mv = np.array([(h_(up, 0)+lo(up, 0))/2-k*(h_(q, 0)+lo(q, 0))/2, up[:, 1].max()+top*2.2-k*hi, (h_(up, 2)+lo(up, 2))/2-k*(h_(q, 2)+lo(q, 2))/2]); mv[0] = -k*(h_(q, 0)+lo(q, 0))/2
    W = V*k+mv; o = W-sk.c; r = np.linalg.norm(o, axis=1); d = o/r[:, None]; above = W[:, 1] > sk.eye[1]-.045; td = cKDTree(d[above]); rr = r[above]; w, j = td.query(d, 60); inner = np.quantile(np.where(w < .22, rr[j], np.nan) if False else rr[j], .12, axis=1); w2, j2 = cKDTree(d).query(d, 24); inner = inner[j2].mean(1)
    fade = sm(W[:, 1], sk.eye[1]-.075, sk.eye[1]-.010); fade = fade*sm(-np.abs(w[:, 0]), -.3, -.12); W = W+d*((sk.out(d)+top-inner)*fade)[:, None]; i = 0
    if flat < 1: o = W-sk.c; r = np.linalg.norm(o, axis=1); d = o/r[:, None]; s_ = sk.out(d); W = W+d*(np.minimum(0, (s_-r))*(1-flat)*fade)[:, None]   # less of it standing off the head
    for c in cards: n = c.P.shape[0]*c.P.shape[1]; c.P = W[i:i+n].reshape(c.P.shape); i += n
    return cards

def clear(cards, sk, gap=.0012, body=None):
    """Nothing under the skin; and roots that lie flat on it."""
    for c in cards:
        for _ in range(2):
            p = c.P.reshape(-1, 3); q, n, d = sk.skin(p); near = np.linalg.norm(p-q, axis=1) < .05; t = np.repeat(np.linspace(0, 1, len(c.P)), c.P.shape[1]); g = gap*(1+1.5*sm(t, 0, .3)); p = p+n*np.where(near & (d < g), g-d, 0)[:, None]; c.P = p.reshape(c.P.shape)
        if body is not None:
            p = c.P.reshape(-1, 3); w, j = body[0].query(p); d = ((p-body[1][j])*body[2][j]).sum(1); p = p+body[2][j]*np.where((w < .08) & (d < .006), .006-d, 0)[:, None]; c.P = p.reshape(c.P.shape)
    return cards

def strand(sk, i, flow, long, lift, rg, seg=4, wander=.10, stiff=.5, drop=.35):
    """The path of a lock from skin point i, combed along the flow."""
    p = sk.p[i].copy(); n = sk.n[i]; pts, ns = [], []; d0 = None; st = long/seg; j_ = rg.normal(size=3)*wander
    for k in range(seg+1):
        d = flow(p[None], n[None])[0]+j_; d = norm(d-n*(d@n)); d = d if d0 is None else norm(d+d0*stiff); pts.append(p+n*lift(k/seg)); ns.append(n); q = p+d*st; dd, kk = sk.t.query(q, 10); w = 1/(dd+.002); w /= w.sum(); n2 = norm(w@sk.n[kk]); pp = w@sk.p[kk]
        p, n = (q-n2*((q-pp)@n2), n2) if dd[0] < .03 else (q-np.array([0, st*drop, 0]), n); d0 = d
    return np.array(pts), np.array(ns)
def card(pts, ns, wide, s, a, b, rg, cols=2, taper=.35, twist=.12, cup=.0):
    d = norm(np.gradient(pts, axis=0)); w = norm(np.cross(d, ns)); t = np.linspace(0, 1, len(pts))[:, None]; tw = rg.normal()*twist; e = np.linspace(-1, 1, cols); e = e if rg.random() < .5 else -e; half = wide/2*(1-taper*t); return Card(np.stack([pts+(w*x+ns*tw*x)*half+ns*cup*(1-x*x) for x in e], 1), s, a, b)
def roots(sk, gap, rg, lo=.35, where=None):
    ok = np.flatnonzero(sk.h > lo); ok = ok[where(sk.p[ok], sk.n[ok])] if where is not None else ok; ok = rg.permutation(ok); P = sk.p[ok]; g = np.full(len(ok), True); t = cKDTree(P)
    for i, near in enumerate(t.query_ball_point(P, gap)):
        if g[i]: g[[j for j in near if j > i]] = False
    return ok[g]

def short(sk, flow, long, sides, rg, body=.006, gap=.0062, wide=.012, wave=0., stand=0.):
    """A man's hair: a close layer that hides the skin, one over it that has the shape, and single hairs that stray. long: on the crown, sides: over ears and nape."""
    out = []; low = np.quantile(sk.p[sk.h > .5][:, 1], .01); rim = cKDTree(sk.p[sk.h < .3])
    def lay(ix, k_, lift_, strips, wd, tips, seg=4, wan=.12):
        for i in ix:
            n, p = sk.n[i], sk.p[i]; t = sm(n[1], .10, .70)
            if p[1] < sk.eye[1]-.090: continue   # what is lower belongs to the barber
            e = rim.query(p)[0]; L = (sides+(long-sides)*t)*k_*rg.uniform(.75, 1.2); L = min(L, max(.010, p[1]-low+.012)); L *= .55+.45*sm(e, 0, .014); b = body*(.30+.70*t)*lift_*(.35+.65*sm(e, 0, .016)); wv = rg.uniform(0, 6.3); up = stand*t*sm(p[2]-sk.c[2], -.03, .06)
            pts, ns = strand(sk, i, flow, L, lambda q: .0004+b*math.sin(min(1, .12+q*.95)*2.35)+up*q*L, rg, seg, wan)
            if wave: s_ = norm(np.cross(norm(np.gradient(pts, axis=0)), ns)); q = np.linspace(0, 1, len(pts))[:, None]; pts = pts+s_*np.sin(wv+q*4.5)*wave*q+ns*np.cos(wv+q*5)*wave*.5*q
            s = strips[rg.integers(len(strips))]; a, b_ = tips; f = min(1., L/.05); out.append(card(pts, ns, wd*rg.uniform(.75, 1.25)*(.6+.4*f), s, a, b_, rg, twist=.16))
    lay(roots(sk, gap*.82, rg), .75, .45, (FINE, FINE2), wide, (.99, .02)); lay(roots(sk, gap*.92, rg), 1., 1., (FINE, FINE2, FINE2, FULL), wide*.95, (.99, .012), 5); lay(roots(sk, gap*2.0, rg), 1.12, 1.35, (WISP, LOOSE, B3), wide*.9, (.99, .012), 5, .22)
    edge = lambda p, n: rim.query(p)[0] < .010; lay(roots(sk, gap*.5, rg, .12, edge), .45, .30, (LOOSE, WISP, FINE2), wide*.6, (.99, .012), 3, .2)   # the hairline: thin, short, few
    return out

def drawn(sk, K, rg, gap=.0070, wide=.013, body=.0022, part=0., loose=.10):
    """Hair combed back from a parting and gathered at K."""
    out = []; rim = cKDTree(sk.p[sk.h < .3]); z0 = sk.c[2]
    def flow(p, n):
        k = K-p; z = (p[:, 2]-z0)/.1; top = sm(n[:, 1], .15, .75); s = np.tanh((p[:, 0]-part)/.004); return norm(norm(k)+np.stack([s*.95*sm(z, -.5, .3)*top, -.40*top*sm(z, -.2, .5)*(1-sm(z, .5, .9))+.6*sm(z, .5, .9)*(1-top), -.55*sm(z, .45, .9)], 1))
    def lay(ix, k_, lift_, strips, wd, tips, wan=.05):
        for i in ix:
            p = sk.p[i]; e = rim.query(p)[0]; L = np.linalg.norm(p-K); L = L*(1+.25*sm(L, .05, .15))*k_*rg.uniform(.85, 1.05)
            if L < .012: continue
            b = body*lift_*rg.uniform(.3, 1.); seg = int(np.clip(round(L/.022), 2, 8)); pts, ns = strand(sk, i, flow, L, lambda q: .0004+b*math.sin(min(1, q*1.05+.03)*3.0), rg, seg, wan, .35); f = min(1, L/.05); out.append(card(pts, ns, wd*rg.uniform(.8, 1.25)*(.5+.5*f)*(.6+.4*sm(e, 0, .010)), strips[rg.integers(len(strips))], .985, .985-.9*min(1, max(L/.16, .35)), rg, taper=.45, twist=.06))
    lay(roots(sk, gap, rg), 1., .6, (FINE, DENSE), wide, 0); lay(roots(sk, gap*1.1, rg), .95, 1.3, (FINE2, FULL, FINE), wide, 0); near = lambda p, n: (rim.query(p)[0] < .009); lay(roots(sk, gap*.62, rg, .3, near), .9, .5, (FINE2, LOOSE, FULL), wide*.8, 0); lay(roots(sk, gap*.8, rg, .12, near), .38, 2.2*loose*10, (WISP, HAIRS), wide*.7, 0, .30)
    pl = lambda p, n: (np.abs(p[:, 0]-part) < .009) & (n[:, 1] > .35) & (p[:, 2] > z0-.03); lay(roots(sk, gap*.5, rg, .3, pl), .5, .6, (MID, FULL), wide*.6, 0)
    for c in out: c.free = 0
    return out
def tie(G, back, knot, wear):
    """Buns, plaits and flowers from hair.py, on the shared page. -> v, n, uv, f, solid"""
    v, n, u, f, solid = wear(G, 'knot', knot=knot, back=back, only=True); q = u.copy(); row = np.minimum((u[:, 1]*4).astype(int), 3); c = u[:, 0]*3 % 1.
    for r, s in ((0, DENSE), (1, FULL), (2, WISP)): a, b = STRIP[s]; m = row == r; q[m, 0] = (.97-.9*c[m]); q[m, 1] = a+(b-a)*np.clip(u[m, 1]*4-r, 0, 1)
    m = row == 3; q[m, 1] = FOOT+(1-FOOT)*np.clip((u[m, 1]*4-3), .01, .99); return v, n, q, f, solid
def shade(V, own, sk):
    """How deep in the hair each point lies: 1 on the outside, dark inside. Counted from the hair that passes over it."""
    t = cKDTree(V); w, j = t.query(V, 48); o = V[j]-V[:, None]; q, n, d = sk.skin(V); hang = sm(V[:, 1], sk.eye[1]-.06, sk.eye[1]-.02)[:, None]; ax = V-np.array([0, 0, sk.c[2]+.005]); ax[:, 1] = 0; n = norm(n*hang+norm(ax)*(1-hang)); h = (o*n[:, None]).sum(-1); lat = np.sqrt(np.maximum((o*o).sum(-1)-h*h, 0)); over = ((h > .0012)*np.exp(-(lat/.006)**2)*np.minimum(h/.004, 1)).sum(1); return np.exp(-over*.30), n

def guides(cards, first=()):
    """A dozen real locks that the rest follow, as unlike each other as the head has them. first: paths that must be among them, a plait's own."""
    res = lambda m: (lambda s: np.stack([np.interp(np.linspace(0, s[-1], NN), s, m[:, k]) for k in range(3)], 1))(np.r_[0, np.cumsum(np.linalg.norm(np.diff(m, axis=0), axis=1))]); G = [res(np.asarray(m)) for m in first]; M = [c for c in cards if c.free > 0]
    if M:
        F = np.stack([res(c.mid) for c in M]); L = np.array([c.long for c in M]); X = F[:, [1, 3, 5, 7]].reshape(len(F), -1); ok = np.flatnonzero(L > np.quantile(L, .55)); pick = [ok[np.argmax(L[ok])]]
        while len(pick)+len(G) < NG: d = np.min([np.linalg.norm(X[ok]-X[i], axis=1) for i in pick], 0)*np.sqrt(L[ok]); pick.append(ok[np.argmax(d)])
        G += list(F[pick])
    G = np.array(G).reshape(-1, NN, 3); return G, np.linalg.norm(np.diff(G, axis=1), axis=2).sum(1)
def ride(p, arc, G, LG):
    """For points p that lie arc metres down their own lock: two guides, the share of the second, and how far down them."""
    t = np.minimum(arc[:, None]/LG[None], 1.); x = t*(NN-1); i = np.minimum(x.astype(int), NN-2); k = (x-i)[..., None]; g = np.arange(len(LG))[None]; at = G[g, i]*(1-k)+G[g, i+1]*k; d = np.linalg.norm(at-p[:, None], axis=-1); o = np.argsort(d, 1)[:, :2]; r = np.arange(len(p)); a, b = o[:, 0], o[:, -1]; da, db = d[r, a], d[r, b]; w = da**2/(da**2+db**2+1e-9); return a, b, w, t[r, a]*(1-w)+t[r, b]*w

def mesh(cards, sk, G, LG):
    """-> positions, normals, uv, faces (outer cards last), guide a, b, share, place along, shade"""
    V, U, F, A_, T_ = [], [], [], [], []; n0 = 0   # T_: whether it moves
    for c in cards:
        r, m = c.P.shape[:2]; V.append(c.P.reshape(-1, 3)); v0, v1 = STRIP[c.s]; e = np.linspace(.02, .98, m); arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c.mid, axis=0), axis=1))]; t = arc/max(arc[-1], 1e-6); u = c.a+(c.b-c.a)*t; U.append(np.stack([np.repeat(u, m), np.tile(v0+(v1-v0)*e, r)], 1)); i = np.arange(r*m).reshape(r, m)+n0; q = np.stack([i[:-1, :-1], i[:-1, 1:], i[1:, :-1], i[1:, 1:]], -1).reshape(-1, 4); F.append(np.concatenate([q[:, [0, 1, 2]], q[:, [1, 3, 2]]], 1).reshape(-1, 3)); A_.append(np.repeat(arc, m)); T_.append(np.full(r*m, float(c.free > 0))); n0 += r*m
    V, U, F, arc = np.concatenate(V), np.concatenate(U), np.concatenate(F), np.concatenate(A_); sh, out = shade(V, None, sk); g = np.cross(V[F[:, 1]]-V[F[:, 0]], V[F[:, 2]]-V[F[:, 0]]); g *= np.sign((g*out[F[:, 0]]).sum(1))[:, None]; N = np.zeros_like(V); np.add.at(N, F.ravel(), np.repeat(g, 3, 0)); N = norm(N); w, j = cKDTree(V).query(V, 24); N = norm(norm((N[j]*np.exp(-(w/.010)**2)[..., None]).sum(1))*.75+out*.5); sh = sh*np.repeat(np.random.default_rng(9).uniform(.62, 1., len(cards)), [c.P.shape[0]*c.P.shape[1] for c in cards]); a, b, w, t = ride(V, arc, G, LG) if len(LG) else (np.zeros(len(V), int), np.zeros(len(V), int), np.zeros(len(V)), np.zeros(len(V))); t = t*np.concatenate(T_); flip = (np.cross(V[F[:, 1]]-V[F[:, 0]], V[F[:, 2]]-V[F[:, 0]])*N[F[:, 0]]).sum(1) < 0; F[flip] = F[flip][:, ::-1]; return V, N, U, F, a, b, w, t, sh

def hull(V, sk):
    """All that is left of it across the street: its outline as a cap."""
    o = V-sk.c; r = np.linalg.norm(o, axis=1); t = cKDTree(o/r[:, None]); la, lo = np.linspace(1.5, -1.12, 10), np.linspace(0, 2*math.pi, 19); D = np.array([[(math.cos(a)*math.sin(b), math.sin(a), math.cos(a)*math.cos(b)) for b in lo] for a in la]); R = np.full(D.shape[:2], np.nan)
    for i in range(10):
        for j in range(19):
            k = t.query_ball_point(D[i, j], .16)
            if len(k) > 12: R[i, j] = np.quantile(r[k], .80)
    R[0] = np.nanmean(R[0]); P = sk.c+D*R[..., None]; i = np.arange(190).reshape(10, 19); q = np.stack([i[:-1, :-1], i[:-1, 1:], i[1:, :-1], i[1:, 1:]], -1).reshape(-1, 4); q = q[~np.isnan(R.ravel()[q]).any(1)]; F = np.concatenate([q[:, [0, 2, 1]], q[:, [1, 2, 3]]]); P, N = P.reshape(-1, 3), D.reshape(-1, 3); g = np.cross(P[F[:, 1]]-P[F[:, 0]], P[F[:, 2]]-P[F[:, 0]]); b = (g*N[F[:, 0]]).sum(1) < 0; F[b] = F[b][:, ::-1]; U = np.stack(np.meshgrid(np.linspace(.02, .62, 19), np.linspace(FOOT+.02, .98, 10)), -1).reshape(-1, 2); k, f = np.unique(F, return_inverse=True); return P[k], N[k], U[k], f.reshape(-1, 3)

MEN = dict(m_guard=dict(style='side', part=-.03, long=.044, sides=.016, body=.006), m_shirt=dict(style='side', long=.058, sides=.020, body=.0085), m_polo=dict(style='side', part=-.030, long=.075, sides=.026, body=.013, wave=.0022), m_tee=dict(style='side', part=-.03, long=.040, sides=.013, body=.0065), m_old=dict(style='back', long=.046, sides=.018, body=.006), m_old2=dict(style='back', long=.052, sides=.020, body=.008), b_shirt=dict(style='mop', long=.055, sides=.028, body=.008), b_tee=dict(style='side', long=.055, sides=.022, body=.010, wave=.0025))
SETS = dict(w_kameez=('hairmid', {}), w_jeans=('hairlong', dict(flat=.50, grow=.94)), g_tee=('hairpony', {}))   # heads that wear an artist's set
TINT = dict(m_guard=(.20, .20, .205), m_old=(.44, .435, .42), w_granny=(.40, .395, .385), m_old2=(.055, .048, .043), b_tee=(.032, .019, .012)); INK = (.026, .0195, .0160)
def grow(name, sk, G, back, knot, glbs):
    """The hair of one head: cards, solid parts, and the paths that lead them."""
    import hair as H; rg = np.random.default_rng(sum(map(ord, name))); solid, first = None, []
    if name in MEN: d = dict(MEN[name]); f = H.flow(d.pop('style'), sk.c, d.pop('part', .034)); C = prune(clear(short(sk, f, rg=rg, **d), sk, .0006), sk, 11000)
    elif name in SETS:
        f, d = SETS[name]; C = clear(fit(load(f'{glbs}/{f}.glb', A), sk, **d), sk); over = lambda q: (np.abs(q[:, 0]) > .040) & (q[:, 1] < sk.eye[1]+.002) & (q[:, 1] > sk.eye[1]-.090) & (q[:, 2] > sk.c[2]-.016); ear = [f == 'hairpony' and over(c.P.reshape(-1, 3)).mean() > .12 for c in C]; C = prune([c for c, e in zip(C, ear) if not e], sk, 9000)
    else:
        K = G.c+[0, knot-.042, -.10]; _, j = G.t.query(K); n = norm(G.n[j]*[0, 1, 1]); K = np.array([0, K[1], G.p[j][2]]); C = prune(clear(drawn(sk, K+n*.004, rg), sk, .0005), sk, 8000)
        if back: solid = tie(G, back, knot, H.wear); first = [back['path'](K, n)] if 'path' in back else []
    return C, solid, first

def page(A_png, B_png, solid):
    """The strands: how light each is beside its neighbours, and its cover. 1024 x 1024, lying down."""
    from PIL import Image
    from scipy.ndimage import distance_transform_edt
    def cut(p, x0, x1, w):
        I = np.asarray(Image.open(p).convert('RGBA')).astype(np.float32)/255.; q = I[:, int(x0*1024)-3:int(x1*1024)+3]; l, a = q[..., 0], q[..., 3]; k = a > .5; med = np.median(l[k]); sd = max(np.quantile(l[k], .9)-np.quantile(l[k], .1), 1e-3); l = np.clip(1+(l-med)/sd*.9, .45, 2.1); i = distance_transform_edt(~k, return_distances=False, return_indices=True); l = l[i[0], i[1]]; f = lambda z: np.asarray(Image.fromarray(z).resize((w, 1024), Image.LANCZOS)); return np.clip(f(l)/2.2, 0, 1), np.clip(f(a)*1.12, 0, 1)
    S_ = [cut(A_png, a, b, w) for (a, b), w in zip(A, WIDE)]+[cut(B_png, a, b, w) for (a, b), w in zip(B, WIDE[6:])]; two = lambda p, r, q, t: (lambda u, v: tuple(np.concatenate([x, y[:, ::-1]], 1) for x, y in zip(u, v)))(cut(p, *r, 48), cut(q, *t, 48)); S_ += [two(A_png, A[0], B_png, B[0]), two(A_png, A[1], A_png, A[4])]
    rg = np.random.default_rng(11); from scipy.ndimage import gaussian_filter1d as g1
    def clumps(l, a, k):   # hair goes in clumps: some lighter, some darker, each ending where it likes
        w = l.shape[1]; n = lambda q: (lambda z: (z-z.mean())/z.std())(g1(rg.normal(size=w+40), q)[20:-20]); m = np.clip(1+.26*n(1.1)+.24*n(3.5), .35, 1.9); u = np.linspace(0, 1, 1024)[:, None]; drift = 1+.18*np.sin(u*rg.uniform(3, 7)+n(5)*2.); end = np.clip(.05+k*(.13*n(1.6)+.09*n(4.)), 0, .5); gap = np.clip(.9-.55*k*sm(.42-u, 0, .42)*(n(1.8) > .35), 0, 1)/.9; start = np.clip(.985-np.abs(.075*n(.8)+.05*n(2.5)), .72, .985); return np.clip(l*m*drift, .05, 1), a*sm(u, end, end+.10)*gap*(1-sm(u, start-.035, start))   # nor do they all come out of the skin on one line
    S_ = [clumps(l, a, 1. if i in (FINE, FINE2) else .35) if i not in (HAIRS, B4, WISP) else (l, a) for i, (l, a) in enumerate(S_)]
    top = int(1024*FOOT); L, Al = np.zeros((top, 1024), np.float32), np.zeros((top, 1024), np.float32)
    for (l, a), (v0, v1) in zip(S_, STRIP): y = int(round(v0*1024)); L[y:y+l.shape[1]] = l.T; Al[y:y+l.shape[1]] = a.T
    n = 1024-top; q = np.asarray(Image.fromarray((solid*255).astype(np.uint8)).resize((1024, n), Image.LANCZOS)); out = np.zeros((1024, 1024, 4), np.uint8); out[:len(L), :, :3] = (L**(1/2.2)*255).astype(np.uint8)[..., None]; out[:len(L), :, 3] = (Al*255).astype(np.uint8); out[len(L):, :, :3] = q; out[len(L):, :, 3] = 255; return out

if __name__ == '__main__':   # the page of strands every head shares: locks.py HAIR_GLB_DIR OUT.png
    import sys, io, hair
    def pic(name):
        b = open(f'{sys.argv[1]}/{name}.glb', 'rb').read(); m = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20+m]); D = b[28+m:]; v = j['bufferViews'][j['images'][0]['bufferView']]; o = v.get('byteOffset', 0); return io.BytesIO(D[o:o+v['byteLength']])
    from PIL import Image
    solid = hair.strip(np.array([.4, .4, .4]), 192, 1024, False)[0][96:]
    Image.fromarray(page(pic('hairlong'), pic('hairosiris'), np.clip(solid, 0, 1)**(1/2.2))).save(sys.argv[2])
