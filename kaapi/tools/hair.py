"""Hair, grown: ribbons of strands rooted all over the scalp, combed along a flow over the skull, thinning out to single hairs at the
hairline. Also buns, plaits and strings of jasmine. Everything is painted from one strip of strands at the foot of the head's page."""
import math, numpy as np
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter
norm = lambda a: a/np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9); sm = lambda x, a, b: (lambda t: t*t*(3-2*t))(np.clip((x-a)/(b-a), 0, 1))
ROWS, COLS, LASH = 4, 3, 64   # strips of strands: rows x columns, under a band of LASH dots that keeps the eyelashes
SWATCH = [(.86, .84, .74), (.30, .42, .14), (.62, .05, .06), (.78, .50, .12)]   # jasmine, its stalk, ribbon, gold
def strip(hue, hh, PG, even=False, seed=3):
    """The strands themselves: linear colour and cover, (hh-LASH) x PG. Two rows of ribbons, one of wisps, one solid for ropes of hair."""
    rg = np.random.default_rng(seed); H = hh-LASH; q = 4; W, h = PG//COLS, H//ROWS; col = np.zeros((H, PG, 3)); al = np.zeros((H, PG)); hue = np.asarray(hue)
    for r in range(ROWS):
        for c in range(COLS):
            if r == 3 and c == 2:
                for i, s in enumerate(SWATCH): x0 = c*W+i*W//4; col[r*h:, x0:x0+W//4+2] = s; al[r*h:, x0:x0+W//4+2] = 1
                continue
            A = np.zeros((h*q, W)); C = np.zeros((h*q, W)); u = np.linspace(0, 1, W); Y = np.arange(h*q)[:, None]; n = [(56, 44, 34), (50, 38, 28), (15, 10, 7), (70, 70, 0)][r][c]; mid = h*q/2
            for i in range(n):
                y0 = rg.uniform(.05, .95)*h*q if r < 3 else rg.uniform(0, 1)*h*q; pinch = rg.uniform(.25, .78) if r < 3 else 0; clump = mid+(round((y0-mid)/(h*q/3.2))*(h*q/3.2)); mid_ = 1-abs(2*y0/(h*q)-1)**1.6; a, b = (rg.uniform(0, .10), np.clip(.40+.60*mid_*rg.uniform(.75, 1.)+rg.uniform(-.10, .10), .34, .99)) if r < 2 else (rg.uniform(0, .25), rg.uniform(.45, .98)) if r == 2 else (-1, 2)
                y = y0+(clump-y0)*pinch*u**1.6+np.sin(u*rg.uniform(2, 7)+rg.uniform(0, 6))*h*q*rg.uniform(.01, .045); w = rg.uniform(1.6, 3.4)*(1-.75*sm(u, b-.40, b)); e = sm(u, a, a+.04)*(1-sm(u, b-.10, b)) if r < 3 else np.ones(W); k = np.clip(w-np.abs(Y-y), 0, 1)*e; shade = rg.lognormal(0, .16 if even else .34)*(rg.uniform(1.6, 2.6) if rg.random() < .10 else 1)
                C = np.where(k > .5*A, C*(1-k)+shade*k, C); A = np.maximum(A, k)
            if r == 3: C = np.where(A > .3, C, .35); A[:] = 1
            A = A.reshape(h, q, W).mean(1); C = C.reshape(h, q, W).mean(1)/np.maximum(A, .15); root = (.8 if even else .55)+(.2 if even else .45)*sm(u, 0, .35) if r < 3 else 1.; tip = 1+.30*sm(u, .5, 1.) if r < 3 else 1.; s = slice(r*h, r*h+h), slice(c*W, c*W+W); g = rg.random((h, 1)); g = np.repeat(g, W, 1)
            t = hue*(np.clip(C, .25, 3.)*root*tip)[..., None]; col[s] = t; al[s] = np.clip(A*(1.25 if r < 2 else 1.1), 0, 1)
    solid = al > .5; from scipy.ndimage import distance_transform_edt; i = distance_transform_edt(~solid, return_distances=False, return_indices=True); return np.clip(col[i[0], i[1]], 0, 1), al
