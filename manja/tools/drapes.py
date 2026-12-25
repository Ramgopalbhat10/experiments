#!/usr/bin/env python3
"""Saris, lungis and the like for people.py: garment shapes cut out of CC0 models (mint.gg), fitted over a Rocketbox body, hung so that the game can swing them, and rewoven.
usage: drapes.py GLB_DIR ROCKETBOX_DUMPS ROCKETBOX_AVATARS OUT [name ...]"""
import sys, os, io, json, math, struct, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
import skirt
norm = lambda a: a/np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9); sm = lambda x, a, b: (lambda t: t*t*(3-2*t))(np.clip((x-a)/(b-a), 0, 1))
def read_glb(p):   # one mesh, one material
    b = open(p, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; g = json.loads(b[20:20+n]); d = b[28+n:]; view = lambda i: g['bufferViews'][i]
    def acc(i): a = g['accessors'][i]; w = view(a['bufferView']); return np.frombuffer(d, {5123: np.uint16, 5125: np.uint32, 5126: np.float32}[a['componentType']], a['count']*dict(SCALAR=1, VEC2=2, VEC3=3)[a['type']], w.get('byteOffset', 0)+a.get('byteOffset', 0)).reshape(a['count'], -1)
    q = g['meshes'][0]['primitives'][0]; a = q['attributes']; m = g['materials'][0]; pic = lambda t: np.asarray(Image.open(io.BytesIO(d[view(g['images'][g['textures'][t['index']]['source']]['bufferView']).get('byteOffset', 0):][:view(g['images'][g['textures'][t['index']]['source']]['bufferView'])['byteLength']])).convert('RGB')).astype(np.float32)/255
    return dict(v=acc(a['POSITION']).astype(float), uv=acc(a['TEXCOORD_0']).astype(float), f=acc(q['indices']).reshape(-1, 3).astype(int), c=pic(m['pbrMetallicRoughness']['baseColorTexture']), nm=pic(m['normalTexture']))
def weld(v): u, i, inv = np.unique(np.round(v, 5), axis=0, return_index=True, return_inverse=True); return i, inv.reshape(-1)
def smoother(f, n): e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); e = np.concatenate([e, e[:, ::-1]]); A = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (n, n)).tocsr(); A.data[:] = 1; d = np.maximum(np.asarray(A.sum(1)).ravel(), 1); return lambda x, k=1, a=.5: (lambda g: g(g, x, k))(lambda g, x, k: x if k == 0 else g(g, x*(1-a)+a*(A@x)/(d if x.ndim == 1 else d[:, None]), k-1))
def edges(f, n): e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1); k = e[:, 0]*n+e[:, 1]; u, i, inv = np.unique(k, return_index=True, return_inverse=True); return e[i], inv.reshape(3, -1).T
def refine(at, f, zone, w):
    """Halve every edge of the triangles in `zone`; their neighbours are cut to match."""
    n = len(at); e, fe = edges(f, n); ew, fw = edges(w[f], w.max()+1); mk = np.zeros(len(ew), bool); mk[fw[zone]] = True; mark = np.zeros(len(e), bool); mark[fe.ravel()] = mk[fw.ravel()]; mid = np.full(len(e), -1); mid[mark] = n+np.arange(mark.sum()); at = np.concatenate([at, at[e[mark]].mean(1)]); M = mid[fe]; k = (M >= 0).sum(1); out = [f[k == 0]]
    a, m = f[k == 3], M[k == 3]; out += [np.stack([a[:, 0], m[:, 0], m[:, 2]], 1), np.stack([m[:, 0], a[:, 1], m[:, 1]], 1), np.stack([m[:, 2], m[:, 1], a[:, 2]], 1), m]
    for r in range(3):
        a, m = np.roll(f, -r, 1), np.roll(M, -r, 1); q = (k == 1) & (m[:, 0] >= 0); out += [np.stack([a[q, 0], m[q, 0], a[q, 2]], 1), np.stack([m[q, 0], a[q, 1], a[q, 2]], 1)]; q = (k == 2) & (m[:, 2] < 0); out += [np.stack([m[q, 0], a[q, 1], m[q, 1]], 1), np.stack([a[q, 0], m[q, 0], m[q, 1]], 1), np.stack([a[q, 0], m[q, 1], a[q, 2]], 1)]
    return at, np.concatenate(out)
