"""Cut, sew, comb and adorn: the parts of the townspeople that make them people of the Deccan. Used by folk.py."""
import math, numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates
from scipy.spatial import cKDTree
norm = lambda a: a/np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)
def clip(f, val, *arr):
    """Keep the part of a mesh where val >= 0, cutting triangles cleanly on the line."""
    n = len(val); s = val >= 0; k = s[f].sum(1); keep = [f[k == 3]]; ea, eb = [], []
    def new(a, b): ea.append(a); eb.append(b); return len(ea)-1
    one, two = f[k == 1], f[k == 2]; add = []
    if len(one): r = s[one].argmax(1); i = np.arange(len(one)); a, b, c = one[i, r], one[i, (r+1) % 3], one[i, (r+2) % 3]; add.append(('1', a, b, c))
    if len(two): r = (~s[two]).argmax(1); i = np.arange(len(two)); a, b, c = two[i, r], two[i, (r+1) % 3], two[i, (r+2) % 3]; add.append(('2', a, b, c))
    E = np.concatenate([np.concatenate([np.stack([a, b], 1), np.stack([a, c], 1)]) for _, a, b, c in add]) if add else np.zeros((0, 2), int); u, inv = np.unique(np.sort(E, 1), axis=0, return_inverse=True); inv = inv.reshape(-1)+n; t = val[u[:, 0]]/(val[u[:, 0]]-val[u[:, 1]]) if len(u) else np.zeros(0); o = 0
    for kd, a, b, c in add:
        m = len(a); ab, ac = inv[o:o+m], inv[o+m:o+2*m]; o += 2*m
        if kd == '1': keep.append(np.stack([a, ab, ac], 1))
        else: keep += [np.stack([ab, b, c], 1), np.stack([ab, c, ac], 1)]
    f = np.concatenate(keep); arr = [np.concatenate([x, x[u[:, 0]]+(x[u[:, 1]]-x[u[:, 0]])*t.reshape(-1, *[1]*(x.ndim-1))]) for x in arr]; q, i = np.unique(f, return_inverse=True); return (i.reshape(-1, 3), *[x[q] for x in arr])
def border(f):
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); u, i, c = np.unique(np.sort(e, 1), axis=0, return_index=True, return_counts=True); return e[i[c == 1]]
def loops(f):
    """Boundary loops as ordered vertex lists."""
    nx = {a: b for a, b in border(f)}; out = []
    while nx:
        a = next(iter(nx)); l = [a]; b = nx.pop(a)
        while b in nx: l.append(b); b = nx.pop(b)
        out.append(np.array(l))
    return out
class Envelope:
    """How far the body reaches from the spine's axis, by angle and height."""
    def __init__(s, pts, c, nb=72):
        s.c, s.nb = c, nb; a = np.arctan2(pts[:, 0]-c[0], pts[:, 2]-c[2]); r = np.hypot(pts[:, 0]-c[0], pts[:, 2]-c[2]); i = ((a/(2*np.pi)+.5)*nb).astype(int) % nb; j = np.clip((pts[:, 1]/.02).astype(int), 0, 119); g = np.zeros((nb, 120)); np.maximum.at(g, (i, j), r)
        for _ in range(3): h = np.maximum.reduce([np.roll(g, 1, 0), np.roll(g, -1, 0)]); g = np.where(g == 0, h, g)
        for _ in range(4): h = np.maximum(np.pad(g, ((0, 0), (1, 0)))[:, :-1], np.pad(g, ((0, 0), (0, 1)))[:, 1:]); g = np.where(g == 0, h, g)
        s.g = gaussian_filter(np.maximum.reduce([g, np.roll(g, 1, 0), np.roll(g, -1, 0)]), (1.2, .8), mode=('wrap', 'nearest'))
    def __call__(s, a, y): return map_coordinates(np.concatenate([s.g, s.g[:1]]), [((a/(2*np.pi)+.5)*s.nb-.5) % s.nb, np.clip(y/.02-.5, 0, 119)], order=1, mode='nearest')
