#!/usr/bin/env python3
"""Townspeople from the CC0 MakeHuman body: shaped, posed, dressed and decimated. usage: people.py MPFB2_DIR OUT_DIR [preview.png]"""
import sys, gzip, json, math, numpy as np
from scipy.spatial import cKDTree
import fast_simplification as fs
D, out = sys.argv[1:3]
V0 = []; G = {}; cur = None
for l in open(D+'/3dobjs/base.obj'):
    if l.startswith('v '): V0.append([float(x) for x in l.split()[1:4]])
    elif l.startswith('g '): cur = l.split()[1]
    elif l.startswith('f '): f = [int(x.split('/')[0])-1 for x in l.split()[1:]]; G.setdefault(cur, []).extend([(f[0], f[i], f[i+1]) for i in range(1, len(f)-1)])
V0 = np.array(V0); G = {k: np.array(v) for k, v in G.items()}; NV = len(V0)
def target(n):
    d = np.zeros((NV, 3)); a = np.array([[float(x) for x in l.split()] for l in gzip.open(f'{D}/targets/{n}.target.gz', 'rt') if l.strip() and l[0] != '#']).reshape(-1, 4); d[a[:, 0].astype(int)] = a[:, 1:]; return d
rig = json.load(open(D+'/rigs/standard/rig.game_engine.json')); W = np.zeros((NV, len(rig))); names = list(rig); ix = {n: i for i, n in enumerate(names)}
for n, w in json.load(open(D+'/rigs/standard/weights.game_engine.json'))['weights'].items():
    if n in ix: a = np.array(w).reshape(-1, 2); W[a[:, 0].astype(int), ix[n]] = a[:, 1]
W[W.sum(1) < 1e-6, ix['spine_03']] = 1; W /= W.sum(1, keepdims=True)
groups = json.load(open(D+'/mesh_metadata/basemesh_vertex_groups.json'))
def shape(sex, age='young', weight='average', kid=0.):
    v = V0.copy()
    for r, k in (('african', .34), ('asian', .28), ('caucasian', .38)): v += k*(1-kid)*target(f'macrodetails/{r}-{sex}-{age}')+(kid*k*target(f'macrodetails/{r}-{sex}-child') if kid else 0)
    v += (1-kid)*target(f'macrodetails/universal-{sex}-{age}-averagemuscle-{weight}weight')+(kid*target(f'macrodetails/universal-{sex}-child-averagemuscle-averageweight') if kid else 0); return v*.1
norm = lambda a: a/np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)
def rot(ax, an): ax = norm(np.array(ax, float)); K = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]]); return np.eye(3)+math.sin(an)*K+(1-math.cos(an))*K@K
def aim(a, b): a, b = norm(a), norm(np.array(b, float)); c = np.cross(a, b); s = np.linalg.norm(c); return np.eye(3) if s < 1e-6 else rot(c, math.atan2(s, a@b))
def pose(v, P):
    """P: bone -> ('aim', direction) or ('rot', axis, angle), in the figure's own axes (x = its left, y up, z forward)."""
    def j(e): s = groups[e['cube_name']]; return v[s[0][0]:s[0][1]+1].mean(0) if 'cube_name' in e else None
    H = {n: j(rig[n]['head']) if 'cube_name' in rig[n]['head'] else np.zeros(3) for n in names}; T = {n: j(rig[n]['tail']) if 'cube_name' in rig[n]['tail'] else H[n]+[0, .05, 0] for n in names}
    R, O = {}, {}
    def solve(n):
        if n in R: return
        p = rig[n].get('parent')
        if p: solve(p); Rp, o = R[p], O[p]+R[p]@(H[n]-H[p])
        else: Rp, o = np.eye(3), H[n].copy()
        q = P.get(n)
        if q is None: R[n] = Rp
        elif q[0] == 'aim': R[n] = aim(Rp@(T[n]-H[n]), q[1])@Rp
        else: R[n] = rot(q[1], q[2])@Rp
        O[n] = o
    for n in names: solve(n)
    r = np.zeros_like(v)
    for n in names: w = W[:, ix[n]]; m = w > 0; r[m] += w[m, None]*((v[m]-H[n])@R[n].T+O[n])
    J = {n: O[n] for n in names}; J.update({n+'_t': O[n]+R[n]@(T[n]-H[n]) for n in names}); dy = r[G['body']].min((0, 1))[1]; r[:, 1] -= dy
    for k in J: J[k] = J[k]-[0, dy, 0]
    return r, J