def clip(at, f, s):
    """Keep the side where s > 0, cutting through triangles."""
    n = len(at); e, fe = edges(f, n); a, b = s[e[:, 0]], s[e[:, 1]]; x = (a > 0) != (b > 0); t = np.where(x, a/np.where(x, a-b, 1), 0)[x]; mid = np.full(len(e), -1); mid[x] = n+np.arange(x.sum()); at = np.concatenate([at, at[e[x, 0]]*(1-t)[:, None]+at[e[x, 1]]*t[:, None]]); M = mid[fe]; p = s[f] > 0; k = p.sum(1); out = [f[k == 3]]
    for r in range(3):
        a, m, q = np.roll(f, -r, 1), np.roll(M, -r, 1), np.roll(p, -r, 1); w = (k == 1) & q[:, 0]; out.append(np.stack([a[w, 0], m[w, 0], m[w, 2]], 1)); w = (k == 2) & ~q[:, 0]; out += [np.stack([m[w, 0], a[w, 1], a[w, 2]], 1), np.stack([m[w, 0], a[w, 2], m[w, 2]], 1)]
    f = np.concatenate(out); f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]; u, i = np.unique(f, return_inverse=True); return at[u], i.reshape(-1, 3)
def comps(f, n): from drape import comps as c; return c(f, n)
def normals(v, f, W): n = np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]]); o = np.zeros((W.max()+1, 3)); [np.add.at(o, W[f[:, k]], n) for k in range(3)]; return norm(o)[W]
# ---- where each shape has its joints (metres in the file, feet at 0, wearer's left), what of its picture is cloth, and what colour is its border
hsv = lambda c: (c.max(-1), (c.max(-1)-c.min(-1))/np.maximum(c.max(-1), 1e-3))
def sleeve(p, sh, el, end, r=.085):   # how far down the arm; 0 beyond the hem
    q = p*[1, 1, 1]; q[:, 0] = np.abs(q[:, 0]); d = np.array(el, float)-sh; L = np.linalg.norm(d); d /= L; t = (q-sh)@d; off = np.linalg.norm(q-sh-t[:, None]*d, axis=1); return (t > end) & (off < r) & (q[:, 0] > sh[0]-.02)
def red(c, p):
    v, s = hsv(c); x, y, z = p.T; ax = np.abs(x); cl = ((s > .47) & (v > .22)).astype(float); cl[(ax > .135) & (y > 1.20) & (y < 1.56) & (v > .25)] = 1; cl[(x > .078) & (x < .20) & (z > -.03) & (y > 1.05) & (y < 1.585)] = 1; cl[(v < .20) & (x > .078) & (z > -.02) & (y < 1.585)] = 1
    cl[(y > 1.585) & (ax < .12)] = 0; cl[(z < .01) & (y > 1.500+(x/.105)**2*.085) & (ax < .12)] = 0; cl[y < .082] = 0; T = np.interp(y, [.80, 1.0, 1.1, 1.17, 1.24], [.266, .256, .222, .204, .188]); cl[sleeve(p, (.165, 1.490, -.02), (.232, 1.215, -.02), .240)] = 0; cl[(ax > T) & (y < 1.235) & (z > -.060-.04*(y < .95))] = 0; return cl
def white(c, p):
    y = p[:, 1]; skin = (c[:, 0]-c[:, 2] > .16) & (c[:, 1] > c[:, 2]+.02); cl = (~skin).astype(float); cl[(y > 1.600-.30*np.clip(p[:, 2]+.02, 0, .2))] = 0; cl[(np.abs(p[:, 0]) > .285) & (y < 1.12)] = 0; ax = np.abs(p[:, 0]); cl[(ax < .11) & (p[:, 2] > -.015) & (y > 1.495+.55*ax)] = 0; cl[y < .098] = 0; return cl