def rows(ring, env, y1, slack, flare=0., dy=.0125, relax=.25, pleat=None):
    """Carry a ring of cloth down to height y1, letting it fall straight from whatever is widest above."""
    c = env.c; a = np.arctan2(ring[:, 0]-c[0], ring[:, 2]-c[2]); r = np.hypot(ring[:, 0]-c[0], ring[:, 2]-c[2]); y0 = ring[:, 1]; n = max(2, int(math.ceil((y0.mean()-y1)/dy))); out = [ring]; r0 = r.copy()
    for k in range(1, n+1):
        t = k/n; y = y0*(1-t)+y1*t; r = np.maximum(r-relax*(y0.mean()-y1)/n, env(a, y)+slack); r = np.convolve(np.r_[r[-3:], r, r[:3]], [.1, .2, .4, .2, .1], 'same')[3:-3]; rr = r*(1+flare*t)
        if pleat: rr = rr+pleat(a, t)
        out.append(np.stack([c[0]+np.sin(a)*rr, y, c[2]+np.cos(a)*rr], 1))
    return np.array(out)
def sheet(R, closed=True, flip=False):
    """Faces of a grid of rows x columns."""
    m, n = R.shape[:2]; j = np.arange(n if closed else n-1); f = []
    for i in range(m-1): a = i*n+j; b = i*n+(j+1) % n; c = a+n; d = b+n; f += [np.stack([a, c, b], 1), np.stack([b, c, d], 1)]
    f = np.concatenate(f); return f[:, ::-1] if flip else f
def tube(P, r, n=8, uv=None):
    """A tube along points P with radius r (scalar or per point). Returns verts, faces, uv (u round, v along)."""
    P = np.asarray(P, float); T = norm(np.gradient(P, axis=0)); u = np.array([0, 0, 1.]) if abs(T[0][2]) < .8 else np.array([1., 0, 0]); r = np.broadcast_to(r, len(P)); V = []
    for i in range(len(P)): u = norm(u-T[i]*(u@T[i])); w = np.cross(T[i], u); a = np.arange(n+1)/n*2*np.pi; V.append(P[i]+r[i]*(np.cos(a)[:, None]*u+np.sin(a)[:, None]*w))
    V = np.array(V); f = sheet(V, closed=False); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]; g = np.stack([np.tile(np.arange(n+1)/n, len(P)), np.repeat(L/max(L[-1], 1e-6), n+1)], 1); return V.reshape(-1, 3), f, g
def ball(c, r, n=8, m=6, squash=1.):
    a, b = np.meshgrid(np.arange(m+1)/m*np.pi, np.arange(n+1)/n*2*np.pi, indexing='ij'); V = np.stack([np.sin(a)*np.cos(b), np.cos(a)*squash, np.sin(a)*np.sin(b)], -1)*r+c; f = sheet(V, closed=False, flip=True); return V.reshape(-1, 3), f, np.stack([(b/(2*np.pi)).ravel(), (a/np.pi).ravel()], 1)
def ring(c, ax, R, r, n=26, m=6):
    ax = norm(np.asarray(ax, float)); u = norm(np.cross(ax, [0, 0, 1.] if abs(ax[2]) < .8 else [1., 0, 0])); w = np.cross(ax, u); t = np.arange(n+1)/n*2*np.pi; return tube(c+R*(np.cos(t)[:, None]*u+np.sin(t)[:, None]*w), r, m)
def join(items):
    V, F, U, o = [], [], [], 0
    for v, f, u in items: V.append(v); F.append(f+o); U.append(u); o += len(v)
    return np.concatenate(V), np.concatenate(F), np.concatenate(U)