def curl(side, a, thumb=.4):
    s = 1 if side == 'l' else -1; P = {}
    for f in ('index', 'middle', 'ring', 'pinky'):
        for k, m in (('01', .8), ('02', 1.1), ('03', .8)): P[f'{f}_{k}_{side}'] = ('curl', a*m)
    return P
def smoothn(v, f):
    n = np.zeros_like(v); c = np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]])
    for i in range(3): np.add.at(n, f[:, i], c)
    return norm(n)
def sub(v, f, w=None):   # midpoint subdivision
    e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1); u, inv = np.unique(e, axis=0, return_inverse=True); inv = inv.reshape(3, -1)+len(v); nv = np.concatenate([v, v[u].mean(1)]); a, b, c = f.T; x, y, z = inv
    return nv, np.concatenate([np.stack(t, 1) for t in ((a, x, z), (x, b, y), (z, y, c), (x, y, z))]), (np.concatenate([w, w[u].mean(1)]) if w is not None else None)
def compact(v, f, *more): u, i = np.unique(f, return_inverse=True); return (v[u], i.reshape(-1, 3), *[m[u] for m in more])
def smooth(v, f, it, k=.5, fixed=None):
    for _ in range(it):
        s = np.zeros_like(v); c = np.zeros(len(v))
        for a, b in ((0, 1), (1, 2), (2, 0)): np.add.at(s, f[:, a], v[f[:, b]]); np.add.at(s, f[:, b], v[f[:, a]]); np.add.at(c, f[:, a], 1); np.add.at(c, f[:, b], 1)
        q = v+(s/np.maximum(c, 1)[:, None]-v)*k; v = q if fixed is None else np.where(fixed[:, None], v, q)
    return v
def hang(v, o, d, ref, slack, taper, nb=40, cap=.045):
    """Let cloth fall: along the axis o + t d, the cloth never comes in faster than `taper`, so it drops off chest, seat and thigh."""
    t = (v-o)@d; r = v-o-np.outer(t, d); R = np.linalg.norm(r, axis=1); x = norm(np.cross(d, ref)); y = np.cross(d, x); a = np.arctan2(r@y, r@x); u = r/np.maximum(R, 1e-6)[:, None]; bins = ((a+np.pi)/(2*np.pi)*nb).astype(int) % nb; order = np.argsort(t); env = np.zeros(nb); last = np.full(nb, t.min()); R2 = R.copy()
    for i in order:
        b = bins[i]; e = max(env[(b+k) % nb]-taper*(t[i]-last[(b+k) % nb])-(.012*abs(k)) for k in (-1, 0, 1)); R2[i] = min(max(R[i]+slack, e), R[i]+slack+cap)
        if R2[i] >= env[b]-taper*(t[i]-last[b]): env[b] = R2[i]; last[b] = t[i]
    return o+np.outer(t, d)+u*R2[:, None], t, a
def wrinkle(v, n, seed, amp, along=(0, 1, 0), f=1.):   # soft folds, strongest across the hanging direction
    r = np.random.default_rng(seed); s = np.zeros(len(v))
    for i in range(7): k = r.normal(size=3)*np.array([11, 5, 11])*f*r.uniform(.6, 1.7); s += np.abs(np.sin(v@k+r.uniform(0, 7)+1.4*np.sin(v@(r.normal(size=3)*6))))*r.uniform(.4, 1)
    s = s/7*2-.9; return v+n*(s*amp)[:, None], s