def teal(c, p):
    v, s = hsv(c); x, y, z = p.T; ax = np.abs(x); cl = ((s > .36) & (v > .25)).astype(float); cl[(x < -.060) & (x > -.17) & (z > -.02) & (y > 1.05) & (y < 1.590)] = 1; cl[(ax > .13) & (y > 1.10) & (y < 1.55) & (v > .25)] = 1; cl[(z < -.01) & (ax < .17) & (y > 1.1) & (y < 1.57)] = 1; cl[(y > 1.545) & (x > -.105) & (x < .055)] = 0; cl[(y > 1.600) & (x < .07)] = 0; cl[y > 1.625] = 0; cl[(z < .01) & (y > 1.560+(x/.10)**2*.05) & (ax < .075)] = 0; cl[y < .100] = 0
    cl[(v < .30) & (y > 1.59)] = 0; cl[sleeve(p, (.185, 1.500, -.02), (.245, 1.230, -.02), .405, .095)] = 0; cl[(ax > np.interp(y, [.80, .95, 1.05, 1.10], [.243, .240, .232, .225])) & (y < 1.10)] = 0; return cl
def yellow(c, p): b = sm(c[:, 2]/np.maximum(c[:, 0], .05), .75, .55)*sm(c[:, 0], .35, .5); x, y, z = p.T; e = np.interp(y, [.62, .90, 1.20, 1.50, 1.62], [.020, .028, .036, .056, .074]); return np.where((z > .0) & (np.abs(x-e) < np.interp(y, [.8, 1.2, 1.3], [.085, .085, .04])) & (y > .63), sm(x-e, -.006, .006), b)
def gold(c, p): return sm(c[:, 1]/np.maximum(c[:, 0], .05), .40, .56)*sm(c[:, 2]/np.maximum(c[:, 0], .05), .66, .56)*(c.max(-1) > .3)
def pink(c, p): v, s = hsv(c); return sm(s, .14, .26)
def lungi(c, p): cl = np.ones(len(p)); cl[(p[:, 1] < .188) | (p[:, 1] > .985)] = 0; cl[(np.abs(p[:, 0]) > .222)] = 0; return cl
def dhoti(c, p): cl = np.ones(len(p)); cl[(p[:, 1] < .130) | (p[:, 1] > .905)] = 0; cl[(np.abs(p[:, 0]) > .225)] = 0; return cl
SHAPES = dict(
  sari=dict(glb='woman-in-traditional-sari', body='Medical_Female_01', cloth=red, border=gold, braid=(1, 1.05), j=dict(upperarm=(.165, 1.490, -.02), lowerarm=(.232, 1.215, -.02), hand=(.283, .975, .015)), waist=(.10, .16)),
  sari_white=dict(glb='indian-old-woman-in-sari', body='Medical_Female_01', cloth=white, border=pink, j=dict(upperarm=(.205, 1.465, -.02), lowerarm=(.285, 1.185, -.035), hand=(.340, .950, .030)), waist=(.10, .16), reach=.09, snug=.45),
  kameez=dict(glb='indian-woman-in-salwar-kameez', body='Medical_Female_01', cloth=teal, border=yellow, braid=(-1, 1.05), j=dict(upperarm=(.185, 1.500, -.02), lowerarm=(.245, 1.230, -.02), hand=(.285, .965, .015)), waist=(.10, .16), legs=.468, reach=.17, soft=22, loose=.085),
  lungi=dict(glb='bangladeshi-man-in-lungi', body='Male_Adult_08', cloth=lungi, border=None, j=None, span=(.188, .985, .115, .985), waist=(.06, .10)),
  dhoti=dict(glb='south-indian-man-in-dhoti', body='Male_Adult_08', cloth=dhoti, border=pink, j=None, span=(.130, .905, .085, .985), waist=(.06, .10)))