class Grow:
    def __init__(s, P, N, f, uv, hm, face, seed=1, reach=.17):
        """P, N, f, uv: the head; hm: where on its texture hair grows, 0..1."""
        s.rg = np.random.default_rng(seed); a = P[f]; ar = np.linalg.norm(np.cross(a[:, 1]-a[:, 0], a[:, 2]-a[:, 0]), axis=1); k = s.rg.choice(len(f), 60000, p=ar/ar.sum()); b = s.rg.dirichlet((1, 1, 1), 60000); s.p = np.einsum('ij,ijk->ik', b, a[k]); s.n = norm(np.einsum('ij,ijk->ik', b, N[f[k]])); u = np.einsum('ij,ijk->ik', b, uv[f[k]]); TS = hm.shape[0]; s.h = hm[np.clip(((1-u[:, 1])*TS).astype(int), 0, TS-1), np.clip((u[:, 0]*TS).astype(int), 0, TS-1)]
        s.eye = face['LEye'][1:]; s.c = np.array([0, s.eye[0]+.042, s.eye[1]-.088]); out = s.p-s.c; k = ((s.n*out).sum(1) > 0) & (np.linalg.norm(out, axis=1) < reach); s.p, s.n, s.h = s.p[k], s.n[k], s.h[k]
        o = s.p-s.c; r = np.linalg.norm(o, axis=1); _, j = cKDTree(o/r[:, None]).query(o/r[:, None], 40, distance_upper_bound=.06); r_ = np.r_[r, 0]; k = (r > r_[j].max(1)-.0045) | (r > .15); s.p, s.n, s.h = s.p[k], s.n[k], s.h[k]   # only the outermost of nested shells
        s.t = cKDTree(s.p); _, j = s.t.query(s.p, 24); s.n = norm(s.n[j].mean(1)); s.h = s.h[j[:, :10]].mean(1); d, _ = cKDTree(s.p[s.h < .3]).query(s.p) if (s.h < .3).any() else (np.ones(len(s.p)), 0); s.rim = d; s.V, s.N, s.U, s.F, s.K, s.n0 = [], [], [], [], [], 0
    def add(s, v, n, u, f, solid=True): s.K.append(np.full(len(f), solid)); s.V.append(v); s.N.append(n); s.U.append(u); s.F.append(np.asarray(f)+s.n0); s.n0 += len(v)
    def roots(s, gap, lo=.35, where=None):   # no two nearer than gap, in random order
        ok = np.flatnonzero(s.h > lo) if where is None else np.flatnonzero((s.h > lo) & where(s.p, s.n)); ok = s.rg.permutation(ok); P = s.p[ok]; g = np.full(len(ok), True); t = cKDTree(P)
        for i in range(len(ok)):
            if g[i]:
                for j in t.query_ball_point(P[i], gap):
                    if j > i: g[j] = False
        return ok[g]
    def lock(s, i, flow, long, lift, wide, row, seg=3, wave=0., stiff=0., kind=None):
        """One ribbon from root i: along the flow, held off the scalp by lift(t)."""
        p = s.p[i].copy(); n = s.n[i]; pts, nr = [], []; d0 = None; st = long/seg; ph = s.rg.uniform(0, 6.3); j_ = s.rg.normal(size=3)*.10
        for k in range(seg+1):
            t = k/seg; d = flow(p[None], n[None])[0]+j_; d = d-n*(d@n); d = norm(d); d = d if d0 is None else norm(d+d0*stiff); w = norm(np.cross(d, n)); pts.append(p+n*lift(t)+w*wave*math.sin(ph+t*5)*t); nr.append((n, d)); q = p+d*st; dd, kk = s.t.query(q, 6); w_ = 1/(dd+.002); w_ /= w_.sum(); n2 = norm(w_@s.n[kk]); pp = w_@s.p[kk]
            p = q-n2*((q-pp)@n2) if dd[0] < .03 else q+np.array([0, -st*.35, 0]); n = n2 if dd[0] < .03 else n; d0 = d
        s.ribbon(np.array(pts), np.array([a for a, _ in nr]), wide, row, kind)
    def ribbon(s, pts, n, wide, row, col=None):
        m = len(pts); d = norm(np.gradient(pts, axis=0)); w = norm(np.cross(d, n)); r = s.rg; t = np.linspace(0, 1, m)[:, None]; tw = r.normal()*.18; half = wide/2*(1-.25*t); L, R = pts-w*half+n*tw*half, pts+w*half-n*tw*half; c = r.integers(0, COLS) if col is None else col; fl = r.random() < .5; v0, v1 = (.06, .94) if fl else (.94, .06); u = (c+.01+.98*t[:, 0])/COLS
        V = np.stack([L, R], 1).reshape(-1, 3); a = .45; Nn = np.stack([norm(n-w*a), norm(n+w*a)], 1).reshape(-1, 3); U = np.stack([np.stack([u, np.full(m, (row+v0)/ROWS)], 1), np.stack([u, np.full(m, (row+v1)/ROWS)], 1)], 1).reshape(-1, 2); F = []
        for k in range(m-1): a_ = 2*k; F += [(a_, a_+1, a_+2), (a_+1, a_+3, a_+2)]
        F = np.array(F); g = np.cross(V[F[0, 1]]-V[F[0, 0]], V[F[0, 2]]-V[F[0, 0]]); F = F if g@n[0] > 0 else F[:, ::-1]; s.add(V, Nn, U, F, False)
    def rope(s, path, up, r, twist=6., sides=6, wide=1., taper=0.):   # a solid hank of hair along a path
        m = len(path); d = norm(np.gradient(path, axis=0)); a = norm(np.cross(up, d)); b = np.cross(d, a); th = np.linspace(0, 2*math.pi, sides+1); t = np.linspace(0, 1, m); rr = r*(1-taper*t**4)*np.minimum(1, .35+np.minimum(t, 1-t)*14); o = np.cos(th)[None, :, None]*a[:, None]*wide+np.sin(th)[None, :, None]*b[:, None]; V = path[:, None]+o*rr[:, None, None]; L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]; u = ((L/.12) % 1.)
        u = np.abs((L/.09) % 2-1)*.64+.01; vv = np.abs((th/(2*math.pi)*2+0) % 2-1)*.9+.05; U = np.stack([np.repeat(u[:, None], sides+1, 1), np.repeat((3+vv[None])/ROWS, m, 0)], -1); F = []
        for i in range(m-1):
            for j in range(sides): q = i*(sides+1)+j; F += [(q, q+1, q+sides+1), (q+1, q+sides+2, q+sides+1)]
        V = V.reshape(-1, 3); F = np.array(F); c = V[F].mean(1); g = np.cross(V[F[:, 1]]-V[F[:, 0]], V[F[:, 2]]-V[F[:, 0]]); mid = np.repeat(path, sides+1, 0)[F].mean(1); F = F if ((c-mid)*g).sum() > 0 else F[:, ::-1]; s.add(V, norm(o.reshape(-1, 3)), U.reshape(-1, 2), F)
    def bead(s, c, ax, r, long, sw, sides=5):   # a bud, a ribbon knot
        ax = norm(ax); a = norm(np.cross(ax, [.3, 1, .2])); b = np.cross(ax, a); th = np.arange(sides)/sides*2*math.pi; ring = lambda k, h: c+ax*h+(np.cos(th)[:, None]*a+np.sin(th)[:, None]*b)*k; V = np.vstack([c-ax*long*.5, ring(r*.55, -long*.25), ring(r, long*.12), c+ax*long*.5]); F = []; n = sides
        for i in range(n): j = (i+1) % n; F += [(0, 1+j, 1+i), (1+i, 1+j, 1+n+i), (1+j, 1+n+j, 1+n+i), (1+n+i, 1+n+j, 1+2*n)]
        F = np.array(F); g = np.cross(V[F[:, 1]]-V[F[:, 0]], V[F[:, 2]]-V[F[:, 0]]); F = F if ((V[F].mean(1)-c)*g).sum() > 0 else F[:, ::-1]; u = np.full((len(V), 2), [(2+(sw+.5)/4)/COLS, 3.5/ROWS]); u[0] = u[1] = u[2] = [(2+((1 if sw == 0 else sw)+.5)/4)/COLS, 3.5/ROWS]; s.add(V, norm(V-c), u, F)
    def done(s): return np.concatenate(s.V), np.concatenate(s.N), np.concatenate(s.U), np.concatenate(s.F), np.concatenate(s.K)