ARM = ['upperarm', 'lowerarm', 'hand']; wt = lambda pre: W[:, [i for i, n in enumerate(names) if any(n.startswith(p) for p in pre)]].sum(1)
W_ARM = wt(['upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky']); W_LEG = wt(['thigh', 'calf', 'foot', 'ball']); W_HEAD = wt(['head']); W_NECK = wt(['neck'])
def fig(sex, P, top, low, seed, age='young', weight='average', hair='short', kid=0., pallu=False, scarf=False):
    v0 = shape(sex, age, weight, kid); curls = {k: q for k, q in P.items() if q[0] == 'curl'}; P = {k: q for k, q in P.items() if q[0] != 'curl'}
    v1, J = pose(v0, P)
    for k, q in curls.items():   # fingers bend about the hand's own cross axis
        s = k[-1]; h = J['hand_'+s]; ax = norm(np.cross(J['middle_01_'+s]-h, J['index_01_'+s]-J['pinky_01_'+s])); ax = np.cross(ax, norm(J['middle_01_'+s]-h)); P[k] = ('rot', ax*(1 if s == 'l' else -1)*-1, q[1])
    if curls: v1, J = pose(v0, P)
    parts = []; H = v1[G['body']].max((0, 1))[1]; up = np.array([0, 1., 0]); fwd = np.array([0, 0, 1.]); rest = v0
    side = np.sign(rest[:, 0]); body = G['body']; wf = lambda w: w[body].mean(1)
    elbow = [abs(rest[groups['joint-l-elbow'][0][0]][0])]; wrist = abs(rest[groups['joint-l-hand'][0][0]][0]); shx = abs(rest[groups['joint-l-shoulder'][0][0]][0])
    ax_ = np.abs(rest[:, 0]); sl = dict(short=shx+(elbow[0]-shx)*.80, long=wrist-.008, half=elbow[0]-.01, none=0)[top['sleeve']]
    # what skin still shows
    foot = wt(['foot', 'ball']); armv = (W_ARM > .5) & (ax_ > sl-.02) if top['sleeve'] != 'none' else W_ARM > .5
    yneck = J['neck_01'][1]-.015; show = ((W_HEAD+W_NECK > .35) & (v1[:, 1] > yneck-.05)) | armv | (foot > .35 if low['kind'] != 'short' else (W_LEG > .5) & (v1[:, 1] < J['calf_l'][1]+.10))
    if sex == 'female': show |= (v1[:, 1] > yneck-.16) & (np.abs(v1[:, 0]-J['neck_01'][0]) < .10) & (W_ARM < .3)
    if top.get('open'): show |= (v1[:, 1] > J['spine_02'][1]-.02) & (W_ARM < .5) & (v1[:, 1] < J['spine_03'][1]) 
    fb = body[show[body].all(1)]; feetf = foot[fb].mean(1) > .5; col = np.zeros(NV)
    def add(v, f, part, shade=None): v, f, s = compact(v, f, np.ones(len(v)) if shade is None else shade); parts.append((v, f, np.full(len(v), part), s))
    lipc = v1[groups['joint-mouth'][0][0]:groups['joint-mouth'][0][1]+1].mean(0); eyeL = v1[G['helper-l-eye']].mean((0, 1)); eyeR = v1[G['helper-r-eye']].mean((0, 1)); hd = v1.copy()
    skin = fb[~feetf] if low.get('shoes') else fb; sh = np.ones(NV)
    q = v1; 
    e0L, e0R = v0[G['helper-l-eye']].mean((0, 1)), v0[G['helper-r-eye']].mean((0, 1)); teeth = np.concatenate([v0[G['helper-upper-teeth']].reshape(-1, 3), v0[G['helper-lower-teeth']].reshape(-1, 3)]); lipc = np.array([0, teeth[:, 1].mean(), teeth[:, 2].max()]); bf = body[(W_HEAD[body].mean(1) > .8) & (v0[body].mean(1)[:, 2] > e0L[2]-.045)]; bn = smoothn(v1, body); fine = np.hstack([v1, bn, v0]); 
    for _ in range(2): fine, bf, _w = sub(fine, bf)
    fc = fine[bf][:, :, 6:].mean(1)
    def patch(mask, lift, part, shade): add(fine[:, :3]+norm(fine[:, 3:6])*lift, bf[mask], part, np.full(len(fine), shade)) if mask.any() else None
    for e, sg in ((e0L, 1), (e0R, -1)): dd = fc-e; o_ = sg*dd[:, 0]; hgt = dd[:, 1]; patch((o_ > -.017) & (o_ < .027) & (np.abs(hgt-.0215-.10*np.minimum(.006-o_, 0)*0-.12*np.minimum(o_, .010)+.35*np.maximum(o_-.012, 0)) < (.0040-.0016*np.maximum(o_, 0)/.027)), .0012, 1, 1.)
    if sex == 'male' and hair != 'boy':
        dd = fc-lipc; w_ = np.abs(dd[:, 0]); 
        if seed % 3 > 0: patch((w_ < .027) & (dd[:, 1]-.0125+.28*w_ < .0052) & (dd[:, 1]-.0125+.28*w_ > -.0042) & (dd[:, 2] > -.02), .0022, 1, 1.)
        jaw = (v0[:, 1] < lipc[1]+.012) & (W_HEAD > .6) & (v0[:, 2] > lipc[2]-.075) & (v0[:, 1] > lipc[1]-.070); sh = np.where(jaw, .84, sh)
        if age == 'old': patch((fc[:, 1] < lipc[1]-.012) & (fc[:, 2] > lipc[2]-.075) & (fc[:, 1] > lipc[1]-.062), .0035, 1, 3.2)
    patch((np.abs(fc[:, 0]-lipc[0]) < .021) & (np.abs(fc[:, 1]-lipc[1]) < .0075-.12*np.abs(fc[:, 0]-lipc[0])) & (fc[:, 2] > lipc[2]-.01), .0004, 0, .80)
    hs = W_HEAD[skin].mean(1) > .5; add(q, skin[hs], 0, sh); add(q, skin[W_HEAD[skin].mean(1) < .9], 0, sh)
    if low.get('shoes'): fe = body[(foot[body].mean(1) > .42) & (v1[body].mean(1)[:, 1] < J['foot_l'][1]+.06+max(J['foot_l'][1], J['foot_r'][1])-min(J['foot_l'][1], J['foot_r'][1]))]; n = smoothn(v1, body); add(smooth(v1+n*.007, fe, 5), fe, 4)
    for g in ('helper-l-eye', 'helper-r-eye'): c = v1[G[g]].mean((0, 1)); d = np.linalg.norm(v1[:, :2]-c[:2], axis=1); add(v1, G[g], 5, np.where(d < .0095, .05, .62))
    # hair: the scalp lifted off the skull, with a parting and a ragged edge
    n = smoothn(v1, body); hy = J['head'][1]; top_ = H; ec = (eyeL+eyeR)/2; ec0 = (v0[G['helper-l-eye']].mean((0, 1))+v0[G['helper-r-eye']].mean((0, 1)))/2; rel = v0-ec0; line = np.where(rel[:, 2] > -.045, .062-.25*np.maximum(-.02-rel[:, 2], 0), np.where(rel[:, 2] > -.118, .022, -.055 if hair != 'short' else -.045))
    line = line+.006*np.sin(v1[:, 0]*160)*np.sin(v1[:, 2]*130); sc = (W_HEAD > .75) & (rel[:, 1] > line); hf = body[sc[body].all(1)]; hv, hf, hr, hn, hl = compact(v1, hf, rel, n, line); hv, hf, _w = sub(np.hstack([hv, hn, hl[:, None], hr[:, 1:2]]), hf); hn = norm(hv[:, 3:6]); hl = hv[:, 6]; hr = hv[:, 7]; hv = hv[:, :3]; r = np.random.default_rng(seed)
    edge = np.clip((hr-hl)/.03, 0, 1); th = (.015 if hair in ('short', 'boy') else .011)*(.05+.95*edge); st = np.sin(hv@np.array([190, 60, 40.]))*np.sin(hv@np.array([70, -90, 150.])); add(v1+n*.0012, body[sc[body].all(1)], 1, np.full(NV, .7)); add(hv+hn*(th*(1+.16*st))[:, None]+up*(.006*edge)[:, None], hf, 1, .8+.25*st)
    def tube(pts, rad, part, m=9, shade=None):
        pts = np.array(pts); k = len(pts); t = norm(np.gradient(pts, axis=0)); a = norm(np.cross(t, [.3, .1, 1.])); b = np.cross(t, a); an = np.arange(m)/m*2*np.pi; vv = (pts[:, None]+(a[:, None]*np.cos(an)[None, :, None]+b[:, None]*np.sin(an)[None, :, None])*np.array(rad)[:, None, None]).reshape(-1, 3); i, j = np.meshgrid(np.arange(k-1), np.arange(m), indexing='ij'); q = i*m+j; q2 = i*m+(j+1) % m; f = np.concatenate([np.stack([q, q2, q+m], -1).reshape(-1, 3), np.stack([q2, q2+m, q+m], -1).reshape(-1, 3)]); add(vv, f, part, shade)
    bk = ec+[0, -.03, -.165]
    if hair == 'braid':
        s = np.linspace(0, 1, 26); sp = J['spine_02']; p = [bk*(1-t)**2+2*t*(1-t)*(bk+[0, -.16, -.035])+t*t*np.array([sp[0], sp[1]-.02, v1[body].min((0, 1))[2]-.02]) for t in s]; tube(p, (.026-.014*s)*(1+.22*np.sin(s*55)), 1, 8)
    if hair == 'bun': s = np.linspace(0, 1, 9); tube([bk+[0, .012+.05*(t-.5), -.004] for t in s], .038*np.sqrt(np.maximum(1-(2*s-1)**2, .02)), 1, 12)
    # cloth
    TI = np.unique(G['helper-tights']); tf = G['helper-tights']; tn = smoothn(v1, tf)
    def piece(fsel, disp): v, f, w = compact(v1+tn*disp, tf[fsel], np.stack([W_ARM*side, W_LEG*side, rest[:, 0], rest[:, 1]], 1)); return sub(v, f, w)
    yb = rest[tf].mean(1)[:, 1]; ta = np.abs(rest[tf].mean(1)[:, 0]); tarm = W_ARM[tf].mean(1); tleg = W_LEG[tf].mean(1); cr = rest[groups['joint-l-upper-leg'][0][0]][1]
    pel = J['pelvis']; waist = rest[groups['joint-pelvis'][0][0]][1] if 'joint-pelvis' in groups else cr+.05
    # sleeves and torso drape separately, then meet at the armhole
    if low['kind'] in ('trouser', 'short'):
        kn = rest[groups['joint-l-knee'][0][0]][1]; ank = rest[groups['joint-l-ankle'][0][0]][1]; bottom = ank+.012 if low['kind'] == 'trouser' else kn-.02
        for s, c in ((1, 'l'), (-1, 'r')):
            tp = (kn+.16) if top['len'] == 'kurta' else cr+.012; sel = (yb < tp) & (yb > bottom) & (rest[tf].mean(1)[:, 0]*s > -.012) & (tarm < .3); v, f, w = piece(sel, .006); hip, knee, an = J['thigh_'+c], J['calf_'+c], J['foot_'+c]
            up_ = w[:, 3] > kn; o = hip+[0, .04, 0]; d = norm(knee-hip); a1, _, _ = hang(v, o, d, fwd, .008, .22, cap=.022); d2 = norm(an-knee); a2, _, _ = hang(a1, knee-d2*.02, d2, fwd, .008, .10, cap=.034); k = np.clip((kn+.06-w[:, 3])/.12, 0, 1)[:, None]; k = k*k*(3-2*k); v = a1*(1-k)+a2*k; v = smooth(v, f, 2)
            v, sh = wrinkle(v, smoothn(v, f), seed+5+s, .0075); add(v, f, 3, .86+.2*sh)
    sk = low['kind'] == 'sari' or top['len'] == 'kurta'
    if sk:
        sf = G['helper-skirt']; kn = J['calf_l'][1]; v, f, w = compact(v1, sf, np.stack([rest[:, 1], rest[:, 0]], 1)); lo = v[:, 1].min(); v = v.copy(); q = np.clip((pel[1]-v[:, 1])/(pel[1]-lo), 0, 1); v[:, 1] -= q*(lo-.02); v, f, w = sub(v, f, w); v, f, w = sub(v, f, w); o = pel+[0, .12, 0]; v, t, a = hang(v, o, -up, fwd, .010 if low['kind'] == 'sari' else .030, .02 if low['kind'] == 'sari' else .06, cap=.09)
        if low['kind'] == 'sari':   # pleats tucked in front, fanning towards the hem
            fr = np.clip((v@fwd-pel[2])/.10, 0, 1); dn = np.clip((pel[1]-v[:, 1])/.75, 0, 1); pl = np.sin(v[:, 0]*(150-70*dn)); v = v+fwd*(pl*.012*fr*(.3+dn))[:, None]; v[:, 1] = np.maximum(v[:, 1], .012); r_ = v-pel; r_[:, 1] = 0; v = v+r_*(-.10*dn*(1-dn))[:, None]; v, sh = wrinkle(v, smoothn(v, f), seed, .010, f=.7); keep = v[f].mean(1)[:, 1] < pel[1]+.13; add(v, f[keep], 3, .84+.16*sh+.10*pl*fr)
        else: dn = np.clip((pel[1]-v[:, 1])/.5, 0, 1); v, sh = wrinkle(v, smoothn(v, f), seed, .012, f=.55); keep = (v[f].mean(1)[:, 1] > kn+(top.get('hem', .0))) & (v[f].mean(1)[:, 1] < pel[1]+.12); add(v, f[keep], 2, .86+.2*sh)
    ny = J['neck_01'][1]; dn_ = .075 if sex == 'female' else -.012; cxy = v1[tf].mean(1); nk_ = (cxy[:, 1] > ny-dn_*np.where(cxy[:, 2] > J['neck_01'][2], 1, .45)-.0) & (np.abs(cxy[:, 0]-J['neck_01'][0]) < (.085 if sex == 'female' else .075)); hem = cr+(.24 if top['sleeve'] == 'half' and low['kind'] == 'sari' else -.035 if not sk else .06); sel = (yb > hem) & (yb < 1e9) & (tleg < .97) & ((ta < sl) | (tarm < .5)) & ~nk_; rx = rest[tf].mean(1)
    v, f, w = piece(sel, .007); arm = np.clip(np.abs(w[:, 0])*1.6-.3, 0, 1); ch = J['spine_03']; tors, t, a = hang(v, np.array([ch[0], J['clavicle_l'][1], ch[2]]), -up, fwd, .005 if low['kind'] == 'sari' else .010, .14 if low['kind'] != 'sari' else .9, cap=.05 if low['kind'] != 'sari' else .0); res = tors.copy()
    for s, c in ((1, 'l'), (-1, 'r')):
        m = w[:, 0]*s > .02
        if m.sum() < 9: continue
        d = norm(J['lowerarm_'+c]-J['upperarm_'+c]); a1, _, _ = hang(v[m], J['upperarm_'+c]-d*.05, d, up+fwd*.2, .010 if low['kind'] != 'sari' else .003, .10, 24, cap=.022 if low['kind'] != 'sari' else .0)
        if sl > elbow[0]: d2 = norm(J['hand_'+c]-J['lowerarm_'+c]); a2, _, _ = hang(a1, J['lowerarm_'+c]-d2*.02, d2, up+fwd*.2, .004, .12, 24, cap=.014); k = np.clip((np.abs(w[m, 2])-elbow[0]+.05)/.10, 0, 1)[:, None]; a1 = a1*(1-k)+a2*k
        k = arm[m][:, None]; res[m] = tors[m]*(1-k)+a1*k
    v = smooth(res, f, 3); v, sh = wrinkle(v, smoothn(v, f), seed+2, .0065 if low['kind'] != 'sari' else .003); add(v, f, 6 if low['kind'] == 'sari' else 2, .86+.2*sh)
    if sex == 'male':   # collar
        c = J['neck_01']; a = np.linspace(.35, 2*np.pi-.35, 22); nk = v1[(W_NECK > .3) & (np.abs(v1[:, 1]-c[1]-.02) < .02)]; cc = nk.mean(0); rr = np.linalg.norm((nk-cc)[:, [0, 2]], axis=1).mean()
        ring = lambda e, y, z: np.stack([cc[0]+np.sin(a)*(rr+e), np.full(22, c[1]+y)-.022*np.cos(a)+.010, cc[2]+z+np.cos(a)*(rr+e)*1.05], 1); rows = [ring(.004, -.004, 0), ring(.007, .012, 0), ring(.010, .026, 0), ring(.018, .010, 0)]; vv = np.concatenate(rows); q = np.arange(21); f = np.concatenate([np.concatenate([np.stack([q+k*22, q+1+k*22, q+22+k*22], 1), np.stack([q+1+k*22, q+23+k*22, q+22+k*22], 1)]) for k in range(3)]); add(vv, f, 2)
    if pallu or scarf:
        allc = np.concatenate([p[0] for p in parts if p[2][0] in (2, 3, 6)]+[v1[body[(W_ARM[body].mean(1) < .5) & (W_HEAD[body].mean(1) < .3)]].reshape(-1, 3)]); kd = cKDTree(allc); ctr = np.array([ch[0], 0, ch[2]]); sho = J['upperarm_l']; cl = J['clavicle_l']; zf = v1[body].max((0, 1))[2]; s3 = J['spine_03']; s1 = J['spine_01']
        if pallu: K = [pel+[-.17, .03, .04], pel+[-.09, .10, .15], s1+[.01, .10, .20], s3+[.07, .02, .19], (sho+cl)/2+[.02, .055, .03], s3+[.10, .0, -.17], s1+[.11, .0, -.20], pel+[.12, -.10, -.20], pel+[.13, -.38, -.17]]; wd = [.10, .16, .20, .17, .11, .17, .24, .30, .34]
        else: K = [s1+[.12, -.02, .20], s3+[.11, -.03, .19], (sho+cl)/2+[-.01, .05, .03], s3+[.09, -.02, -.16], s1+[.10, -.06, -.19], pel+[.11, -.12, -.17]]; wd = [.13, .13, .09, .12, .16, .18]
        K = np.array(K); s = np.linspace(0, len(K)-1.001, 46); i = s.astype(int); fr = (s-i)[:, None]; g = lambda j: K[np.clip(j, 0, len(K)-1)]; cu = .5*(2*g(i)+(g(i+1)-g(i-1))*fr+(2*g(i-1)-5*g(i)+4*g(i+1)-g(i+2))*fr**2+(3*g(i)-g(i-1)-3*g(i+1)+g(i+2))*fr**3); wd = np.interp(s, np.arange(len(K)), wd); tn_ = norm(np.gradient(cu, axis=0)); m = 15; vv = np.zeros((46, m, 3)); u = np.linspace(-.5, .5, m); outw = norm(cu-ctr-[0, 1, 0]*(cu*[0, 1, 0])); outw = np.where(np.abs(tn_[:, 1:2]) < .6, norm(outw+up*1.2), outw)
        ac = norm(np.cross(tn_, outw)); ac = norm(np.array([np.convolve(np.pad(ac[:, k], 3, 'edge'), np.ones(7)/7, 'valid') for k in range(3)]).T); vv = cu[:, None]+ac[:, None]*(u[None, :, None]*wd[:, None, None]); vv = vv.reshape(-1, 3); i, j = np.meshgrid(np.arange(45), np.arange(m-1), indexing='ij'); q = i*m+j; f = np.concatenate([np.stack([q, q+1, q+m], -1).reshape(-1, 3), np.stack([q+1, q+m+1, q+m], -1).reshape(-1, 3)])
        an_ = smoothn(allc, np.arange(len(allc)).reshape(-1, 3)[:0]) if 0 else None; c3 = np.array([ch[0], 0, ch[2]])
        for it in range(14):   # shrink-wrap: rest on the clothes, 12 mm proud
            dist, nn = kd.query(vv, 6); pn = allc[nn].mean(1); od = norm((vv-c3)*[1, .0, 1]+[0, .02, 0]); od = np.where((vv[:, 1] > sho[1]-.01)[:, None], norm(od*.4+up), od); dep = ((vv-pn)*od).sum(1); vv = vv+od*np.clip(.015-dep, -.012 if it < 9 else 0, .06)[:, None]*.8; vv = smooth(vv, f, 1, .35)
        fold = np.sin(np.tile(u, 46)*2*np.pi*3.5+np.repeat(s, m)*.6); vv = vv+smoothn(vv, f)*(np.abs(fold)*.011*np.interp(np.repeat(wd, m), [.1, .34], [1.1, .8]))[:, None]; add(np.concatenate([vv, vv-smoothn(vv, f)*.004]), np.concatenate([f, f[:, ::-1]+len(vv)]), 3 if pallu else 6, np.tile(.82+.2*np.abs(fold), 2))
    return parts, J, H