def patch(at, f):
    at = np.hstack([at, np.zeros((len(at), 1))]); i, w = weld(at[:, :3]); fw = w[f]; d = np.concatenate([fw[:, [0, 1]], fw[:, [1, 2]], fw[:, [2, 0]]]); k = d[:, 0]*len(i)+d[:, 1]; r = d[:, 1]*len(i)+d[:, 0]; op = d[~np.isin(k, r)]; nx = dict(zip(op[:, 1].tolist(), op[:, 0].tolist())); seen = set()
    for s0 in list(nx):
        if s0 in seen: continue
        L = [s0]; seen.add(s0); c = nx[s0]
        while c in nx and c not in seen: L.append(c); seen.add(c); c = nx[c]
        p = at[i[L], :3]; m = p.mean(0); per = np.linalg.norm(p-np.roll(p, 1, 0), axis=1).sum()
        if len(L) < 3 or not (per < .05 or (per < 1.3 and .70 < m[1] < 1.22 and .12 < abs(m[0]) and np.ptp(p[:, 1]) < .45)): continue
        rings = [i[L]]; n = len(at); add = []   # rings drawn in towards the middle
        for q in (.75, .5, .25): add.append(at[i[L]]*q+at[i[L]].mean(0)*(1-q)); rings.append(np.arange(len(L))+n); n += len(L)
        add.append(at[i[L]].mean(0, keepdims=True)); mid = n; N = np.concatenate(add); N[:, 5] = at[i[L], 5].min(); N[:, 6] = 1; at = np.concatenate([at, N]); j = np.arange(len(L)); j2 = np.roll(j, -1); T = []
        for a, b in zip(rings[:-1], rings[1:]): T += [np.stack([a[j], a[j2], b[j]], 1), np.stack([a[j2], b[j2], b[j]], 1)]
        T.append(np.stack([rings[-1][j], rings[-1][j2], np.full(len(L), mid)], 1)); f = np.concatenate([f]+T); None if per < .1 else print('   closed', len(L), m.round(2), per.round(2))
    return at, f