# ---- ways of wearing it. Each gives a flow over the skull: where a hair lying at p, on skin facing n, is combed to
def flow(style, c, part=.034):
    def f(p, n):
        q = (p-c)/.1; x, y, z = q.T; top = sm(n[:, 1], .15, .75); fr = sm(z, .15, .9)*sm(n[:, 1], -.2, .5); s = np.tanh((p[:, 0]-part)/.007)
        if style == 'side': g = np.stack([s*(1.1*top+.15), -1.0*(1-top)+.15*top, -.38-.35*fr], 1)
        elif style == 'back': g = np.stack([.25*x, -.75*(1-top)+.1*top, -1.*np.ones(len(x))], 1)
        elif style == 'crop': g = np.stack([.25*x, -.9*(1-top), .75*top*np.ones(len(x))-.15], 1)
        elif style == 'fall': w_ = sm(z, .1, .5)*(1-sm(np.abs(p[:, 0]), .045, .068)); g = np.stack([s*(1.0*top+.10+.9*w_), -1.+.9*top+w_*1.15*(1-top), -.30*top-.45*w_], 1)
        elif style == 'mop': g = np.stack([.55*s*top, -1.*(1-top)-.15, sm(z, -.5, .1)*1.1*top-.10], 1)
        else:   # drawn to a knot behind, from a middle parting
            K = c+[0, style[1]-.042, -.082]; k = K-p; g = norm(k)*1.+np.stack([np.tanh(p[:, 0]/.004)*.75*sm(z, -.45, .3)*top, -.35*top*sm(z, -.2, .5)*(1-sm(z, .45, .85))+1.1*sm(z, .45, .9)*(1-top), -.9*sm(z, .45, .9)], 1)
        return norm(g)
    return f