def pack(parts, goal):
    wq = lambda i: 1.7 if i == 0 else .55 if i == 1 else 1
    tot = sum(len(p[1])*wq(i) for i, p in enumerate(parts)); V, N, U, F = [], [], [], []; b = 0
    for i, (v, f, p, s) in enumerate(parts):
        want = max(24, int(goal*len(f)*wq(i)/tot)); n = smoothn(v, f)
        v2, f2 = v.astype(np.float32), f.astype(np.int32)
        for ag in ((3, 6) if goal > 3000 else (5, 7, 9, 10)):
            if len(f2) > want*1.15: v2, f2 = fs.simplify(v2, f2, target_count=want, agg=ag)
        if len(f2) == 0: continue
        k = cKDTree(v).query(v2)[1]; n2 = n[k]; V.append(v2); N.append(n2); U.append(np.stack([p[k], s[k]], 1)); F.append(f2+b); b += len(v2)
    V, N, U, F = map(np.concatenate, (V, N, U, F)); return np.hstack([V, N, U]).astype(np.float32), F.astype(np.uint32)
stand = lambda: {'upperarm_l': ('aim', (.22, -1, -.05)), 'lowerarm_l': ('aim', (.12, -1, .18)), 'upperarm_r': ('aim', (-.22, -1, -.05)), 'lowerarm_r': ('aim', (-.12, -1, .18)), 'thigh_l': ('aim', (.07, -1, .02)), 'thigh_r': ('aim', (-.07, -1, 0)), 'calf_l': ('aim', (.03, -1, -.05)), 'calf_r': ('aim', (-.03, -1, -.05)), **curl('l', .35), **curl('r', .35)}
kiting = lambda: {**stand(), 'spine_01': ('rot', (1, 0, 0), -.10), 'spine_03': ('rot', (1, 0, 0), -.08), 'neck_01': ('rot', (1, 0, 0), -.22), 'head': ('rot', (1, 0, 0), -.28), 'upperarm_l': ('aim', (.42, -.45, .62)), 'lowerarm_l': ('aim', (-.18, .62, .75)), 'upperarm_r': ('aim', (-.40, -.85, .22)), 'lowerarm_r': ('aim', (.28, .28, .92)), 'thigh_l': ('aim', (.12, -1, .16)), 'calf_l': ('aim', (.05, -1, -.04)), 'thigh_r': ('aim', (-.12, -1, -.12)), 'calf_r': ('aim', (-.05, -1, -.16)), **curl('l', .95), **curl('r', .95)}
walk = lambda k=1: {**stand(), 'spine_01': ('rot', (1, 0, 0), .04), 'thigh_l': ('aim', (.04, -1, .40)), 'calf_l': ('aim', (.02, -1, .10)), 'thigh_r': ('aim', (-.04, -1, -.24)), 'calf_r': ('aim', (-.02, -.86, -.62)), 'foot_r': ('rot', (1, 0, 0), .35), 'upperarm_l': ('aim', (.18, -1, -.32)), 'lowerarm_l': ('aim', (.08, -1, -.02)), 'upperarm_r': ('aim', (-.18, -1, .24)), 'lowerarm_r': ('aim', (-.02, -.9, .62)), **curl('l', .5), **curl('r', .5)}
point = lambda: {**stand(), 'neck_01': ('rot', (1, 0, 0), -.16), 'head': ('rot', (1, 0, 0), -.20), 'upperarm_r': ('aim', (-.42, .42, .75)), 'lowerarm_r': ('aim', (-.22, .72, .68)), 'upperarm_l': ('aim', (.52, -.80, -.18)), 'lowerarm_l': ('aim', (-.80, -.42, .38)), **curl('l', .3), 'middle_01_r': ('curl', 1.2), 'ring_01_r': ('curl', 1.3), 'pinky_01_r': ('curl', 1.3), 'middle_02_r': ('curl', 1.4), 'ring_02_r': ('curl', 1.4), 'pinky_02_r': ('curl', 1.4)}
shirt = dict(sleeve='short', len='shirt'); full = dict(sleeve='long', len='shirt'); kurta = dict(sleeve='long', len='kurta', hem=.02); kam = dict(sleeve='half', len='kurta', hem=.05); bl = dict(sleeve='half', len='blouse', open=True)
tr = dict(kind='trouser', shoes=True); pj = dict(kind='trouser'); sari = dict(kind='sari'); sw = dict(kind='trouser', slim=False); shorts = dict(kind='short')
walks = {**walk(), 'thigh_l': ('aim', (.04, -1, .20)), 'calf_l': ('aim', (.02, -1, .04)), 'thigh_r': ('aim', (-.04, -1, -.10)), 'calf_r': ('aim', (-.02, -.95, -.30))}
LIST = [('m_kite', ('male', kiting(), shirt, tr, 1), {}), ('m_kite2', ('male', kiting(), kurta, pj, 2), dict(weight='max')), ('m_stand', ('male', {**stand(), 'upperarm_l': ('aim', (.62, -.75, -.22)), 'lowerarm_l': ('aim', (-.72, -.55, .30))}, full, tr, 4), dict(age='old')), ('m_walk', ('male', walk(), shirt, tr, 5), {}), ('m_walk2', ('male', walk(), kurta, pj, 7), dict(age='old')),
  ('w_sari', ('female', stand(), bl, sari, 8), dict(hair='bun', pallu=True, weight='max')), ('w_sari2', ('female', point(), bl, sari, 9), dict(hair='braid', pallu=True)), ('w_walk', ('female', walks, bl, sari, 10), dict(hair='bun', pallu=True)), ('w_kameez', ('female', {**walk(), **{}}, kam, sw, 11), dict(hair='braid', scarf=True)), ('w_kameez2', ('female', stand(), kam, sw, 12), dict(hair='braid', scarf=True)),
  ('b_point', ('male', point(), shirt, shorts, 13), dict(hair='boy', kid=.62)), ('b_kite', ('male', kiting(), shirt, shorts, 14), dict(hair='boy', kid=.5))]