def strands(w, h, seed, n=26, wave=.10, tip=.55, thin=.6):
    """A card of hair: strands side by side, fraying towards the tip (bottom row)."""
    r = np.random.default_rng(seed); y = np.linspace(0, 1, h)[:, None]; x = (np.arange(w)[None]+.5)/w; A = np.zeros((h, w)); L = np.full((h, w), .5)
    for i in range(n):
        c = (i+.5+r.normal()*.35)/n; ln = 1-tip*r.random()**1.4*(.4+1.2*abs(c-.5)); cx = .5+(c-.5)*(1-.25*y)+wave/n*np.sin(y*r.uniform(2, 6)+r.uniform(0, 6))*1.6; wd = (thin/n)*(1-.75*(y/ln)**2.2); d = np.abs(x-cx); a = np.clip((wd-d)*w+.5, 0, 1)*(y < ln)*np.clip(np.minimum(x, 1-x)*w/2, 0, 1); l = r.uniform(.30, 1.)*(1-.35*(d/np.maximum(wd, 1e-4))**2); L = np.where(a > .35, l, L); A = np.maximum(A, a)
    return L.astype(np.float32), A.astype(np.float32)
def cards(root, nrm, flow, length, width, seg, surf, lift, rng, curl=0., droop=0., side=None):
    """Hair cards from roots, combed along `flow`, hugging a surface (kdtree, points, normals) at a height that rises and settles again."""
    kd, sp, sn = surf; n = len(root); V, U, NN = [], [], []; p = root.copy(); d = norm(flow-nrm*(flow*nrm).sum(1, keepdims=True)); L = np.broadcast_to(length, n); W_ = np.broadcast_to(width, n)
    for k in range(seg+1):
        t = k/seg; _, i = kd.query(p, 3); q, m = sp[i].mean(1), norm(sn[i].mean(1)); h = ((p-q)*m).sum(1); want = lift*(math.sin(min(t*1.25, 1)*math.pi*.5)) if np.isscalar(lift) else lift*math.sin(min(t*1.25, 1)*math.pi*.5); p = p+m*(want-h)[:, None]; s = norm(np.cross(d, m)); 
        V.append(np.stack([p-s*(W_/2)[:, None], p+s*(W_/2)[:, None]], 1)); U.append(np.tile([[0, 1-t], [1, 1-t]], (n, 1, 1))); NN.append(np.repeat(m[:, None], 2, 1)); d = norm(d-m*(d*m).sum(1, keepdims=True)*.9+np.array([0, -droop, 0])+rng.normal(size=(n, 3))*curl); p = p+d*(L/seg)[:, None]
    V = np.stack(V, 1).reshape(-1, 3); U = np.stack(U, 1).reshape(-1, 2); NN = np.stack(NN, 1).reshape(-1, 3); b = np.arange(n)[:, None]*(2*(seg+1))+np.arange(seg)[None]*2; b = b.ravel(); return V, np.concatenate([np.stack([b, b+1, b+2], 1), np.stack([b+1, b+3, b+2], 1)]), U, NN
def plait(K, r, seed=0):
    """Three strands over and under along control points K."""
    K = np.array(K, float); s = np.linspace(0, len(K)-1, 90); P = np.stack([np.interp(s, np.arange(len(K)), gaussian_filter1d(K, .01, axis=0)[:, i]) for i in range(3)], 1); P = gaussian_filter1d(P, 3, axis=0, mode='nearest'); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]; T = norm(np.gradient(P, axis=0)); X = norm(np.cross(T, [0, 0, 1.])); Y = np.cross(X, T); w = 2*np.pi*L/(r*5.2); rr = r*np.interp(L/L[-1], [0, .08, .8, .93, 1], [1.05, 1, .74, .62, .35]); out = []
    for k in range(3): a = w+k*2*np.pi/3; out.append(tube(P+X*(np.sin(a)*rr*.62)[:, None]+Y*(np.sin(2*a)*rr*.34)[:, None], rr*.60, 7))
    return join(out), P, rr