def shape(name, glbs, out):
    import people as P
    S = SHAPES[name]; g = read_glb(f"{glbs}/{S['glb']}.glb"); v, uv, f, im = g['v'], g['uv'], g['f'], g['c']; v = v-[0, v[:, 1].min(), 0]; H, W_ = im.shape[:2]; look = lambda u: im[np.clip((u[:, 1]*H).astype(int), 0, H-1), np.clip((u[:, 0]*W_).astype(int), 0, W_-1)]
    at = np.hstack([v, uv])
    for r in range(3):   # finer where cloth meets skin, then cut along the line
        s = S['cloth'](look(at[:, 3:]), at[:, :3]); i, w = weld(at[:, :3]); b_ = S['border'](look(at[:, 3:]), at[:, :3])*s if S['border'] else s*0; near = np.zeros(len(f), bool)
        for z in (s, b_): o = np.zeros(len(i)); np.maximum.at(o, w, z); mn = np.ones(len(i)); np.minimum.at(mn, w, z); near |= np.ptp(((o+mn)/2)[w][f], axis=1) > .15
        for _ in range(r == 0): z = np.zeros(len(i), bool); z[w[f[near]]] = True; near = z[w[f]].any(1)
        at, f = refine(at, f, near, w)
    s = S['cloth'](look(at[:, 3:]), at[:, :3]); i, w = weld(at[:, :3]); q = np.zeros(len(i)); c = np.bincount(w); np.add.at(q, w, s); q = smoother(w[f], len(i))(q/c, 20)-.5; lo = q[w][f].max(1) < 0; l = comps(w[f[lo]], len(i))[w[f[lo][:, 0]]]; a = np.linalg.norm(np.cross(at[f[lo][:, 1], :3]-at[f[lo][:, 0], :3], at[f[lo][:, 2], :3]-at[f[lo][:, 0], :3]), axis=1)/2; big = np.bincount(l, a); small = f[lo][big[l] < .010]; q[w[small]] = .5; q = np.where(q > 0, q, q); near = np.zeros(len(i), bool); near[w[small]] = True
    for _ in range(6): near[w[f[near[w[f]].any(1)]]] = near[w[f[near[w[f]].any(1)]]]; g_ = near[w[f]].any(1) & (at[f][:, :, 1].mean(1) < 1.36); z = np.zeros(len(i), bool); z[w[f[g_]]] = True; near |= z
    inn = near & (np.abs(at[i, 0]) < .18) & (at[i, 1] < 1.36) & (at[i, 1] > .10); q[inn] = np.maximum(q[inn], .1); 
    c3 = look(at[:, 3:]); mean = lambda x: np.bincount(w, x)/c; bd = mean((S['border'](c3, at[:, :3]) if S['border'] else 0*s)*s)
    if S.get('braid'):   # the plait lies over the cloth: take it away and let the cloth close beneath it
        ng = smoother(w[f], len(i)); hr = mean((c3.max(1) < .24).astype(float)); y_ = at[i, 1]; hr = ng((hr > .20).astype(float), 9) > .03; sd_, lo_ = S['braid']; hr &= (at[i, 0]*sd_ > .02) & (y_ > lo_); X = at[i, :3].copy(); keep_ = ~hr; X[hr, 2] -= .02
        for _ in range(1500): Y_ = ng(X, 1, 1.); X[hr] = Y_[hr]; bd[hr] = ng(bd, 1, 1.)[hr]
        z = hr.copy()
        for _ in range(3): z[w[f[z[w[f]].any(1)]]] = True
        for _ in range(12): Y_ = ng(X, 1, .5); X[z] = Y_[z]
        at[:, :3] = X[w]; print('plait lifted', hr.sum())
    ar_ = np.linalg.norm(np.cross(at[f[:, 1], :3]-at[f[:, 0], :3], at[f[:, 2], :3]-at[f[:, 0], :3]), axis=1)/2; bd = smoother(w[f], len(i))(bd, 4)
    for inside in (0, 1):   # no islands, either way
        fw_ = w[f]; m = (bd[fw_] > .5).all(1) if inside else (bd[fw_] <= .5).all(1); l = comps(fw_[m], len(i)); a_ = np.bincount(l[fw_[m][:, 0]], ar_[m], len(i)); bad = (a_[l] < .0035) & (a_[l] > 0); bd[bad] = 0 if inside else 1
    bd = smoother(w[f], len(i))(bd, S.get('soft', 8)); at = np.hstack([at, bd[w][:, None]]); at, f = clip(at, f, q[w])
    i, w = weld(at[:, :3]); l = comps(w[f], len(i))[w[f[:, 0]]]; a = np.linalg.norm(np.cross(at[f[:, 1], :3]-at[f[:, 0], :3], at[f[:, 2], :3]-at[f[:, 0], :3]), axis=1); big = np.bincount(l, a); f = f[big[l] > .02]; u, i = np.unique(f, return_inverse=True); at, f = at[u], i.reshape(-1, 3)
    at, f = patch(at, f)
    # ---- the body it goes over, standing as the shape stands
    b = P.load(S['body']); J = b['J']; ix = P.ix; A, O = P.rest(b); B = np.array([np.eye(3)]*len(P.BONES)); E = J.copy(); ref = J.copy(); sy = J[ix['neck_01']][1]/(1.565 if S['j'] else 1.60); sc = np.array([sy, sy, sy]); off = np.zeros(3)
    if S['j']:
        sc[0] = J[ix['upperarm_l']][0]/S['j']['upperarm'][0]; sc[1] = J[ix['upperarm_l']][1]/S['j']['upperarm'][1]
        for k, p in S['j'].items():
            for sd, m in (('_l', 1), ('_r', -1)): ref[ix[k+sd]] = np.array([m*p[0], p[1], p[2]])*sc
        off[2] = J[ix['upperarm_l']][2]-ref[ix['upperarm_l']][2]; ref += off*np.array([0, 0, 1])
        for i, n in enumerate(P.BONES):
            p = P.PARENT[i]
            if p < 0 or p > 1000: continue
            B[i] = B[p]; E[i] = E[p]+B[p]@(J[i]-J[p])
            for k, c in (('upperarm', 'lowerarm'), ('lowerarm', 'hand')):
                if n.startswith(k): B[i] = P.aim(J[ix[c+n[-2:]]]-J[i], ref[ix[c+n[-2:]]]-ref[i])
    if 'span' in S: a_, b_, lo_, hi_ = S['span']; at[:, 1] = (lo_+(at[:, 1]-a_)*(hi_-lo_)/(b_-a_))/sc[1]; at[:, 0] *= S.get('slim', 1)
    v = at[:, :3]*sc+off; bv = np.einsum('vb,bij,vj->vi', b['w'], B, b['v'])+b['w']@(E-np.einsum('bij,bj->bi', B, J)); c = b['c'][[not b['mats'][k].endswith('opacity') for k in b['mat']]]; rg = np.random.default_rng(3); ar = np.linalg.norm(np.cross(bv[c[:, 1]]-bv[c[:, 0]], bv[c[:, 2]]-bv[c[:, 0]]), axis=1); t = rg.choice(len(c), 90000, p=ar/ar.sum()); r = rg.random((len(t), 2)); m = r.sum(1) > 1; r[m] = 1-r[m]; r = np.stack([1-r.sum(1), r[:, 0], r[:, 1]], 1); sp = (bv[c[t]]*r[:, :, None]).sum(1); sw = (b['w'][c[t]]*r[:, :, None]).sum(1); sn = norm(np.cross(bv[c[t, 1]]-bv[c[t, 0]], bv[c[t, 2]]-bv[c[t, 0]]))
    i, w = weld(v); vi = v[i].copy(); fw = w[f]; S_ = smoother(fw, len(i)); arm = sw[:, [k for k, n in enumerate(P.BONES) if n.startswith(('upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1); fore = sw[:, [k for k, n in enumerate(P.BONES) if n.startswith(('lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1) < .3; al_ = (sp, sw, sn, arm); sp, sw, sn, arm = sp[fore], sw[fore], sn[fore], arm[fore]; tr = cKDTree(sp); hang = J[ix['pelvis']][1]+S['waist'][0]
    for _ in range(7):   # nothing of the body may stand through it
        d, k = tr.query(vi, 12); h = ((vi[:, None]-sp[k])*sn[k]).sum(-1); wt = np.exp(-(d/.02)**2)+1e-9; h = (h*wt).sum(1)/wt.sum(1); nn = norm((sn[k]*wt[..., None]).sum(1)); lack = np.clip(.007-h, 0, .05)*(d[:, 0] < .06)*sm(vi[:, 1], hang-.12, hang+.02); vi += nn*S_(lack, 7)[:, None]
    if S['j'] is None:
        for _ in range(4): d, k = tr.query(vi, 12); h = ((vi[:, None]-sp[k])*sn[k]).sum(-1).mean(1); nn = norm(sn[k].mean(1)); go = sm(vi[:, 1], .885, .930); vi += nn*S_((-.012-h)*go, 2)[:, None]
    if S['j']:
        for _ in range(3): d, k = tr.query(vi, 12); h = ((vi[:, None]-sp[k])*sn[k]).sum(-1).mean(1); nn = norm(sn[k].mean(1)); go = sm(vi[:, 1], *S.get('collar', (1.385, 1.44)))*(np.abs(vi[:, 0]) < .16); vi -= nn*S_(np.clip(h-.012, 0, .05)*go*S.get('snug', .7), 5)[:, None]
    sp, sw, sn, arm = al_; up = J[ix['lowerarm_l']][1] if S['j'] is None else ref[ix['lowerarm_l']][1]; slv = (sw[:, [k for k, n in enumerate(P.BONES) if n.startswith(('hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1) < .02) & ((arm < .5) | (sp[:, 1] > up-S.get('reach', .05))); q_, m_ = sp[slv], sn[slv]; sw_ = sw[slv]; ti = arm[slv] < .5; vn = np.zeros((len(i), 3)); [np.add.at(vn, fw[:, a_], np.cross(vi[fw[:, 1]]-vi[fw[:, 0]], vi[fw[:, 2]]-vi[fw[:, 0]])) for a_ in range(3)]; vn = norm(S_(norm(vn), 3))
    def like(pick, thr): d, k = cKDTree(q_[pick]).query(vi, 60); ok = ((m_[pick][k]*vn[:, None]).sum(-1) > thr)+1e-6; wt = ok/(d+.012)**4; return (sw_[pick][k]*wt[..., None]).sum(1)/wt.sum(1)[:, None], np.where(ok > .5, d, 9).min(1)   # skin that faces the same way: a sleeve follows its arm, the cloth beside it the ribs
    wa, da = like(np.ones(len(q_), bool), .25); wb, _ = like(ti, -.2); far = np.maximum(sm(da, S.get('loose', .045), S.get('loose', .045)+.04), sm(up+.03-S.get('reach', .05)-vi[:, 1], 0, .06))[:, None]; w_ = S_(wa*(1-far)+wb*far, 12); legs = [q for q, n in enumerate(P.BONES) if n.startswith(('thigh', 'calf', 'foot', 'ball'))]; lg = np.zeros(len(vi), bool)
    if 'legs' in S: yr = at[i, 1]; lg = yr < S['legs']; dl, kl = cKDTree(sp[slv]).query(vi[lg], 16); wl = sw_[kl].mean(1); w_[lg] = wl
    w_[~lg, ix['pelvis']] += w_[~lg][:, legs].sum(1); w_[np.ix_(~lg, legs)] = 0
    o = np.argsort(-w_, 1)[:, :3]; ww = np.take_along_axis(w_, o, 1); t = sm(hang-vi[:, 1], 0, S['waist'][1])*(np.abs(w_[:, [k for k, n in enumerate(P.BONES) if n.startswith(('upperarm', 'lowerarm', 'hand'))]].sum(1)) < .08); t = np.where(lg, 0, t); sk = t > .002; ww[sk, 2] = 0; ww /= ww.sum(1, keepdims=True); idn = o[:, 0]+o[:, 1]*64+np.where(sk, 0, o[:, 2]*4096); w0 = np.where(sk, 2+t, ww[:, 0]); w1 = np.where(sk, ww[:, 0], ww[:, 1])
    Jr = O.copy(); lift = P.stand(b, b['v'], b['v'], b['w'])[0][:, 1].min(); G = np.einsum('bij,bkj->bik', B, A)
    def pose(R_):
        q = np.zeros_like(R_); q[sk] = skirt.pose(R_[sk], R_[sk], idn[sk], w0[sk], w1[sk], Jr, G, E, P.BONES)[0]; n = ~sk
        for a in range(3): q[n] += ww[n, a:a+1]*(np.einsum('vij,vj->vi', G[o[n, a]], R_[n]-Jr[o[n, a]])+E[o[n, a]])
        return q
    R_ = vi.copy()
    for a in range(40):
        e = vi-pose(R_); R_ += e*.8
    print(name, 'cloth', len(f), 'tris; hung to within', np.abs(e).max().round(4), 'joint scale', sc.round(3), flush=True)
    np.savez_compressed(f'{out}/{name}.npz', v=R_[w], f=f, uv=at[:, 3:5], bd=at[:, 5], made=at[:, 6], stand=vi[w], id=idn[w], w0=w0[w], w1=w1[w], J=Jr, lift=lift, raw=at[:, :3])
if __name__ == '__main__':
    glbs, sys.argv = sys.argv[1], sys.argv[:1]+sys.argv[2:]; names = sys.argv[4:] or list(SHAPES); out = sys.argv[3]; os.makedirs(out, exist_ok=True)
    from multiprocessing import get_context
    with get_context('fork').Pool(4) as p: p.starmap(shape, [(n, glbs, out) for n in names], 1)