if __name__ == '__main__':
    from concurrent.futures import ProcessPoolExecutor
    if len(sys.argv) > 3: p, J, H = fig(*LIST[int(sys.argv[3])][1], **LIST[int(sys.argv[3])][2]); print([(x[2][0], len(x[1])) for x in p], H); sys.exit()
    def one(k): n, a, kw = LIST[k]; p, J, H = fig(*a, **kw); return n, [pack(p, 6500), pack(p, 620)], H, [J['hand_l_t'].tolist(), J['hand_r_t'].tolist()]
    globals()['one'] = one
    import multiprocessing as mp
    with ProcessPoolExecutor(4, mp_context=mp.get_context('fork')) as ex: R = list(ex.map(one, range(len(LIST))))
    meta, ch, off = [], [], 0
    for lod in (0, 1):
        for n, L, H, J in R: v, f = L[lod]; b1, b2 = v.tobytes(), f.tobytes(); meta.append(dict(name=n+('_far' if lod else ''), v=off, nv=len(v), i=off+len(b1), ni=int(f.size), h=round(float(H), 3), hands=J)); ch += [b1, b2]; off += len(b1)+len(b2)
    open(out+'/people.bin', 'wb').write(b''.join(ch)); json.dump(meta, open(out+'/people.json', 'w')); print([(m['name'], m['ni']//3, m['h']) for m in meta], off)