def front(G, f, gap, reach=.024):   # roots with bare skin upstream of them: nothing else will cover these
    def w(p, n): d = f(p, n); d = norm(d-n*(d*n).sum(1)[:, None]); return G.h[G.t.query(p-d*reach)[1]] < .35
    w2 = lambda p, n: (p[:, 2] > G.c[2]+.02) & (n[:, 1] > .1)   # and the tuft over the brow
    return np.r_[G.roots(gap, .30, w), G.roots(gap*.95, .5, w2)]
def wear(G, style, long=.05, sides=.025, body=.006, gap=.0085, wide=.013, wave=0., part=.034, knot=None, back=None, only=False):
    """Cover the scalp. long: on top, sides: over the ears and nape; body: how far it stands off. Returns v, n, uv, f and which faces are solid."""
    f = flow(style if knot is None else ('knot', knot), G.c, part); rg = G.rg; low = G.p[G.h > .5][:, 1].min()
    if only: pass
    elif knot is None:
        for i in G.roots(gap*(.80 if long < .09 else .92)):
            n, p, e = G.n[i], G.p[i], G.rim[i]; t = sm(n[1], .05, .65)
            if style == 'fall' and p[1] < G.eye[0]-.07 and p[2] > G.c[2]-.02 and abs(p[0]) < .06: continue   # the throat
            L = (sides+(long-sides)*t)*rg.uniform(.8, 1.15); L = min(L, max(.035, p[1]-low+.03)); b = body*(.35+.65*t)*rg.uniform(.35, 1.)*(sm(e, 0, .012)*.6+.4); edge = e < .007
            L *= rg.uniform(1.1, 1.35); G.lock(i, f, L*(.75 if edge else 1), lambda k: .0006+b*math.sin(min(1, k*1.15)*2.2)*(1.05 if t > .5 else .8), wide*min(1, max(.55, L/.05))*(.75 if edge else 1)*rg.uniform(.8, 1.2), 2 if edge else rg.integers(0, 2), 3, wave, .5)
        for i in front(G, f, gap*.62): t = sm(G.n[i][1], .05, .65); b = body*(.35+.65*t); G.lock(i, f, (sides+(long-sides)*t)*rg.uniform(.6, 1.), lambda k: .0006+b*math.sin(min(1, k*1.15)*2.2), wide*rg.uniform(.7, 1.), rg.integers(0, 2), 3, wave, .5)
        for i in G.roots(gap*.62, .12, lambda p, n: (p[:, 2] > G.c[2]-.02)): 
            if G.rim[i] < .006: G.lock(i, f, rg.uniform(.010, .020), lambda k: .0003+.0016*k, .006, 2, 2, 0, .3)
    else:
        for i in G.roots(gap):
            p, e = G.p[i], G.rim[i]; d = np.linalg.norm(p-(G.c+[0, knot-.042, -.082])); L = min(long, d*.85)*rg.uniform(.7, 1.1); edge = e < .006
            G.lock(i, f, max(L, .012), lambda k: .0004+body*rg.uniform(.3, 1)*math.sin(k*3.0), wide*rg.uniform(.8, 1.2), 2 if edge else rg.integers(0, 2), 3, wave, .4)
        for i in front(G, f, gap*.6): L = rg.uniform(.7, 1.)*min(long, .06); G.lock(i, f, L, lambda k: .0004+body*.7*math.sin(k*3.0), wide*rg.uniform(.6, 1.), rg.integers(0, 2), 3, wave, .4)
        for i in G.roots(gap*.5, .3, lambda p, n: (np.abs(p[:, 0]) < .011) & (n[:, 1] > .35) & (p[:, 2] > G.c[2]-.03)): G.lock(i, f, rg.uniform(.025, .045), lambda k: .0003+body*.6*math.sin(k*3.0), wide*rg.uniform(.5, .8), rg.integers(0, 2), 3, 0, .4)
        for i in G.roots(gap*.55, .12, lambda p, n: (p[:, 2] > G.c[2]-.01)):
            if G.rim[i] < .005: G.lock(i, f, rg.uniform(.012, .030), lambda k: .0003+rg.uniform(.001, .004)*k, .006, 2, 2, .002, .3)
    if knot is not None and back is not None:
        K = G.c+[0, knot-.042, -.10]; d, j = G.t.query(K); n = norm(G.n[j]*[0, 1, 1]); K = np.array([0, K[1], G.p[j][2]]); side = np.array([1., 0, 0]); up = np.cross(side, n)
        if back['kind'] == 'gajra':   # jasmine round the knot they already have
            z0 = G.eye[1]-.183; q = G.p[G.p[:, 2] < z0]; C = np.array([0, *q.mean(0)[1:]]); H_ = np.array([0, *G.c[1:]]); ax = norm(C-H_); u_ = np.cross([1., 0, 0], ax); u_ = u_*np.sign(u_[1]); al = (G.p-C)@ax; base = C+ax*back.get('at', -.033)
            for row_ in range(3):
                pl = base+ax*.0058*(row_-1); sl = np.abs((G.p-pl)@ax) < .006; o = G.p[sl]-pl; an = np.arctan2(o@u_, o[:, 0]); ra = np.hypot(o@u_, o[:, 0])
                for a in np.linspace(-.85, math.pi+.85, 46)+row_*.05+rg.normal()*.02: k = np.abs((an-a+math.pi) % (2*math.pi)-math.pi) < .25; r_ = np.quantile(ra[k], .8) if k.any() else np.quantile(ra, .8); d_ = np.cos(a)*np.array([1., 0, 0])+np.sin(a)*u_; G.bead(pl+d_*(r_+.0050)+rg.normal(size=3)*.0018, d_+ax*(row_-1)*.8+rg.normal(size=3)*.6, rg.uniform(.0034, .0046), rg.uniform(.010, .014), 0)
        if back['kind'] == 'bun':   # a rope coiled on itself, and stray hair over it
            R_ = back.get('r', .036); C = K+n*R_*.55; t = np.linspace(0, 1, 46); a = t*2*math.pi*2.35; rr = R_*(.66-.60*t); path = C+np.cos(a)[:, None]*side*rr[:, None]+np.sin(a)[:, None]*up*rr[:, None]*1.05+n*(t[:, None]*R_*.42); G.rope(path, np.repeat(n[None], 46, 0), R_*.44, sides=8)
            for _ in range(54):
                a0 = rg.uniform(0, 6.283); q0 = rg.uniform(.35, .95); a = a0+np.linspace(0, rg.uniform(.6, 1.3), 4); h = np.sqrt(max(0, 1-q0**2)); rad = R_*1.08*q0; pts = C+np.cos(a)[:, None]*side*rad+np.sin(a)[:, None]*up*rad*1.05+n*(R_*.95*h+.002); nn = norm(pts-C+n*R_*.15); G.ribbon(pts, nn, .012, rg.integers(0, 3))
            if back.get('flowers'):   # jasmine, two rows, round the upper half and more
                for row_ in range(3):
                    m = 34; aa = np.linspace(-.6, math.pi+.6, m) if back['flowers'] < 2 else np.linspace(0, 2*math.pi, m, endpoint=False)
                    for a in aa+row_*.05: o = np.cos(a)*side+np.sin(a)*up*1.05; c = C+o*(R_*1.12+.003*(row_ % 2))+n*(-.013+.0085*row_); G.bead(c+rg.normal(size=3)*.0012, o+n*(row_-1)*.7+rg.normal(size=3)*.35, .0036, .0125, 0)
        if back['kind'] == 'tail':   # let fall from a band
            tr = back['path'](K, n); L = np.linalg.norm(np.diff(tr, axis=0), axis=1).sum(); d = norm(np.gradient(tr, axis=0)); a_ = norm(np.cross(d, [0, 0, -1.])); b_ = np.cross(a_, d); t = np.linspace(0, 1, len(tr)); core = .012+.012*np.sin(np.clip(t*1.1, 0, 1)*math.pi)
            G.rope(tr[:-3], b_[:-3], .013, sides=6, wide=1.35, taper=.5)
            for _ in range(130):
                a = rg.uniform(0, 6.283); r0 = rg.uniform(.75, 1.1); w0 = rg.normal(size=2)*.004; k0 = rg.uniform(0, .45); idx = np.linspace(k0*(len(tr)-1), (len(tr)-1)*min(1, k0+rg.uniform(.45, .7)), 6); at = lambda A: np.stack([np.interp(idx, np.arange(len(tr)), A[:, j]) for j in range(3)], 1); cr = np.interp(idx, np.arange(len(tr)), core)[:, None]; o = math.cos(a)*at(a_)*1.35+math.sin(a)*at(b_); G.ribbon(at(tr)+o*cr*r0+at(a_)*np.linspace(0, w0[0], 6)[:, None]*2, norm(o), .013, rg.integers(0, 2))
            for q in np.linspace(0, 6.283, 9)[:-1]: G.bead(tr[2]+(math.cos(q)*a_[2]*1.2+math.sin(q)*b_[2])*.013, d[2], .0045, .012, back.get('tie', 2))
        if back['kind'] == 'plait':
            tr = back['path'](K, n); m = len(tr); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(tr, axis=0), axis=1))]; r_ = back.get('r', .0135); d = norm(np.gradient(tr, axis=0)); fwd = np.array([0, 0, -1.]); a_ = norm(np.cross(d, fwd)); b_ = np.cross(a_, d); th = L/(r_*6.2)*2*math.pi; shrink = 1-.45*(L/L[-1])**1.5
            for k in range(3): w = th+k*2*math.pi/3; G.rope(tr+a_*(np.sin(w)*r_*1.05*shrink)[:, None]+b_*(np.sin(2*w)*r_*.55*shrink)[:, None], b_, r_*.95, sides=6, taper=.6)
            e = tr[-1]
            for sg in range(8): G.bead(tr[-4]+norm(np.array([math.cos(sg*.785), .2, math.sin(sg*.785)]))*.007, np.array([math.cos(sg*.785), .1, math.sin(sg*.785)]), .0045, .016, back.get('tie', 2))
            for _ in range(10): q = e+rg.normal(size=3)*[.003, 0, .003]; G.ribbon(np.array([q+[0, .01, 0], q+d[-1]*.02+rg.normal(size=3)*.004, q+d[-1]*.045+rg.normal(size=3)*.008]), np.repeat(norm(rg.normal(size=3)*[1, 0, 1])[None], 3, 0), .010, rg.integers(0, 2))
            if back.get('flowers'):
                for a in np.linspace(-.3, math.pi+.3, 22):
                    for row_ in range(2): o = np.cos(a)*side+np.sin(a)*up; G.bead(K+n*(.006+row_*.008)+o*.030+rg.normal(size=3)*.0012, o+n*.5+rg.normal(size=3)*.35, .0036, .0125, 0)
    return G.done()
