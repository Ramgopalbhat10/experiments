#!/usr/bin/env python3
"""The people of the old city, cast from Microsoft's Rocketbox avatars (MIT): a head, a set of clothes, and the colouring of the Deccan.
Each keeps two 1024 pages: what they wear, then who they are. usage: people.py ROCKETBOX_DUMPS ROCKETBOX_AVATARS OUT DRAPES GLB_DIR [name ...]"""
import sys, os, json, math, glob, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image
from scipy.ndimage import gaussian_filter
from drape import raster
dumps, avatars, out, drapes, glbs = (sys.argv+['', ''])[1:6]; os.makedirs(out, exist_ok=True); PG = 1024
GLBS = os.environ.get('HAIR', glbs+'/../../obj/glb')   # the hair artists' card sets
R = json.load(open(os.path.dirname(os.path.abspath(__file__))+'/rest.json')); BONES, PARENT = R['bones'], R['parent']; ix = {n: i for i, n in enumerate(BONES)}; REF = np.array(R['joints'])
norm = lambda a: a/np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9); lw = np.array([.30, .59, .11]); sm = lambda x, a, b: (lambda t: t*t*(3-2*t))(np.clip((x-a)/(b-a), 0, 1))
lin = lambda a: np.where(a <= .04045, a/12.92, ((a+.055)/1.055)**2.4); srgb = lambda a: np.where(a <= .0031308, a*12.92, 1.055*np.maximum(a, 1e-9)**(1/2.4)-.055)
def rot(ax, an): ax = norm(np.array(ax, float)); K = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]]); return np.eye(3)+math.sin(an)*K+(1-math.cos(an))*K@K
def aim(a, b): a, b = norm(a), norm(b); c = np.cross(a, b); s = np.linalg.norm(c); return np.eye(3) if s < 1e-6 else rot(c, math.atan2(s, a@b))
# ---- their bones, in our names
OURS = {'MJaw': 'jaw', 'LEye': 'eye_l', 'REye': 'eye_r', 'Pelvis': 'pelvis', 'Spine': 'spine_01', 'Spine1': 'spine_02', 'Spine2': 'spine_03', 'Neck': 'neck_01', 'Head': 'head'}
for c, s in (('L', 'l'), ('R', 'r')):
    OURS.update({f'{c} Clavicle': 'clavicle_'+s, f'{c} UpperArm': 'upperarm_'+s, f'{c} Forearm': 'lowerarm_'+s, f'{c} Hand': 'hand_'+s, f'{c} Thigh': 'thigh_'+s, f'{c} Calf': 'calf_'+s, f'{c} Foot': 'foot_'+s, f'{c} Toe0': 'ball_'+s})
    for k, f in enumerate(('thumb', 'index', 'middle', 'ring', 'pinky')): OURS.update({f'{c} Finger{k}': f'{f}_01_{s}', f'{c} Finger{k}1': f'{f}_02_{s}', f'{c} Finger{k}2': f'{f}_03_{s}'})
FACE = dict(MBottomLip='jaw', MTongue='jaw', LMouthBottom='jaw', RMouthBottom='jaw', LEyeBlinkTop='lids', REyeBlinkTop='lids')   # what else goes with the jaw, and the lids that blink
def load(n):
    d = np.load(f'{dumps}/{n}.npz', allow_pickle=True); b = [str(x)[6:] for x in d['bones']]; W = np.zeros((len(d['v']), len(BONES))); J = np.zeros((len(BONES), 3)); ours = [ix[OURS.get(x) or FACE.get(x, 'head')] for x in b]
    for i, o in enumerate(ours): W[:, o] += d['w'][:, i]
    for x, h in zip(b, d['heads']):
        if x in OURS: J[ix[OURS[x]]] = h
    J[ix['lids']] = (J[ix['eye_l']]+J[ix['eye_r']])/2; J[0] = [0, J[1][1]*.868, 0]; W[W.sum(1) < 1e-4, ix['spine_03']] = 1; W /= W.sum(1, keepdims=True); eye = sum(d['w'][:, b.index(x)] for x in ('LEye', 'REye')); lid = sum(d['w'][:, b.index(x)] for x in ('LEyeBlinkTop', 'REyeBlinkTop')); D = os.path.dirname(glob.glob(f'{avatars}/*/{n}/Export')[0])
    return dict(name=n, v=d['v'].astype(float), c=d['corner'], uv=d['uv'].astype(float), n=d['n'].astype(float), mat=d['mat'], mats=[str(m) for m in d['mats']], w=W, J=J, eye=eye, lid=lid, dir=D, face={x: d['heads'][b.index(x)] for x in ('MNose', 'MUpperLip', 'MBottomLip', 'LEye', 'REye', 'MMiddleEyebrow', 'LMouthCorner')})
def tga(a, kind, what): p = glob.glob(f"{a['dir']}/Textures/*_{kind}_{what}.tga"); return np.asarray(Image.open(p[0]).convert('RGBA')).astype(np.float32)/255 if p else None
def rest(a):
    """Rotations and origins that take their stance to ours, fingers a little closed."""
    J = a['J']; A = [np.eye(3) for _ in BONES]; O = J.copy(); dr = lambda K, p, c: K[ix[c]]-K[ix[p]]
    def aimed(b, c, yaw=0.):
        s, t = dr(J, b, c), dr(REF, b, c)
        if yaw: s, t = s*[1, 0, 1], norm(s*[1, 0, 1])*(1-yaw)+norm(t*[1, 0, 1])*yaw
        return aim(s, t)
    curl = dict(thumb=(4, 12, 16), index=(16, 26, 18), middle=(21, 32, 22), ring=(26, 36, 24), pinky=(30, 38, 26))
    for i, n in enumerate(BONES):
        p = PARENT[i]
        if p > 1000 or p < 0: continue
        A[i] = A[p]; O[i] = O[p]+A[p]@(J[i]-J[p]); s = n[-2:]
        if n.startswith('upperarm'): A[i] = aimed(n, 'lowerarm'+s)
        elif n.startswith('lowerarm'): A[i] = aimed(n, 'hand'+s)
        elif n.startswith('thigh'): A[i] = aimed(n, 'calf'+s)
        elif n.startswith('calf'): A[i] = aimed(n, 'foot'+s)
        elif n.startswith('foot'): A[i] = aimed(n, 'ball'+s, .5)
        elif n.startswith('hand'):
            f = lambda K: (lambda m, a_: np.stack([m, norm(a_-m*(a_@m)), np.cross(m, norm(a_-m*(a_@m)))], 1))(norm(dr(K, n, 'middle_01'+s)), dr(K, 'pinky_01'+s, 'index_01'+s)); A[i] = f(REF)@f(J).T
        elif n[:-5] in curl:
            k = int(n[-3])-1; f = n[:-5]; h = ix['hand'+s]; mid = A[h]@dr(J, 'hand'+s, 'middle_01'+s); ac = A[h]@dr(J, 'pinky_01'+s, 'index_01'+s); pal = norm(np.cross(mid, ac)); pal = pal if pal[1] < 0 else -pal
            d = A[p]@(dr(J, n, f'{f}_0{k+2}{s}') if k < 2 else dr(J, f'{f}_0{k}{s}', n)); axis = np.cross(d, pal if f != 'thumb' else norm(pal*.6-norm(ac)*.8)); A[i] = rot(axis, math.radians(curl[f][k]*.8))@A[p]
    return np.array(A), O
def stand(a, V, Nn, w): A, O = rest(a); B = np.einsum('vb,bij->vij', w, A); t = O-np.einsum('bij,bj->bi', A, a['J']); return np.einsum('vij,vj->vi', B, V)+w@t, np.einsum('vij,vj->vi', B, Nn)
def recolour(c, tone, ref, m, keep=.55, gamma=.92):
    """Skin of another complexion, with this one's pores, creases, lips and blushes. c, ref linear."""
    goal = lin(np.array(tone)/255.); l = c@lw; l0 = ref@lw; rel = np.clip(l/l0, .02, 3)**gamma; ch = np.clip((c/np.maximum(l, 1e-4)[..., None])/(ref/l0), .4, 2.2)**keep; r = goal*ch; r = r/np.maximum(r@lw, 1e-5)[..., None]*(goal@lw)*rel[..., None]; return c*(1-m[..., None])+r*m[..., None]
def likeness(c, ref, w=1.):
    l = np.maximum(c, 1e-4); a, b = np.log(l[..., 0]/l[..., 1])-math.log(ref[0]/ref[1]), np.log(l[..., 2]/l[..., 1])-math.log(ref[2]/ref[1]); y = np.log(np.maximum(c@lw, 1e-4)/(ref@lw)); return np.exp(-(a/(.30*w))**2-(b/(.42*w))**2)*sm(y, -2.9, -1.7)
def bylook(img, uv, f, sel, pick):   # the colour most of some triangles have
    p = uv[f[sel]].mean(1) if pick is None else uv[f[sel]].reshape(-1, 2); H, W_ = img.shape[:2]; q = img[np.clip(((1-p[:, 1])*H).astype(int), 0, H-1), np.clip((p[:, 0]*W_).astype(int), 0, W_-1)]; return np.median(q, 0)
def frames(P, uv, f):   # tangent and bitangent of each triangle (v up)
    a, b = P[f[:, 1]]-P[f[:, 0]], P[f[:, 2]]-P[f[:, 0]]; c, d = uv[f[:, 1]]-uv[f[:, 0]], uv[f[:, 2]]-uv[f[:, 0]]; r = c[:, 0]*d[:, 1]-c[:, 1]*d[:, 0]; r = np.where(np.abs(r) < 1e-14, 1e-14, r)[:, None]; return norm((a*d[:, 1:]-b*c[:, 1:])/r), norm((b*c[:, :1]-a*d[:, :1])/r)
def shade(v, f, n, far=.35, rays=64):   # how open to the sky each point is
    import trimesh; m = trimesh.Trimesh(v, f, process=False); from trimesh.ray.ray_pyembree import RayMeshIntersector; q = RayMeshIntersector(m); k = np.arange(rays)+.5; z = np.sqrt(1-k/rays); ph = k*2.399963; r = np.sqrt(1-z*z); t = norm(np.cross(n, np.where(np.abs(n[:, 1:2]) < .9, [[0, 1, 0]], [[1, 0, 0]]))); b = np.cross(n, t); o = np.zeros(len(v))
    for i in range(rays): d = t*(r[i]*math.cos(ph[i]))+b*(r[i]*math.sin(ph[i]))+n*z[i]; o += q.intersects_any(v+n*.002, d)
    return 1-o/rays
def tex(im, u): H, W_ = im.shape[:2]; x, y = np.clip(u[..., 0], 0, 1)*W_-.5, np.clip(1-u[..., 1], 0, 1)*H-.5; from scipy.ndimage import map_coordinates; return np.stack([map_coordinates(im[..., k], [y, x], order=1, mode='nearest') for k in range(im.shape[2])], -1)
def noise(p, k, seed):   # value noise through space, k a metre
    q = p*k; i = np.floor(q).astype(np.int64); t = q-i; t = t*t*(3-2*t); o = 0
    for c in range(8): d = np.array([c & 1, c >> 1 & 1, c >> 2]); h = i+d; r = (np.sin(h[..., 0]*127.1+h[..., 1]*311.7+h[..., 2]*74.7+seed)*43758.5453) % 1; o = o+r*np.prod(np.where(d, t, 1-t), -1)
    return o*2-1
def folds(q, n):   # the many small folds a six-yard cloth falls into: slanting to the shoulder in front, straight down behind and at the sides
    x, y, z = q[..., 0], q[..., 1], q[..., 2]; w = noise(q, 5, 21)*.050+noise(q, 13, 22)*.014; tri = lambda t: (lambda u: 1-np.abs(u)**1.5)(2*(t % 1)-1); front = n[..., 2] > 0; up = sm(y, .86, .98); a = x*.88-y*.47+w*.6; b = (x if True else z)+w*.8+z*.35; amp = .15+.85*sm(noise(q, 6, 23), -.30, .45)
    h = np.where(front, up*tri(a/.031)*.0024+(1-up)*tri(b/.060)*.0028, tri(b/.047)*.0024)*amp; k = np.where(front, up*tri(a/.031)+(1-up)*tri(b/.060), tri(b/.047)); return h, 1-.20*amp*(1-k)
def weave(style, q, n, src, bdf, edge, along):
    """Cloth at points q: linear colour, dye mask (1 dyed), roughness, height in metres. src: the picture the shape came with; edge: distance into the border; along: along it."""
    v = src.max(-1); s = (v-src.min(-1))/np.maximum(v, 1e-3); W_ = 1; th = np.arctan2(q[..., 0], q[..., 2]); U, Y = np.where((np.abs(q[..., 0]) > .155) & (q[..., 1] > .98), q[..., 2]*1.1, th*.19), q[..., 1]; g = lambda x: np.array(x)**2.2; z = lambda *k: np.zeros(q.shape[:-1]+k); warp = noise(q*[1, .06, 1], 1500, 3); slub = noise(q*[.05, 1, .05], 900, 7); yarn = 1+.09*warp+.09*slub+.05*noise(q, 260, 5); wr = noise(q*[1, .35, 1], 22, 9)*.0016+noise(q*[1, .5, 1], 48, 11)*.0006
    if style in ('silk', 'cotton'):
        hair = sm(.24-v, 0, .05)*(q[..., 0] > .04); hair = hair*0; bd = sm(bdf, .47, .53); base = np.ones(q.shape)*(.62*yarn)[..., None]; e = np.minimum(edge*100, 9)
        if style == 'silk':
            cell = np.stack([(U/.046) % 1-.5, ((Y/.046)+.5*(np.floor(U/.046) % 2)) % 1-.5], -1)*1.55; r = np.hypot(cell[..., 0]*1.15, cell[..., 1]*.85); but = sm(r, .155, .12)*sm(np.abs(np.sin(np.arctan2(cell[..., 1], cell[..., 0])*3)), .10, .35)+sm(r, .05, .03); but = np.clip(but, 0, 1)*(1-bd)*(1-hair); gold = np.array([.66, .40, .115])*(1+.16*warp+.12*slub)[..., None]
            a = (along*100/2.1) % 1-.5; tem = sm(e-(1.1+1.5*(1-np.abs(a)*2)), .08, -.08)*(e > .9); band = np.clip(1-tem*.9-(sm(np.abs(e-.55), .12, .06))-(sm(np.abs(e-3.2), .12, .06))-sm(np.abs(e-3.7), .10, .05)-.55*(sm(np.abs(((e-3.9)*1.1) % 1-.5), .18, .28)*sm(np.abs((along*100*1.1) % 1-.5), .18, .28)*(e > 3.9)), 0, 1); zari = np.maximum(bd*band, but*.9); mask = (1-hair)*(1-zari); col = base*(1-zari[..., None])+gold*zari[..., None]; low = (bd*(1-band))[..., None]; col = col*(1-.45*low); rough = .52-.16*zari; ht = zari*.00025
        else:
            u2, v2 = U/.075, Y/.075+.5*(np.floor(U/.075) % 2); cx, cy = u2 % 1-.5, v2 % 1-.5; r = np.hypot(cx, cy); an = np.arctan2(cy, cx); fl = sm(r, .17+.07*np.cos(an*5), .15+.07*np.cos(an*5))-.0; dot = sm(r, .06, .045); vine = sm(np.abs(r-.36-.03*np.sin(an*8)), .022, .010)*.8; pr = np.clip(fl*(1-dot)+vine, 0, 1)*(1-bd)*(1-hair); a = (along*100/1.6) % 1-.5; stripe = np.clip(sm(np.abs(e-.4), .16, .10)+sm(np.abs(e-3.4), .14, .08)+sm(np.hypot(a*1.6, e-1.9), .62, .52)*sm(np.hypot(a*1.6, e-1.9), .22, .30), 0, 1)
            cream = np.array([.74, .64, .47])*yarn[..., None]; k = np.maximum(pr*.85, bd*stripe*.9)[..., None]; col = base*(1-.35*(bd*(1-stripe))[..., None])*(1-k)+cream*k; mask = (1-hair)*(1-k[..., 0]); rough = .86+z(); ht = z()
        col = col*(1-hair[..., None])+np.array([.012, .010, .009])*(1+.5*noise(q*[3, .4, 3], 300, 2))[..., None]*hair[..., None]; rough = np.where(hair > .5, .42, rough); hf, cav = folds(q, n); ht = ht+hf; col = col*cav[..., None]; pl = sm(np.abs(q[..., 0]-.0), .085, .055)*sm(Y, .98, .86)*(n[..., 2] > .2); ht = ht+wr+pl*.0045*np.abs(np.sin(q[..., 0]*math.pi/.026))**.6-hair*wr; col = col*(1-.45*pl*(1-np.abs(np.sin(q[..., 0]*math.pi/.026))**.5))[..., None]
    elif style == 'kurti':
        bd = sm(bdf, .47, .53); hf, cav = folds(q, n); hf = np.where(bd > .5, hf*1.3, hf*.6); cav = np.where(bd > .5, cav, .5+.5*cav); u2, v2 = U/.060, Y/.060+.5*(np.floor(U/.060) % 2); cx, cy = u2 % 1-.5, v2 % 1-.5; r = np.hypot(cx, cy); an = np.arctan2(cy, cx); fl = sm(r, .20+.06*np.cos(an*6), .175+.06*np.cos(an*6))*(1-sm(r, .07, .05)); top = Y > .86; hem = sm(np.abs(Y-.485), .024, .019)*(Y > .44); hem = np.maximum(hem*sm(np.abs((U/.022) % 1-.5), .16, .24), sm(np.abs(np.abs(Y-.485)-.026), .0035, .002)); pr = np.clip(fl*(Y > .53)+hem*(Y > .44), 0, 1)*(1-bd)
        cream = np.array([.80, .70, .52])*yarn[..., None]; base = np.ones(q.shape)*(.62*yarn)[..., None]; e = np.minimum(edge*100, 9); k = (pr*.9)[..., None]; stole = np.array([.78, .69, .53])*yarn[..., None]; trim = (sm(np.abs(e-1.3), .55, .45)+.8*sm(np.abs(e-2.4), .16, .10))[..., None]; stole = stole*(1-trim)+np.array([.50, .20, .05])*yarn[..., None]*trim; col = (base*(1-k)+cream*k)*(1-bd[..., None])+stole*bd[..., None]; col = col*cav[..., None]; return col, (1-k[..., 0])*(1-bd), .88+z(), wr+hf, None
    elif style == 'shawl':
        bd = sm(bdf, .32, .42); base = np.ones(q.shape)*(.70*yarn)[..., None]; e = np.minimum(edge*100, 9); k = (bd*np.clip(sm(np.abs(e-.35), .30, .2)+sm(np.abs(e-1.35), .16, .1), 0, 1)); col = base; mask = np.ones(q.shape[:-1]); rough = .9+z(); hf, cav = folds(q, n); ht = wr+hf; col = col*cav[..., None]; return col, mask, rough, ht, k
    else:   # a checked lungi, or a plain dhoti with a thin gold line
        base = np.ones(q.shape)*(.72*yarn)[..., None]; ht = wr*1.2; rough = .9+z(); mask = np.ones(q.shape[:-1])
        if style == 'check': c1, c2 = (U/.045) % 1, (Y/.045) % 1; st = lambda c, a, w: sm(np.abs(c-a), w+.02, w); d1 = np.clip(st(c1, .25, .20)+st(c1, .62, .03)+st(c1, .78, .03), 0, 1); d2 = np.clip(st(c2, .25, .20)+st(c2, .62, .03)+st(c2, .78, .03), 0, 1); col = base*(1-.62*(d1+d2)/2)[..., None]+.12*(d1*d2)[..., None]*g([.9, .9, .8])
        else: bd = sm(bdf, .32, .42); gold = np.array([.62, .40, .13])*yarn[..., None]; col = base*(1-bd[..., None])+gold*bd[..., None]; mask = 1-bd; rough = rough-.4*bd
    return col, mask, rough, ht, None
def smooth_n(v, f): u, w = np.unique(np.round(v, 5), axis=0, return_inverse=True)[:2] if False else (None, np.unique(np.round(v, 5), axis=0, return_inverse=True)[1].reshape(-1)); q = np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]]); o = np.zeros((w.max()+1, 3)); [np.add.at(o, w[f[:, k]], q) for k in range(3)]; return norm(o)[w]
def thin(v, n, f, at, want):
    import subprocess, tempfile; i, w = np.unique(np.round(v, 5), axis=0, return_index=True, return_inverse=True)[1:]; w = w.reshape(-1); fw = w[f]; fw = fw[(fw[:, 0] != fw[:, 1]) & (fw[:, 1] != fw[:, 2]) & (fw[:, 0] != fw[:, 2])]
    with tempfile.TemporaryDirectory() as d: np.hstack([v[i], n[i], at[i]]).astype('<f4').tofile(d+'/m.v'); fw.astype('<u4').tofile(d+'/m.f'); print(subprocess.run(['node', os.path.dirname(os.path.abspath(__file__))+'/simplify.mjs', d+'/m', os.environ['NODE_MODULES'], str(want)], check=True, capture_output=True, text=True).stdout.rstrip()); g = np.fromfile(d+'/m.f', '<u4').astype(int).reshape(-1, 3)
    u, j = np.unique(g, return_inverse=True); return i[u], j.reshape(-1, 3)
def unfold(v, f, n):   # creases that thinning turned inside out are eased flat
    v = v.copy(); e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); e = np.concatenate([e, e[:, ::-1]])
    for r in range(12):
        q = norm(np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]])); bad = ((q[:, None]*n[f]).sum(-1) < .05).all(1); m = np.zeros(len(v), bool); m[f[bad]] = True
        if r == 0: b0 = bad.sum()
        if not bad.any(): break
        s_, c = np.zeros_like(v), np.zeros(len(v)); np.add.at(s_, e[:, 0], v[e[:, 1]]); np.add.at(c, e[:, 0], 1); v[m] = v[m]*.4+.6*s_[m]/c[m][:, None]
    print('   turned over', b0, 'left', bad.sum()); return v
def onto(fine, q, n):   # where on the fine cloth does each painted point lie: the nearer of the first hits outwards and inwards
    from trimesh.ray.ray_pyembree import RayMeshIntersector; import trimesh; v, f = fine['v'], fine['f']; it = RayMeshIntersector(trimesh.Trimesh(v, f, process=False)); best = np.full(len(q), 1.); tri = np.full(len(q), -1); fn = norm(np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]]))
    for sg in (1, -1):
        o = q-n*sg*1e-4; h = it.intersects_first(o, n*sg); ok = np.nonzero(h >= 0)[0]; t_ = h[ok]; dn = (n[ok]*sg*fn[t_]).sum(1); d = ((v[f[t_, 0]]-o[ok])*fn[t_]).sum(1)/np.where(np.abs(dn) < 1e-6, 1e-6, dn); g = (d < best[ok]) & ((fn[t_]*n[ok]).sum(1) > .2) & (d < .02); best[ok[g]] = d[g]; tri[ok[g]] = t_[g]
    bad = tri < 0
    if bad.any(): from scipy.spatial import cKDTree; tri[bad] = cKDTree(v[f].mean(1)).query(q[bad])[1]
    a, b, c = (v[f[tri, k]] for k in range(3)); p = q; e0, e1, e2 = b-a, c-a, p-a; d00, d01, d11, d20, d21 = (e0*e0).sum(1), (e0*e1).sum(1), (e1*e1).sum(1), (e2*e0).sum(1), (e2*e1).sum(1); den = np.maximum(d00*d11-d01*d01, 1e-14); y = (d11*d20-d01*d21)/den; z = (d00*d21-d01*d20)/den; w = np.clip(np.stack([1-y-z, y, z], 1), 0, 1); w /= w.sum(1, keepdims=True); print('   off the fine cloth', round(bad.mean()*100, 2), '%'); return tri, w
def beneath(v, f, cv, cf):   # what a drape hides altogether would only show through it in motion
    from trimesh.ray.ray_pyembree import RayMeshIntersector; import trimesh; it = RayMeshIntersector(trimesh.Trimesh(cv, cf, process=False)); n = norm(np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]])); r = np.ones(len(f), bool)
    for w in ((.8, .1, .1), (.1, .8, .1), (.1, .1, .8)): o = np.einsum('k,ikj->ij', np.array(w), v[f]); h = it.intersects_first(o+n*.0005, n); r &= (h >= 0) & (np.abs(cv[cf[h, 0]]-o).max(1) < .09)
    print('   hidden under the drape', int(r.sum()), 'of', len(f)); return r
def under(v, n, f, cv, cf, bare, by=.013):   # what stays under a drape draws in from it, so that no stride or raised arm brings it through
    from trimesh.ray.ray_pyembree import RayMeshIntersector; import trimesh; _, w = np.unique(np.round(v, 5), axis=0, return_inverse=True); w = w.reshape(-1); m = w.max()+1; mean = lambda a: np.stack([np.bincount(w, a[:, k], m) for k in range(a.shape[1])], 1)/np.maximum(np.bincount(w, minlength=m), 1)[:, None]
    P, Nw = mean(v), norm(mean(n)); it = RayMeshIntersector(trimesh.Trimesh(cv, cf, process=False)); h = it.intersects_first(P+Nw*.0005, Nw); a = ((h >= 0) & (np.abs(cv[cf[h, 0]]-P).max(1) < .09)).astype(float)*(1-mean(bare[:, None])[:, 0]); e = w[np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])]; e = np.unique(np.sort(e, 1), axis=0); c = np.maximum(np.bincount(e.ravel(), minlength=m), 1); lim = 1-mean(bare[:, None])[:, 0]
    for _ in range(4): a = np.minimum(a*.4+.6*(np.bincount(e[:, 0], a[e[:, 1]], m)+np.bincount(e[:, 1], a[e[:, 0]], m))/c, lim)
    for _ in range(3): Nw = norm(Nw+np.stack([np.bincount(e[:, 0], Nw[e[:, 1], k], m)+np.bincount(e[:, 1], Nw[e[:, 0], k], m) for k in range(3)], 1))
    return v-(Nw*(a*by)[:, None])[w]
def packed(pieces, size=2048):
    """Unfold everything onto one page and paint it there. Each piece: v, n, f, uv (its own picture's), dens, paint(q, uv, n, more) -> colour, dye, roughness, skin, own normal (xyz, tangent) and height."""
    import xatlas; from scipy.ndimage import distance_transform_edt
    A = xatlas.Atlas(); co = xatlas.ChartOptions(); co.max_iterations = 2; co.max_cost = 5.; co.normal_deviation_weight = 1.2; co.straightness_weight = 1.; co.roundness_weight = .005; po = xatlas.PackOptions(); po.resolution = size; po.padding = 5; po.bilinear = True
    for p in pieces: i, w = np.unique(np.round(p['v'], 5), axis=0, return_index=True, return_inverse=True)[1:]; w = w.reshape(-1); p['weld'] = i; A.add_mesh((p['v'][i]*p.get('dens', 1)).astype(np.float32), w[p['f']].astype(np.uint32), p['n'][i].astype(np.float32))
    A.generate(co, po); a = max(A.width, A.height); sc = np.array([A.width/a, A.height/a]); C = np.zeros((size, size, 3)); M = np.zeros((size, size)); R_ = np.full((size, size), .9); S_ = np.zeros((size, size)); NX = np.dstack([np.full((size, size), .5)]*2); cover = np.zeros((size, size), bool)
    for k, p in enumerate(pieces):
        vm, ix_, uv = A[k]; uv = uv*sc; ix_ = ix_.astype(int); f = p['f']; F = len(f); soup = np.arange(F*3).reshape(-1, 3); cu = uv[ix_].reshape(-1, 2).astype(float); P = p['v'][f].reshape(-1, 3); T, B = frames(P, cu, soup); T0, B0 = frames(P, p['uv'][f].reshape(-1, 2), soup); r3 = lambda x: np.repeat(x, 3, 0); more = p['more'][f].reshape(F*3, -1) if 'more' in p else np.zeros((F*3, 0)); q, on = raster(cu, np.hstack([P, p['n'][f].reshape(-1, 3), p['uv'][f].reshape(-1, 2), r3(T), r3(B), r3(T0), r3(B0), more]), soup, size, size, raw=True); yy, xx = np.nonzero(on); q = q[yy, xx].astype(float); n = norm(q[:, 3:6])
        g = lambda t: norm(t-n*(t*n).sum(1, keepdims=True)); t, b = g(q[:, 8:11]), g(q[:, 11:14]); nh, uh, T_h, B_h, mh = n, q[:, 6:8], q[:, 14:17], q[:, 17:20], q[:, 20:]
        if 'fine' in p: H_ = p['fine']; tr, w_ = onto(H_, q[:, :3], n); at_ = lambda a: np.einsum('ij,ijk->ik', w_, a[H_['f'][tr]]); nh = norm(at_(H_['n'])); uh = at_(H_['uv']); mh = at_(H_['more']); a_, b_ = frames(H_['v'], H_['uv'], H_['f']); T_h, B_h = a_[tr], b_[tr]
        g2 = lambda t: norm(t-nh*(t*nh).sum(1, keepdims=True)); c, m, rg, sk, nm, ht = p['paint'](q[:, :3], uh, nh, mh); no = nh if nm is None else norm(g2(T_h)*nm[:, :1]+g2(B_h)*nm[:, 1:2]+nh*nm[:, 2:])
        if ht is not None: H = np.full((size, size), np.nan); H[yy, xx] = ht; X = np.full((size, size, 3), np.nan); X[yy, xx] = q[:, :3]; d = lambda Z, ax: (np.roll(Z, -1, ax)-np.roll(Z, 1, ax))/2; hu, hv = d(H, 1)[yy, xx], -d(H, 0)[yy, xx]; lu, lv = np.linalg.norm(d(X, 1), axis=-1)[yy, xx], np.linalg.norm(d(X, 0), axis=-1)[yy, xx]; su, sv = np.nan_to_num(hu/np.maximum(lu, 2e-4)), np.nan_to_num(hv/np.maximum(lv, 2e-4)); no = norm(no-t*np.clip(su, -1.5, 1.5)[:, None]-b*np.clip(sv, -1.5, 1.5)[:, None])
        C[yy, xx] = c; M[yy, xx] = m; R_[yy, xx] = rg; S_[yy, xx] = sk; z = np.maximum((no*n).sum(1), .2); e = np.stack([(no*t).sum(1), (no*b).sum(1), z], 1); e = norm(e); NX[yy, xx] = e[:, :2]*.5+.5; cover |= on; p['out'] = (p['weld'][vm], ix_, uv)
    i = distance_transform_edt(~cover, return_distances=False, return_indices=True); g = lambda x: x[i[0], i[1]]; print('   page filled', cover.mean().round(2), 'charts', A.chart_count); return page(np.dstack([g(C), np.ones((size, size))]), np.dstack([g(NX), np.ones((size, size))]), g(R_), g(S_), g(M))
class Out:
    def __init__(s): s.v, s.n, s.uv, s.w, s.f, s.parts, s.o, s.nf = [], [], [], [], [], [], 0, 0
    def add(s, v, n, uv, w, f, kind, page, tint, alpha=False, imp=1.):   # uv: v down; tint: one id a vertex or for all
        f = f[np.sort(np.unique(np.sort(f, 1), axis=0, return_index=True)[1])]; f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
        s.v.append(v); s.n.append(norm(n)); s.uv.append(np.stack([np.clip(uv[:, 0], .0005, .9995)+np.broadcast_to(tint, len(v))+8*page, uv[:, 1]], 1)); s.w.append(w); s.f.append(f+s.o); s.parts.append(dict(f0=s.nf, nf=len(f), alpha=alpha, tint=int(np.min(tint)), imp=imp, kind=kind)); s.o += len(v); s.nf += len(f)
def split(a, sel):   # one vertex per position, uv and normal
    c = a['c'][sel].ravel(); k = np.concatenate([c[:, None], np.round(a['uv'][sel].reshape(-1, 2), 5), np.round(a['n'][sel].reshape(-1, 3), 2)], 1); _, i, inv = np.unique(k, axis=0, return_index=True, return_inverse=True); return c[i], a['uv'][sel].reshape(-1, 2)[i], a['n'][sel].reshape(-1, 3)[i], inv.reshape(-1, 3)
def page(c, n, rough, skin, m=None):
    """Colour with the dye mask in alpha (1 = keep, .6 = dye) and normal with roughness and skin."""
    g = lambda a: np.dstack([np.asarray(Image.fromarray(a[..., k].astype(np.float32)).resize((PG, PG), Image.LANCZOS)) for k in range(a.shape[2])]); a = c[..., 3] if m is None else 1-.4*np.clip(m, 0, 1); return np.clip(g(np.dstack([srgb(c[..., :3]), a])), 0, 1), np.clip(g(np.dstack([n[..., :2], rough, .5+.5*skin])), 0, 1)
def person(name, body, head=None, tone=None, eyes=(58, 34, 20), hair=None, dye=(), tan=1., grey=0., extra=None, mous=0., bindi=None, bump=1., drape=None, weft='silk', keep_body='skin', feet=None, fscale=1., gold=None, lids=.0008, hairline=None, plain=None, cap=None, bib=0, comb=None, tail=9., bare=False, wear=None, light=None, crop=None, brim=None):
    import hair as H
    if os.environ.get('DUMPHEAD') and not wear: return
    if os.environ.get('HEADONLY'): drape = feet = gold = None   # a quick look at the head alone
    b = load(body); h = b if head is None else load(head); o = Out(); pages = []; h['v'][:, 1] -= lids*h['lid']
    # ---- the head first: it says what the skin is
    T_ = tga(h, 'head', 'color'); col = lin(T_[..., :3].astype(float)); nr = tga(h, 'head', 'normal'); TS = col.shape[0]; kb = [m.endswith('body') for m in h['mats']].index(True); kh = [m.endswith('head') for m in h['mats']].index(True); hs = h['mat'] == kh; vi, uv, nn, f = split(h, hs); f = f if crop is None else (lambda q_, e_: f[(q_[..., 2].max(1) > e_[2]-crop) & ~((q_[..., 1].mean(1) < e_[1]-.055) & (q_[..., 2].mean(1) < e_[2]-.162))])(h['v'][vi][f], h['face']['LEye']); P = h['v'][vi]; ey = h['eye'][vi] > .5
    F_ = h['face']; eyl = F_['LEye']; at = raster(uv, np.hstack([P, nn, ey[:, None]]), f, TS, TS); Q, N, E = at[..., :3], at[..., 3:6], at[..., 6] > .5; on_ = (np.abs(N).sum(-1) > .1).astype(float); from scipy.ndimage import distance_transform_edt; ino = distance_transform_edt(on_ < .5, return_distances=False, return_indices=True); col = col[ino[0], ino[1]]; lip = (F_['MUpperLip']+F_['MBottomLip'])/2; ck = (N[..., 2] > .55) & (np.abs(Q[..., 0]) < .055) & (Q[..., 1] < eyl[1]-.018) & (Q[..., 1] > lip[1]+.012) & ~E; lk = col[ck]@lw; ref = np.median(col[ck][lk > .45*np.percentile(lk, 92)], 0); same = np.maximum(gaussian_filter(likeness(col, ref), 2), gaussian_filter(likeness(col, ref, 2.2)*sm(col@lw, .45*(ref@lw), .75*(ref@lw)), 2)*np.maximum(1-sm(Q[..., 1], F_['MMiddleEyebrow'][1]+.012, F_['MMiddleEyebrow'][1]+.024), 0)*sm(Q[..., 2], eyl[2]-.075, eyl[2]-.055)*sm(np.ptp(col, axis=-1)/np.maximum(col.max(-1), 1e-3), .10, .25))*~E; browy = F_['MMiddleEyebrow'][1]
    lum0 = (col@lw)/(ref@lw); nb_ = lambda a, s_: gaussian_filter(a*on_, s_)/np.maximum(gaussian_filter(on_, s_), 1e-3)
    if tone is not None: col = recolour(col, tone, ref, same); lum = col@lw; gl = lin(np.array(tone)/255.)@lw; dark = (1-same)*~E*sm(lum, gl*.9, gl*.35)*(Q[..., 1] > lip[1]-.09); col = col*(1-.55*dark)[..., None]
    elif tan != 1: col = col*(1-same[..., None]*(1-np.array([tan**.8, tan, tan**1.15])))
    if hairline: st_ = noise(Q*[1, .16, .16], 620, 3)*.6+noise(Q*[1, .2, .2], 260, 4)*.5; d_ = Q[..., 1]-(browy+hairline-7.5*Q[..., 0]**2); top_ = sm(d_+.007*st_, -.009, .009); side_ = sm(eyl[2]-.060-Q[..., 2]+.006*st_, -.006, .010)*(Q[..., 1] > lip[1]+.022)*(1-sm(np.abs(Q[..., 0]), .064, .068)*(Q[..., 1] < eyl[1]+.022)); same = same*(1-np.maximum(top_, side_))
    same = same*(1-sm(eyl[2]-Q[..., 2], tail-.01, tail+.01))   # what hangs that far behind is hair, however fair
    if hair is not None:   # any hair of theirs, on the head and brows
        hm = np.clip((1-same)*1.3, 0, 1)*~E*np.maximum(sm(Q[..., 1], eyl[1]-.03, eyl[1]+.006), (Q[..., 2] < eyl[2]-.115)*((np.ptp(col, axis=-1) < .2) | (Q[..., 2] < eyl[2]-tail))); hc = lin(np.array(hair)/255.); l = col@lw; hm = hm*(sm(l/(lin(np.array(tone)/255.)@lw if tone else ref@lw), .80, .50) if sum(hair) > 250 else 1)*1.; hm = np.maximum(hm*np.maximum(sm(np.abs(Q[..., 1]-browy), .010, .006)*.6, np.maximum(sm(Q[..., 1], browy+.030, browy+.045), sm(eyl[2]-Q[..., 2], .026, .040))), np.clip((1-same)*1.3, 0, 1)*~E*sm(Q[..., 1], browy+.045, browy+.065)) if sum(hair) > 250 else hm; hm = hm*(1-sm(Q[..., 1], browy+brim-.004, browy+brim+.004)) if brim else hm; med = np.median(l[hm > .6]) if (hm > .6).any() else .05; col = col*(1-hm[..., None])+hc*np.clip(l/med, .25, 2.4)[..., None]*hm[..., None]
    if light: hm = np.maximum(top_, side_*(1-sm(np.abs(Q[..., 0]), .064, .068)*(Q[..., 1] < eyl[1]+.022)*(Q[..., 2] > eyl[2]-.125)))*~E*(Q[..., 1] > lip[1]-.005)
    oil = np.zeros((TS, TS))
    if hair is not None: oil = hm*~E*np.maximum(sm(Q[..., 1], browy+.018, browy+.026), sm(eyl[2]-Q[..., 2], .050, .062))
    if comb is not None:
        ph = np.arctan2(Q[..., 0], Q[..., 1]-(eyl[1]+.005)); cy = np.stack([np.cos(ph)*.09, np.sin(ph)*.09, Q[..., 2]*.05], -1); st_ = noise(cy, 700, 11)*.55+noise(cy, 1500, 12)*.35+noise(cy, 230, 13)*.4; st_ = (st_-st_[hm > .5].mean())/max(st_[hm > .5].std(), 1e-3)
        ph2 = np.clip(hm+.28*st_*sm(hm, .02, .3)*(1-sm(hm, .75, .98)), 0, 1); col = col*(1+.42*np.clip(st_, -1.6, 2.2)*(oil > .3)*hm)[..., None]
        top_ = sm(Q[..., 1], browy+.040, browy+.055)*sm(N[..., 1], .05, .3)*sm(Q[..., 2], eyl[2]-.115, eyl[2]-.095); wob = .0009*np.sin(Q[..., 2]*260); pt = (1-sm(np.abs(Q[..., 0]-wob), .0009, .0024))*top_; col = col*(1-.35*(1-sm(np.abs(Q[..., 0]-wob), .002, .007))*top_)[..., None]; sc_ = lin(np.array(tone)/255.)*.62; col = col*(1-.85*pt[..., None])+sc_*.85*pt[..., None]
        if sum(comb): sd = pt*sm(Q[..., 2], eyl[2]-.050, eyl[2]-.035); sd = np.maximum(sd, (1-sm(np.abs(Q[..., 0]-wob), .0016, .0034))*top_*sm(Q[..., 2], eyl[2]-.050, eyl[2]-.035)*.9); col = col*(1-sd[..., None])+lin(np.array(comb)/255.)*sd[..., None]
        H_ = gaussian_filter(st_*(oil > .3), .7)*.35; nr = nr.copy(); nr[..., 0] = np.clip(nr[..., 0]+(np.roll(H_, 1, 1)-np.roll(H_, -1, 1))*.22, 0, 1); nr[..., 1] = np.clip(nr[..., 1]+(np.roll(H_, 1, 0)-np.roll(H_, -1, 0))*.22, 0, 1)
    if wear:   # what the texture had for hair becomes bare scalp in the hair's shade, thinning into skin at its edge; the hair itself is grown on it below
        oil = oil*(sm(nb_(lum0, 3), .72, .42) if sum(hair) < 250 and light is None else 1); from scipy.ndimage import label; lb_, nl_ = label(nb_(oil, 4) > .4); big_ = np.bincount(lb_.ravel(), minlength=nl_+1); big_[0] = 0; oil = oil*gaussian_filter(np.isin(lb_, np.flatnonzero(big_ > max(1500, .02*big_.max()))).astype(float), 3); k_ = (same > .7) & ~E & (col@lw > .35*(lin(np.array(tone)/255.)@lw)) & (Q[..., 1] > lip[1]); fill = np.zeros_like(col); wt = np.zeros((TS, TS)); 
        for s_ in (6, 18, 54, 140): w_ = gaussian_filter(k_.astype(float), s_)+1e-7; fill = np.where(wt[..., None] > .02, fill, np.dstack([gaussian_filter(col[..., k]*k_, s_) for k in range(3)])/w_[..., None]); wt = np.maximum(wt, w_)
        from scipy.ndimage import grey_closing; dark_ = (col.max(-1) < .048)*((Q[..., 2] < eyl[2]-.035) | (np.abs(Q[..., 0]) > .062))*~E*on_; ear_ = (np.abs(Q[..., 0]) > .066) & (Q[..., 1] > eyl[1]-.062) & (Q[..., 1] < eyl[1]+.012) & (np.abs(Q[..., 2]-eyl[2]+.088) < .036); dark_ = dark_ if sum(hair) < 250 else (np.ptp(col, axis=-1) < .20*col.max(-1))*(col.max(-1) > .10)*((Q[..., 2] < eyl[2]-.040) | (np.abs(Q[..., 0]) > .062))*(Q[..., 1] > eyl[1]-.10)*~E*on_; dark_ = gaussian_filter((gaussian_filter(dark_.astype(float), 5) > .55).astype(float), 2.); oil = np.maximum(oil, dark_)*on_; q_ = sm(grey_closing(oil[ino[0], ino[1]][::2, ::2], 29), .35, .75); oil = np.maximum(oil, np.kron(q_, np.ones((2, 2)))[:TS, :TS]*~E*(Q[..., 1] > browy+.012 if name[0] != 'x' else 1)*on_) if False else np.maximum(oil, np.kron(q_, np.ones((2, 2)))[:TS, :TS]*~E*on_*((Q[..., 2] < eyl[2]-.050) | (Q[..., 1] > browy+.030)))
        if name in ('w_kameez', 'w_jeans'): oil = oil*sm(Q[..., 1], eyl[1]-.045, eyl[1]-.020)   # under loose hair there is a neck
        st_ = noise(Q*[1, .35, .35], 900, 5)*.6+noise(Q, 420, 6)*.5; ed_ = nb_(oil, 7); cov = np.maximum(sm(ed_+.08*st_, .30, .72), sm(nb_(oil, 2), .46, .60)); lobe = gaussian_filter(((np.abs(Q[..., 0]) > .045) & (Q[..., 1] < eyl[1]+.004) & (Q[..., 1] > eyl[1]-.085) & (Q[..., 2] > eyl[2]-.104)).astype(float), 3.)*(name == 'g_tee')*~E*on_; oil = np.maximum(oil, lobe*sm(.10-col.max(-1), 0, .05)); cov = cov*(1-lobe); arc_ = 1. if name != 'w_jeans' else np.maximum(sm(Q[..., 1]-(browy+.050-6.*Q[..., 0]**2)+.002*st_, -.005, .005), sm(eyl[2]-Q[..., 2], .030, .042)); cov = cov*arc_; shade_ = lin(np.array(hair)/255.)*(.15 if sum(hair) < 250 else .30); shade_ = shade_ if sum(hair) < 250 else shade_*1.15+lin(np.array(tone)/255.)*.22; col = np.where((oil > .02)[..., None], col*(1-np.clip(oil*1.6, 0, 1)[..., None])+(fill*(1-cov[..., None])+shade_*(1+.35*st_[..., None])*cov[..., None])*np.clip(oil*1.6, 0, 1)[..., None], col); scalp = nb_(oil*arc_, 2); oil = oil*cov
        # where the hair begins it does not begin at a line: skin of the same tone right up to it, and fine short hairs that thin out over a finger's breadth
        px_ = np.median(np.linalg.norm(Q[:, 1:]-Q[:, :-1], axis=-1)[(on_[:, 1:] > .5) & (on_[:, :-1] > .5)]); in_ = scalp > .5; dist_, near_ = distance_transform_edt(~in_, return_indices=True); d3_ = np.linalg.norm(Q-Q[near_[0], near_[1]], axis=-1)*on_; d3_ = np.where(on_ > .5, np.maximum(d3_, dist_*px_*.6), 9.); d3_ = np.where(in_, 0., d3_)
        sk1, sk2 = (d3_ > .016) & (d3_ < .040) & (same > .5) & ~E & (on_ > .5), (d3_ > 0) & (d3_ < .014) & (on_ > .5) & ~E; g1, g2 = gaussian_filter((sk1*(col@lw)).astype(float), 24), gaussian_filter(sk1.astype(float), 24); g3, g4 = gaussian_filter((sk2*(col@lw)).astype(float), 24), gaussian_filter(sk2.astype(float), 24); ratio = np.clip(np.where((g2 > .02) & (g4 > .02), (g1/np.maximum(g2, 1e-4))/np.maximum(g3/np.maximum(g4, 1e-4), 1e-4), 1.), .6, 1.15); w_ = (1-sm(d3_, .010, .018))*(~in_)*on_*~E; col = col*(1+(ratio-1)*w_)[..., None]
        fl_ = np.stack([gaussian_filter(np.where(on_ > .5, Q[near_[0], near_[1]][..., k]-Q[..., k], 0.), 5) for k in range(3)], -1); fl_ = norm(fl_+1e-7); Qp = Q-fl_*(Q*fl_).sum(-1, keepdims=True)*.88; s_ = noise(Qp, 1050, 31)*.6+noise(Qp, 2100, 32)*.55; dn_ = 1-sm(d3_+.0032*noise(Q, 260, 33), .0004, .0150); s_ = (s_-s_[on_ > .5].mean())/max(s_[on_ > .5].std(), 1e-4); fine_ = sm(s_-(2.1-3.3*dn_), 0, .8)*(~in_)*on_*~E*(Q[..., 1] > lip[1]-.02)*(1-lobe)*(np.abs(Q[..., 0]) < .069); hc_ = lin(np.array(hair)/255.)*(.55 if sum(hair) < 250 else .62); col = col*(1-.95*fine_[..., None])+hc_*.95*fine_[..., None]; col = col*(1-.30*dn_*(~in_)*(sum(hair) < 250)*on_*~E*(Q[..., 1] > lip[1]-.02))[..., None]
        col = col[ino[0], ino[1]]   # colour runs on past the seams
    if cap: m = gaussian_filter(((col[..., 2] > col[..., 0]*1.15) & (Q[..., 1] > browy-.012) & ~E).astype(float), 2); m = np.clip(m*1.6-.3, 0, 1)[..., None]; col = col*(1-m)+(col@lw)[..., None]*np.array(cap)*m
    for sg, k in ((1, 'LEye'), (-1, 'REye')):   # irises are brown here
        c0 = F_[k]; m = E & (Q[..., 0]*sg > 0); r = np.hypot(Q[..., 0]-c0[0], Q[..., 1]-c0[1]); z = Q[..., 2]-c0[2]; ir = m*(1-sm(r, .0056, .0064))*(z > 0); l = col@lw; col = col*(1-ir[..., None])+(lin(np.array(eyes)/255.)*np.clip(l/max(np.median(l[ir > .5]), 1e-3), .12, 3.2)[..., None])*ir[..., None] if (ir > .5).any() else col
    for sg, k in ((1, 'LEye'), (-1, 'REye')):   # the white of an eye is no paper: it is wet, a little yellow, and lies in the shade of its lid
        c0 = F_[k]; m = E & (Q[..., 0]*sg > 0) & (np.hypot(Q[..., 0]-c0[0], Q[..., 1]-c0[1]) < .02); r = np.hypot(Q[..., 0]-c0[0], Q[..., 1]-c0[1]); wh = m*sm(r, .0052, .0066); lid = .42+.58*sm(c0[1]-Q[..., 1], -.0062, .0015); cor = 1-.38*sm(np.abs(Q[..., 0]-c0[0]), .007, .0135); col = np.where(m[..., None], col*((1-wh*.40)*lid*cor)[..., None]*(1-wh[..., None]*np.array([0, .05, .13])), col)
    rg = np.random.default_rng(abs(hash(name)) % 9999 if False else sum(map(ord, name))); nz = lambda s_: (lambda z: z/z.std())(gaussian_filter(rg.normal(size=(TS, TS)).astype(np.float32), s_, mode='wrap'))
    if mous:   # a moustache where there was none: hairs, not paint
        ax = np.abs(Q[..., 0]); up = F_['MUpperLip'][1]; mc = up+.0085-.10*ax-6*ax*ax; m = sm(1-np.abs(Q[..., 1]-mc)/.0062, 0, .5)*(1-sm(ax, .024, .031))*sm(N[..., 2], .0, .25)*~E; m = np.clip(m*(.80+.30*nz(1.2)), 0, 1)*mous; col = col*(1-m[..., None])+(lin(np.array(hair)/255.)*.55 if hair and sum(hair) > 250 else np.array([.010, .008, .007]))*(1+.4*np.clip(nz(.8), -1.5, 2))[..., None]*m[..., None]
    if bindi: d_ = np.hypot(Q[..., 0], Q[..., 1]-browy-.012)+9*(N[..., 2] < .3); k_ = 1-sm(d_, .0040, .0047); col = col*(1-k_[..., None])+lin(np.array(bindi)/255.)*k_[..., None]
    col = col*np.where(E & (np.ptp(col, axis=-1) < .25), .80, 1.)[..., None]
    skin = np.clip(gaussian_filter(likeness(col, np.median(col[ck], 0), 1.1), 1.5), 0, 1)*~E; skin = skin if cap else np.maximum(skin, .85*(1-np.clip(oil, 0, 1))*on_*~E); rough = np.where(E, .12, .78-.26*skin); rough = rough*(1-oil)+.58*oil; cn = lambda n_, k: np.clip((n_[..., :3]*2-1)*[k, k, 1]*.5+.5, 0, 1)
    op = [i for i, m in enumerate(h['mats']) if m.endswith('opacity')]; pc, pn = page(np.dstack([col, np.ones((TS, TS))]), cn(nr, bump), rough, skin, np.zeros((TS, TS))); keep = 1.
    gear = [i for i, m in enumerate(h['mats']) if m.endswith(('helmet', 'equipment'))] if not (op or wear) else []
    if gear:   # a helmet, or what hangs on the belt, has the foot of the page
        hh = 192; keep = 1-hh/PG; what = h['mats'][gear[0]].split('_')[-1]; big = lambda a, hgt: np.dstack([np.asarray(Image.fromarray(a[..., k].astype(np.float32)).resize((PG, hgt), Image.LANCZOS)) for k in range(a.shape[2])]); gc, gn = tga(h, what, 'color'), tga(h, what, 'normal'); g3 = np.ones(gc.shape[:2]+(1,), np.float32)
        pc = np.concatenate([big(pc, PG-hh), np.clip(big(np.dstack([gc[..., :3], g3]), hh), 0, 1)]); pn = np.concatenate([big(pn, PG-hh), big(np.dstack([gn[..., :2], g3*(.34 if what == 'helmet' else .55), g3*.5]), hh)])
    if op or wear:   # hair and fringes share the foot of the page
        oc = tga(h, 'opacity', 'color') if op else np.zeros((64, 64, 4), np.float32); hh = 192; lash = H.LASH if wear else hh; keep = 1-hh/PG; big = lambda a, hgt: np.dstack([np.asarray(Image.fromarray(a[..., k].astype(np.float32)).resize((PG, hgt), Image.LANCZOS)) for k in range(a.shape[2])]); q = lin(oc[..., :3].astype(float)); al = oc[..., 3]
        if hair is not None and (hair[0]+hair[1]+hair[2])/3 < 60 or (tone is not None and hair is None): l = q@lw; med = max(np.median(l[al > .5]) if (al > .5).any() else .01, 1e-3); q = lin(np.array(hair or (22, 17, 15))/255.)*np.clip(l/med, .2, 2.6)[..., None]
        elif hair is not None: l = q@lw; med = max(np.median(l[al > .5]) if (al > .5).any() else .01, 1e-3); q = lin(np.array(hair)/255.)*np.clip((l/med)**.5, .55, 1.3)[..., None]*.72
        if wear: q = np.broadcast_to(lin(np.array([26, 20, 18])/255.), q.shape)   # lashes are dark whatever the hair
        i_ = distance_transform_edt(al < .5 if (al >= .5).any() else al < 0, return_distances=False, return_indices=True); q = q[i_[0], i_[1]]; pc = np.concatenate([big(pc, PG-hh), np.clip(big(np.dstack([srgb(q), al]), lash), 0, 1)]); pn = np.concatenate([big(pn, PG-hh), np.broadcast_to(np.array([.5, .5, .6, .5]), (lash, PG, 4))])
        if wear: hc_, ha_ = H.strip(lin(np.array(hair)/255.)*(1.5 if sum(hair) < 250 else .9), hh, PG, sum(hair) > 250); pc = np.concatenate([pc, np.dstack([srgb(hc_), ha_])]); pn = np.concatenate([pn, np.broadcast_to(np.array([.5, .5, .42, .5]), (hh-lash, PG, 4))])
    hpage = (pc, pn)
    # ---- what they wear
    kb = [m.endswith('body') for m in b['mats']].index(True); cb = lin(tga(b, 'body', 'color')[..., :3].astype(float)); nb = tga(b, 'body', 'normal'); bs = b['mat'] == kb; vb, ub, bn, fb = split(b, bs); Pb = b['v'][vb]; wb = b['w'][vb]; part = lambda *p: wb[:, [i for i, n in enumerate(BONES) if n.startswith(p)]].sum(1); ar = raster(ub, np.hstack([Pb, part('hand', 'thumb', 'index', 'middle', 'ring', 'pinky')[:, None], part('foot', 'ball')[:, None], part('lowerarm', 'upperarm')[:, None], part('neck', 'head')[:, None]]), fb, TS, TS); y = ar[..., 1]; hand, foot, arm, neck = (ar[..., k] for k in (3, 4, 5, 6))
    if plain:   # no badges
        zz = plain(ar[..., :3], ar); r_ = np.median(cb[zz], 0); hue = np.linalg.norm(np.log(np.maximum(cb, 2e-3))-np.log(np.maximum(cb@lw, 2e-3))[..., None]-(np.log(r_)-math.log(r_@lw)), axis=-1); dk = gaussian_filter(cb@lw, 4) < .42*(r_@lw); bad = np.clip(gaussian_filter((((hue > .30) | dk) & zz).astype(float), 5)*4, 0, 1)[..., None]; cb = cb*(1-bad)+r_*bad; nb[..., :2] = nb[..., :2]*(1-bad)+.5*bad
    href = np.median(cb[(hand > .9)], 0); sk = gaussian_filter(likeness(cb, href, 1.15), 1.5)*np.clip(sm(hand, .2, .6)+sm(arm, .5, .9)+sm(foot, .5, .9)*(y < .14)+sm(neck, .3, .7)+sm(y, 1.30*b['J'][ix['head']][1]/1.587, 1.36*b['J'][ix['head']][1]/1.587), 0, 1); sk = np.maximum(sk, sm(hand, .85, .97))
    if tone is not None: cb = recolour(cb, tone, href, sk, gamma=.85)
    elif tan != 1: cb = cb*(1-sk[..., None]*(1-np.array([tan**.8, tan, tan**1.15])))
    if bare:   # no ink on the arms
        ma = (sk > .5)*sm(arm, .5, .9)*(hand < .5); l = cb@lw; md = np.median(l[ma > .5]); wt = ma*(l > .82*md)+1e-6; bs_ = np.dstack([gaussian_filter(cb[..., k]*wt, 26) for k in range(3)])/gaussian_filter(wt, 26)[..., None]; bad = np.clip(gaussian_filter(((l < .86*(bs_@lw)) & (ma > .5)).astype(float), 5)*4, 0, 1)[..., None]; cb = cb*(1-bad)+bs_*(1+.05*nz(1.)[..., None])*bad; nb = nb.copy(); nb[..., :2] = nb[..., :2]*(1-bad*.7)+.5*bad*.7
    M_ = np.zeros((TS, TS)); tid = np.ones(len(ub), int)
    for t, (sel, pos, wide, gain) in enumerate(dye, 1):   # (where to look, where it may lie, tolerance, how light it is left)
        z = sel(ar[..., :3], ar) & (sk < .3); r_ = np.median(cb[z], 0); a_ = gaussian_filter((wide(cb) if callable(wide) else np.linalg.norm(np.log(np.maximum(cb, 2e-3))-np.log(np.maximum(cb@lw, 2e-3))[..., None]-(np.log(r_)-math.log(r_@lw)), axis=-1) < wide).astype(float), 2.5)*(1-sk)*pos(ar[..., :3], ar); a_ = np.clip(a_*1.5-.25, 0, 1)*sm(gaussian_filter(cb@lw, 6)/(r_@lw), .16, .30); l = cb@lw; g = np.clip(l/np.median(l[a_ > .6]), .12, 2.0)*gain; cb = cb*(1-a_[..., None])+g[..., None]*a_[..., None]; M_ = np.maximum(M_, a_)
        px = lambda q: a_[np.clip(((1-q[:, 1])*TS).astype(int), 0, TS-1), np.clip((q[:, 0]*TS).astype(int), 0, TS-1)]; on = px(ub[fb].mean(1)) > .5; tid[np.unique(fb[on])] = t
    pages = [page(np.dstack([cb, np.ones((TS, TS))]), cn(nb, bump), .88-.34*sk, sk, M_), hpage]
    # ---- stand them our way
    A, O = rest(b); v_, n_ = stand(b, Pb, bn, wb); lift = v_[:, 1].min(); own = {}; extra_ = {}
    if drape is None: o.add(v_, n_, np.stack([ub[:, 0], 1-ub[:, 1]], 1), wb, fb, 'cloth', 0, tid, imp=1.)
    else:
        g = np.load(f'{drapes}/{drape}.npz'); D = __import__('drapes'); D_ = D.SHAPES[drape]; pic = D.read_glb(f"{glbs}/{D_['glb']}.glb"); src = lin(pic['c'].astype(float)); raw_ = pic['c'].astype(float); ln = smooth_n(g['stand'], g['f']); ao = shade(g['stand'], g['f'], ln); gu = np.stack([g['uv'][:, 0], 1-g['uv'][:, 1]], 1); pieces = []
        def cloth(q, u, n, more):
            c_ = tex(raw_, u); st = more[:, :3]; v0 = c_.max(1); s0 = (v0-c_.min(1))/np.maximum(v0, 1e-3); bd = more[:, 4] > (.5 if weft in ('silk', 'cotton', 'kurti') else .37); e = np.zeros(len(q)); al = np.zeros(len(q)); from scipy.spatial import cKDTree
            if bd.any() and (~bd).any(): sub = np.nonzero(~bd)[0][::5]; dd, kk = cKDTree(st[sub]).query(st[bd], 6); e[bd] = dd.mean(1); ac = norm((st[bd][:, None]-st[sub][kk]).mean(1)); al[bd] = (st[bd]*norm(np.cross(n[bd], ac))).sum(1)
            col_, m_, r_, h_, k_ = weave(weft, st, n, c_, more[:, 4], e, al); col_ = col_*(.42+.58*np.clip(more[:, 3]*1.15, 0, 1))[:, None]
            if k_ is not None: col_ = col_*(1-.72*k_)[:, None]
            return col_, m_, r_, np.zeros(len(q)), norm((tex(pic['nm'].astype(float), u)*2-1)*np.stack([.8*(more[:, 5] < .01)]*2+[np.ones(len(q))], 1)), h_
        fine = dict(v=g['v'], n=smooth_n(g['v'], g['f']), f=g['f'], uv=gu, more=np.hstack([g['stand'], ao[:, None], g['bd'][:, None], g['made'][:, None]])); at, ft = thin(g['v'], fine['n'], g['f'], np.stack([g['bd'], g['w0'] > 1.5], 1), D_.get('tris', 9000))
        vt = unfold(g['v'][at], ft, D.smoother(ft, len(at))(fine['n'][at], 3)); pieces.append(dict(v=vt, n=smooth_n(vt, ft), f=ft, uv=gu[at], fine=fine, paint=cloth, own=(g['id'][at], g['w0'][at], g['w1'][at]), kind='cloth', tint=2 if drape in ('lungi', 'dhoti') else 1, imp=1.5))
        def photo(im, nm, sk_, r_, m_): return lambda q, u, n, more: (tex(im, u), tex(m_[..., None], u)[:, 0], tex(r_[..., None], u)[:, 0], tex(sk_[..., None], u)[:, 0], norm(tex(nm[..., :3], u)*2-1), None)
        cu_ = ub[fb].mean(1); at_ = lambda im: im[np.clip(((1-cu_[:, 1])*TS).astype(int), 0, TS-1), np.clip((cu_[:, 0]*TS).astype(int), 0, TS-1)]; leg = part('thigh', 'calf', 'foot', 'ball', 'pelvis')[fb].mean(1); yy_ = Pb[fb][:, :, 1].mean(1)
        if keep_body == 'skin': sk = sm(sk, .35, .60); cb = cb*sk[..., None]+(1-sk[..., None])*.50; M_ = np.maximum(M_, 1-sk); z = (at_(sk) > .3) & (part('upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky', 'neck', 'head', 'clavicle')[fb].max(1) > .3) | (part('upperarm', 'lowerarm', 'clavicle', 'neck', 'hand')[fb].max(1) > .35); ar_ = b['J'][ix['upperarm_l']]; flank = (np.abs(Pb[fb][:, :, 0]).mean(1) > .075) & (yy_ > ar_[1]-.30) & (yy_ < ar_[1]+.02); z = (z | (yy_ > 1.18) | flank) & (leg < .5) & ~(beneath(v_, fb, g['v'], g['f']) & ~flank & (at_(sk) < .3) & (yy_ < b['J'][ix['neck_01']][1]-.075)); bare_ = sm(tex(sk[..., None], ub)[:, 0], .3, .6)
        else: z = (yy_ > 1.02) | (yy_ > .80) & (at_(M_) > .4) | (at_(sk) > .4)
        vk, nk, uk, wk, fk = v_ if keep_body != 'skin' else under(v_, n_, fb, g['v'], g['f'], bare_), n_, ub, wb, fb[z]
        if keep_body != 'skin':
            Ms = gaussian_filter(M_, 2); at2, f2 = np.hstack([v_, n_, ub, wb, Pb[:, 1:2]]), fb
            def field(a_, f_): c_ = np.zeros((len(a_), 2)); n__ = np.zeros(len(a_)); [(np.add.at(c_, f_[:, k], a_[f_][:, :, 6:8].mean(1)), np.add.at(n__, f_[:, k], 1)) for k in range(3)]; q = a_[:, 6:8]*.88+.12*c_/np.maximum(n__, 1)[:, None]; g_ = lambda im: im[np.clip(((1-q[:, 1])*TS).astype(int), 0, TS-1), np.clip((q[:, 0]*TS).astype(int), 0, TS-1)]; y_ = a_[:, -1]; arm_ = a_[:, 8:-1][:, [i for i, x in enumerate(BONES) if x.startswith(('lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1) > .5; return np.maximum(np.maximum(np.where(y_ > .78, g_(Ms)-.45, -1), np.where(arm_, g_(sk)-.4, -1)), (y_-.90)*8)
            for _ in range(3): s_ = field(at2, f2); in_ = s_[f2] > 0; at2, f2 = D.refine(at2, f2, in_.any(1) & ~in_.all(1), D.weld(at2[:, :3])[1])
            at2, fk = D.clip(at2, f2, field(at2, f2)); vk, nk, uk, wk = at2[:, :3], at2[:, 3:6], at2[:, 6:8], at2[:, 8:-1]
            # and the wrap is tucked in under it
            from scipy.spatial import cKDTree; tr = vk[fk][vk[fk][:, :, 1].min(1) < 1.05]; tn = norm(np.cross(tr[:, 1]-tr[:, 0], tr[:, 2]-tr[:, 0])); bw = np.random.default_rng(1).dirichlet((1, 1, 1), 40); pt_ = np.einsum('kj,ijc->ikc', bw, tr).reshape(-1, 3); pn_ = np.repeat(tn, 40, 0); ok = np.abs(pt_[:, 0]) < .23; pt_, pn_ = pt_[ok], pn_[ok]; KT = cKDTree(pt_); hem = np.percentile(pt_[:, 1], .5)
            def tuck(v): d_, k = KT.query(v, 6); sd_ = ((v[:, None]-pt_[k])*pn_[k]).sum(-1).max(1); return v-norm(pn_[k].mean(1)*[1, 0, 1])*(np.clip(sd_+.018, 0, .06)*sm(v[:, 1], hem-.05, hem-.005)*(d_[:, 0] < .06))[:, None]
            for p_ in (pieces[0], fine): p_['v'] = tuck(tuck(p_['v'])); p_['n'] = smooth_n(p_['v'], p_['f'])
            c0 = pieces[0]; c0['f'] = c0['f'][c0['v'][c0['f']][:, :, 1].min(1) < hem+.055]
        u_, i_ = np.unique(fk, return_inverse=True); pieces.append(dict(v=vk[u_], n=norm(nk[u_]), f=i_.reshape(-1, 3), uv=uk[u_], w=wk[u_], paint=photo(cb, nb, sk, .88-.34*sk, M_), kind='skin', tint=1, dens=1.12, imp=1.1))
        if feet:   # someone else's sandals, on these feet
            m = load(feet); mk = [x.endswith('body') for x in m['mats']].index(True); vf, uf, nf_, ff = split(m, m['mat'] == mk); Vf = m['v'][vf]; wf = m['w'][vf]; fw = wf[:, [i for i, x in enumerate(BONES) if x.startswith(('foot', 'ball'))]].sum(1); z = (fw[ff].min(1) > .35) & (Vf[ff][:, :, 1].max(1) < .135); cm = lin(tga(m, 'body', 'color')[..., :3].astype(float)); nm_ = tga(m, 'body', 'normal'); y0 = raster(uf, np.hstack([Vf, fw[:, None]]), ff, TS, TS); hr = np.median(cm[raster(uf, wf[:, [i for i, x in enumerate(BONES) if x.startswith('hand')]].sum(1)[:, None], ff, TS, TS)[..., 0] > .9], 0); s2 = gaussian_filter(likeness(cm, hr, .8), 1.5)*(y0[..., 3] > .3); cm = recolour(cm, tone or tuple(srgb(ref)*255), hr, s2, gamma=.85); k = b['J'][ix['foot_l']][1]/m['J'][ix['foot_l']][1]*fscale; Vn = Vf.copy()
            for sd in 'lr': q = (Vf[:, 0] > 0) == (sd == 'l'); Vn[q] = (Vf[q]-m['J'][ix['foot_'+sd]])*k+b['J'][ix['foot_'+sd]]
            ff = ff[z]; u_, i_ = np.unique(ff, return_inverse=True); keepw = np.zeros_like(wf); keepw[:, [i for i, x in enumerate(BONES) if x.startswith(('calf', 'foot', 'ball'))]] = 1; wf = wf*keepw; wf /= np.maximum(wf.sum(1, keepdims=True), 1e-6); a_, c_ = stand(b, Vn, nf_, wf); lift = a_[u_][:, 1].min(); pieces.append(dict(v=a_[u_], n=norm(c_[u_]), f=i_.reshape(-1, 3), uv=uf[u_], w=wf[u_], paint=photo(cm, nm_, s2, .85-.3*s2, np.zeros((TS, TS))), kind='shoe', tint=4, dens=1., imp=.8))
        if gold:   # glass bangles between gold ones, and small drops at the ears
            r12 = np.linspace(0, 2*math.pi, 15); prof = [0, 1]
            for sd in 'lr':
                a_, c_ = Pb.copy(), None; e0, e1 = b['J'][ix['lowerarm_'+sd]], b['J'][ix['hand_'+sd]]; ax = norm(e1-e0); L = np.linalg.norm(e1-e0); t = (Pb-e0)@ax; near = (wb[:, ix['lowerarm_'+sd]] > .3) & (np.abs(t-(L-.045)) < .035); side = norm(np.cross(ax, [0, 0, 1.])); up_ = np.cross(side, ax); q = Pb[near]-e0; mid = q.mean(0)-ax*(q.mean(0)@ax); ra, rb = np.abs((q-mid)@side).max()+.0035, np.abs((q-mid)@up_).max()+.0035; gv, gu_, gf = [], [], []
                for j, h_ in enumerate(np.linspace(L-.070, L-.022, 3)):
                    for a__ in r12: gv.append(e0+mid+ax*h_+side*math.cos(a__)*ra+up_*math.sin(a__)*rb); gu_.append((a__/6.2832, j/2))
                n_r = len(r12)
                for j in range(2):
                    for i in range(n_r-1): p0 = j*n_r+i; gf += [(p0, p0+1, p0+n_r), (p0+1, p0+n_r+1, p0+n_r)]
                gv, gf, gu_ = np.array(gv), np.array(gf), np.array(gu_); fn = np.cross(gv[gf[0, 1]]-gv[gf[0, 0]], gv[gf[0, 2]]-gv[gf[0, 0]]); gf = gf if fn@(gv[gf[0]].mean(0)-(e0+mid+ax*((gv[gf[0]].mean(0)-e0-mid)@ax))) > 0 else gf[:, ::-1]; wg = np.zeros((len(gv), len(BONES))); wg[:, ix['lowerarm_'+sd]] = 1; a_, c_ = stand(b, gv, gv, wg)
                def glass(q, u, n, more): k_ = np.floor(u[:, 1]*11); r__ = np.abs(np.sin(u[:, 1]*11*math.pi)); au = np.isin(k_, (0, 1, 5, 9, 10)); c__ = np.where(au[:, None], [.70, .44, .13], lin(np.array(gold)/255.))*(.35+.65*r__**.5)[:, None]; return c__, np.zeros(len(q)), np.where(au, .28, .14), np.zeros(len(q)), None, .0016*r__
                pieces.append(dict(v=a_, n=smooth_n(a_, gf), f=gf, uv=gu_, w=wg, paint=glass, kind='trinket', tint=4, dens=1.3, imp=.5))
            Vh = h['v'][vi]; ey_ = h['face']['LEye']; band = (Vh[:, 1] < ey_[1]-.040) & (Vh[:, 1] > ey_[1]-.056) & (Vh[:, 2] < ey_[2]-.05) & (Vh[:, 2] > ey_[2]-.115)
            for sg in (1, -1):
                q = Vh[band & (Vh[:, 0]*sg > .05)]
                if not len(q): continue
                lb = q[np.argmax(q[:, 0]*sg)]; gv, gu_, gf = [], [], []; pr = [(.0004, .0030), (.0026, .0012), (.0020, -.0015), (.0008, -.0035), (.0012, -.0055), (.0052, -.0105), (.0062, -.0140), (.0050, -.0152), (.0004, -.0160)]
                for r_, h_ in pr:
                    for a__ in np.linspace(0, 2*math.pi, 9): gv.append(lb+[sg*.001+r_*math.cos(a__), h_, r_*math.sin(a__)]); gu_.append((a__/6.2832, h_*30+.6))
                for j in range(len(pr)-1):
                    for i in range(8): p0 = j*9+i; gf += [(p0, p0+1, p0+9), (p0+1, p0+10, p0+9)]
                gv, gf = np.array(gv), np.array(gf)[:, ::1]; wg = np.zeros((len(gv), len(BONES))); wg[:, ix['head']] = 1; a_, c_ = stand(h, gv, gv, wg); mm = a_[gf].mean(1)-a_.mean(0); fn = np.cross(a_[gf[:, 1]]-a_[gf[:, 0]], a_[gf[:, 2]]-a_[gf[:, 0]]); gf = gf if (fn*mm).sum() > 0 else gf[:, ::-1]; pieces.append(dict(v=a_, n=smooth_n(a_, gf), f=gf, uv=np.array(gu_), w=wg, paint=lambda q, u, n, more: (np.broadcast_to(np.array([.75, .47, .14]), (len(q), 3)), np.zeros(len(q)), np.full(len(q), .26), np.zeros(len(q)), None, None), kind='trinket', tint=4, dens=1.6, imp=.4))
        pages[0] = packed(pieces)
        for p in pieces:
            i_, f_, u_ = p['out']; same_ = np.round(p['v'][i_], 5); q_ = same_[f_]; f_ = f_[(q_[:, 0] != q_[:, 1]).any(1) & (q_[:, 1] != q_[:, 2]).any(1) & (q_[:, 0] != q_[:, 2]).any(1)]
            if 'own' in p: own[o.o] = tuple(x[i_] for x in p['own'])
            o.add(p['v'][i_], p['n'][i_], u_*[1, 1]*np.array([1, -1])+[0, 1], p['w'][i_] if 'w' in p else np.tile(np.eye(len(BONES))[1], (len(i_), 1)), f_, p['kind'], 0, p['tint'][i_] if np.ndim(p['tint']) else p['tint'], imp=p['imp'])
    if wear:
        import locks as K_
        fz_ = K_.furry(P, uv, keep, (hpage[0]*255).astype(np.uint8), scalp, F_); P, f = K_.bare(P, f, fz_, F_, SKULL); g_ = np.cross(P[f[:, 1]]-P[f[:, 0]], P[f[:, 2]]-P[f[:, 0]]); _, i_ = np.unique(np.round(P, 5), axis=0, return_inverse=True); i_ = i_.reshape(-1); m_ = np.zeros((i_.max()+1, 3)); np.add.at(m_, i_[f.ravel()], np.repeat(g_, 3, 0)); nn = np.where(fz_[:, None] > .2, norm(m_[i_]), nn)
    v_, n_ = stand(h, P, nn, h['w'][vi]); wh = h['w'][vi]; vi0, uv0, f0_, nn0 = vi, uv, f, nn
    v0_ = v_.copy(); dV_ = v_*0.
    if 'sk' in locals() and Pb is not None:   # a neck from one person in the collar of another: it goes down inside, never through
        from scipy.spatial import cKDTree; cv_, cn_ = stand(b, Pb, bn, wb); cl_ = tex(sk[..., None], ub)[:, 0]; fc_ = fb[(cl_[fb].max(1) < .3) & (cv_[fb][:, :, 1].min(1) > v_[:, 1].min()-.05)]
        if len(fc_):
            bw_ = np.random.default_rng(3).dirichlet((1, 1, 1), 24); pc_ = np.einsum('kj,ijc->ikc', bw_, cv_[fc_]).reshape(-1, 3); fnc = norm(np.cross(cv_[fc_[:, 1]]-cv_[fc_[:, 0]], cv_[fc_[:, 2]]-cv_[fc_[:, 0]])); av_ = norm(cn_[fc_].mean(1)); fnc = fnc*np.where((fnc*av_).sum(1) < 0, -1, 1)[:, None]; nc_ = np.repeat(fnc, 24, 0); ax_ = v_[v_[:, 1] < h['face']['LEye'][1]-.09][:, [0, 2]].mean(0); outw = (nc_[:, [0, 2]]*(pc_[:, [0, 2]]-ax_)).sum(1) > 0; pc_, nc_ = pc_[outw], nc_[outw]; KC = cKDTree(pc_); nk_ = P[:, 1] < lip[1]-.045+.075*sm(h['face']['LEye'][2]-P[:, 2], .075, .115)
            for _ in range(3): dc_, kc_ = KC.query(v_, 6); sdc = ((v_[:, None]-pc_[kc_])*nc_[kc_]).sum(-1).max(1); v_ = v_-norm(nc_[kc_].mean(1)*[1, .0, 1]+1e-9)*(np.clip(sdc+.0045, 0, .03)*nk_*(1-sm(dc_[:, 0], .014, .032)))[:, None]
            # and whatever is still outside comes in along its own radius: the narrowest the cloth is, at that side of the neck and that height
            cy_ = cv_[fc_]; cy_ = np.einsum('kj,ijc->ikc', np.random.default_rng(4).dirichlet((.8, .8, .8), 40), cy_).reshape(-1, 3); rc_ = np.hypot(cy_[:, 0]-ax_[0], cy_[:, 2]-ax_[1]); g0_ = rc_ < .115; cy_, rc_ = cy_[g0_], rc_[g0_]; tc_ = np.arctan2(cy_[:, 0]-ax_[0], cy_[:, 2]-ax_[1]); KR = cKDTree(np.concatenate([np.stack([(tc_+o_)*.075, cy_[:, 1]], 1) for o_ in (-2*math.pi, 0, 2*math.pi)])); rr_ = np.tile(rc_, 3)
            tv_ = np.arctan2(v_[:, 0]-ax_[0], v_[:, 2]-ax_[1]); rv_ = np.hypot(v_[:, 0]-ax_[0], v_[:, 2]-ax_[1]); near_c = KR.query_ball_point(np.stack([tv_*.075, v_[:, 1]], 1), .011); lim_ = np.array([rr_[q_].min()-.0035 if len(q_) and nk_[k_] else 9. for k_, q_ in enumerate(near_c)]); f_ = np.clip(lim_/np.maximum(rv_, 1e-4), .60, 1.); print(name, 'neck in collar', int((f_ < 1).sum()), 'by up to', round(float((rv_*(1-f_)).max()), 4)); v_[:, 0] = ax_[0]+(v_[:, 0]-ax_[0])*f_; v_[:, 2] = ax_[1]+(v_[:, 2]-ax_[1])*f_
            # it bends with what is round it: down there the skin follows the same bones as the cloth, or a head thrown back comes out through the collar
            iw_ = np.unique(fc_); dw_, kw_ = cKDTree(cv_[iw_]).query(v_, 4); ww_ = 1/(dw_+.003)**2; ww_ /= ww_.sum(1, keepdims=True); tw_ = ((1-sm(cKDTree(cy_).query(v_)[0], .010, .034))*nk_)[:, None]; wh = wh*(1-tw_)+tw_*(wb[iw_][kw_]*ww_[..., None]).sum(1)
    dV_ = v_-v0_
    if bib:   # a wider neckline than their own shirt had: carry the skin on down under it
        _, wd = np.unique(np.round(P, 5), axis=0, return_inverse=True); wd = wd.reshape(-1); e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); k_ = wd[e[:, 0]]*len(P)+wd[e[:, 1]]; rim = e[~np.isin(k_, wd[e[:, 1]]*len(P)+wd[e[:, 0]]) & (P[e].max(1)[:, 1] < lip[1]-.05)]; c0 = v_[rim].mean((0, 1)); prev = rim; n0 = len(v_); from scipy.spatial import cKDTree; bv_, bn_ = stand(b, Pb, bn, wb); bn_ = norm(bn_); dense = bv_[fb].mean(1); wfa = np.concatenate([wb, wb[fb].mean(1)]); bn_ = np.concatenate([bn_, norm(bn_[fb].mean(1))]); bv_ = np.concatenate([bv_, dense]); tee_ = cKDTree(bv_)
        for out_, dn in ((.012, .010), (.030, .024), (.055, .050), (.080, .090))[:bib]:
            q = v_[rim]; d_ = norm((q-c0)*[1, 0, 1]); nv = (q+d_*out_*[1.25, 1, .8]-[0, dn, 0]).reshape(-1, 3); id_ = np.arange(len(nv)).reshape(-1, 2)+n0; n0 += len(nv); P_ = nv; dt_, kt_ = tee_.query(P_, 4); wt_ = 1/(dt_+.004)**2; wt_ /= wt_.sum(1, keepdims=True); mt_ = norm((bn_[kt_]*wt_[..., None]).sum(1)); sd_ = ((P_[:, None]-bv_[kt_])*bn_[kt_]).sum(-1)@np.ones(4)/4; P_ = P_-mt_*(np.maximum(sd_+.014, 0)*(dt_[:, 0] < .06))[:, None]; v_ = v_; f = np.concatenate([f, np.stack([prev[:, 1], prev[:, 0], id_[:, 0]], 1), np.stack([prev[:, 1], id_[:, 0], id_[:, 1]], 1)]); prev = id_; add_ = (P_, norm(d_*.6+[0, .8, 0]).reshape(-1, 3), uv[rim].reshape(-1, 2)+(uv.mean(0)-uv[rim].reshape(-1, 2))*0, (lambda t_: wh[rim].reshape(-1, wh.shape[1])*(1-t_)+t_*(wfa[kt_]*wt_[..., None]).sum(1))(min(1., out_/.030))); bibs = [add_] if out_ == .012 else bibs+[add_]
        v_, n_, uv, wh = (np.concatenate([a_]+[b_[i_] for b_ in bibs]) for i_, a_ in enumerate((v_, n_, uv, wh)))
    o.add(v_, n_, np.stack([uv[:, 0], (1-uv[:, 1])*keep], 1), wh, f, 'skin', 1, 0, imp=1.25)
    for k in gear: vi, u_, nk_, fk_ = split(h, h['mat'] == k); v_, n_ = stand(h, h['v'][vi], nk_, h['w'][vi]); u_ = u_-np.floor(u_.min(0)+.02)*(u_.max(0) > 1.02); o.add(v_, n_, np.stack([u_[:, 0], keep+hh/PG*np.clip(1-u_[:, 1], .004, .996)], 1), h['w'][vi], fk_, 'skin', 1, 0, imp=1.)
    for k in op:
        vi, u_, nk_, fk_ = split(h, h['mat'] == k); vv = h['v'][vi]
        if wear:   # of what they came with only the lashes stay
            fk_ = fk_[np.minimum(*[np.linalg.norm(vv[fk_].mean(1)-F_[e_], axis=1) for e_ in ('LEye', 'REye')]) < .034]
            if not len(fk_): continue
        v_, n_ = stand(h, vv, nk_, h['w'][vi]); u_ = u_-np.floor(u_.min(0)+.02)*(u_.max(0) > 1.02); o.add(v_, n_, np.stack([u_[:, 0], keep+lash/PG*np.clip(1-u_[:, 1], .004, .996)], 1), h['w'][vi], fk_, 'hair', 1, 4, alpha=True, imp=1.)
    if wear:
        from scipy.spatial import cKDTree; wk = {k: v for k, v in wear.items() if k not in ('seed',)}
        if 'back' in wk and 'long' in wk['back']:   # what hangs follows the back, clear of what they wear
            m_ = np.abs(b['v'][:, 0]) < .07; by_, bz_ = b['v'][m_][:, 1], b['v'][m_][:, 2]
            def path(K, n, L_=wk['back']['long'], off=wk['back'].get('off', .024)):
                q = [K+n*.010, K+n*.024+[0, -.012, 0]]; y = q[-1][1]; z = q[-1][2]
                while K[1]-y < L_: y -= .012; c = bz_[np.abs(by_-y) < .02]; zb = (c.min() if len(c) else 9.)-off; z = min(zb, z+.007); q.append(np.array([.004*math.sin(y*20), y, z]))
                q = np.array(q); q[1:-1] = (q[:-2]+q[1:-1]*2+q[2:])/4; return q
            wk['back'] = {**{k: v for k, v in wk['back'].items() if k not in ('long', 'off')}, 'path': path}
        import locks as K_
        C_, tied, first = None, None, []; G_ = H.Grow(P, nn0, f0_, uv0, scalp, F_, seed=sum(map(ord, name))); sk_ = K_.Skull(P, nn0, f0_, uv0, scalp, F_); C_, tied, first = K_.grow(name, sk_, G_, wk.get('back'), wear.get('knot'), GLBS); g_, lg_ = K_.guides(C_, first); hd_ = np.eye(len(BONES))[ix['head']]
        hv, hn, hu, hf, ga, gb, sh_, al_, dk_ = K_.mesh(C_, sk_, g_, lg_); st1 = lambda v, n: stand(h, v, n, np.tile(hd_, (len(v), 1))); near0 = cKDTree(v0_)
        def st2(v, n):   # hair at the nape goes in with the skin it grows from
            v, n = st1(v, n); d_, k_ = near0.query(v, 5); w_ = 1/(d_+.002)**2; w_ /= w_.sum(1, keepdims=True); return v+(dV_[k_]*w_[..., None]).sum(1)*(1-sm(d_[:, 0], .012, .035))[:, None], n
        def put_(v, n, u, f, kind, alpha, a_, b_, w_, t_, d_): u_, i_ = np.unique(f, return_inverse=True); own[o.o] = ((ix['head']+a_*64+b_*2048+np.round(np.clip(d_, 0, 1)*255)*65536.)[u_], w_[u_], t_[u_]); v, n = st2(v, n); o.add(v[u_], n[u_], u[u_], np.tile(hd_, (len(u_), 1)), i_.reshape(-1, 3), kind, 2, 0, alpha=alpha, imp=.9)
        put_(hv, hn, hu, hf, 'lock', True, ga, gb, sh_, al_, dk_); z0 = lambda n: np.zeros(n)
        if tied is not None:
            tv, tn, tu, tf, ts = tied; tt = z0(len(tv))
            if first: pt = np.asarray(first[0]); s_ = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pt, axis=0), axis=1))]; fine = np.linspace(0, s_[-1], 200); d_, j_ = cKDTree(np.stack([np.interp(fine, s_, pt[:, k]) for k in range(3)], 1)).query(tv); tt = j_/199.
            for sel, kind, al in ((ts, 'knot', False), (~ts, 'lock', True)):
                if sel.any(): put_(tv, tn, tu, tf[sel], kind, al, z0(len(tv)), z0(len(tv)), z0(len(tv)), tt, np.full(len(tv), .92))
        cv, cn_, cu, cf = K_.hull(hv, sk_); put_(cv, cn_, cu, cf, 'cap', False, z0(len(cv)), z0(len(cv)), z0(len(cv)), z0(len(cv)), np.full(len(cv), .8)); extra_ = dict(tint=K_.TINT.get(name, K_.INK), guides=(st2(g_.reshape(-1, 3), g_.reshape(-1, 3))[0]-[0, lift, 0]).round(5).tolist() if len(lg_) else [])
        print('  ', name, len(C_), 'cards', len(hf), 'faces, solid', 0 if tied is None else int(tied[4].sum()), 'guides', len(lg_), np.round(lg_, 3).tolist())
    J = O.copy(); J[:, 1] -= lift; V = np.concatenate(o.v)-[0, lift, 0]; W = np.concatenate(o.w); t = np.argsort(-W, 1)[:, :3]; ww = np.take_along_axis(W, t, 1); ww /= ww.sum(1, keepdims=True); idn = (t[:, 0]+t[:, 1]*64+t[:, 2]*4096).astype(float); ww = ww[:, :2]
    for at0, (a_, b_, c_) in own.items(): z = slice(at0, at0+len(a_)); idn[z] = a_; ww[z, 0] = b_; ww[z, 1] = c_
    np.hstack([V, np.concatenate(o.n), np.concatenate(o.uv), np.ones((len(V), 1)), idn[:, None], ww]).astype(np.float32).tofile(f'{out}/{name}.v'); np.concatenate(o.f).astype(np.uint32).tofile(f'{out}/{name}.f'); json.dump(dict(name=name, parts=o.parts, joints=J.tolist(), h=float(V[:, 1].max()), pages=len(pages), **extra_), open(f'{out}/{name}.json', 'w'))
    for i, (c, n) in enumerate(pages): Image.fromarray((c*255).astype(np.uint8), 'RGBA').save(f'{out}/{name}_c{i}.png'); Image.fromarray((n*255).astype(np.uint8), 'RGBA').save(f'{out}/{name}_n{i}.png')
    print(name, len(V), 'verts', o.nf, 'tris', 'skin was', (srgb(ref)*255).astype(int), flush=True)
def _skull(): z = np.load(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'skull.npz')); from scipy.spatial import cKDTree; return dict(d=z['d'].astype(float), r=z['r'].astype(float), t=cKDTree(z['d'].astype(float)))
SKULL = _skull()   # the tightest outline of all the heads together, direction by direction (template() in locks.py)
chest = lambda q, a: (q[..., 1] > 1.15) & (q[..., 1] < 1.35) & (np.abs(q[..., 0]) < .16) & (q[..., 2] > .02); above = lambda y0: (lambda q, a: sm(q[..., 1], y0-.01, y0+.01)); thigh = lambda q, a: (q[..., 1] > .5) & (q[..., 1] < .8); below = lambda y0: (lambda q, a: 1-sm(q[..., 1], y0-.01, y0+.01))
SHIRT = (chest, above(.868), .35, .80); LEGS = (thigh, below(1.02), .35, .80)
KID = (lambda q, a: (q[..., 1] > .80) & (q[..., 1] < 1.02) & (np.abs(q[..., 0]) > .06) & (np.abs(q[..., 0]) < .14), above(.62), .40, .78); INK = (20, 16, 14); BR = lambda k: (int(136*k), int(90*k), int(65*k))
CAST = dict(
  m_shirt=dict(body='Male_Adult_08', head='Business_Male_06', tone=BR(1), mous=.95, hair=INK, wear=dict(style='side', long=.052, sides=.020, body=.0075), dye=(SHIRT,)),
  m_polo=dict(body='Male_Adult_11', head='Medical_Male_01', tone=BR(.94), hair=INK, wear=dict(style='side', part=-.03, long=.07, sides=.030, body=.011, wave=.002), dye=(SHIRT,)),
  m_tee=dict(body='Male_Adult_09', head='Male_Adult_20', bib=3, bare=True, mous=.9, wear=dict(style='side', part=-.03, long=.040, sides=.016, body=.006), tone=BR(.88), hair=INK, dye=((chest, above(.857), .5, .7),)),
  m_kurta=dict(body='Male_Adult_15', tone=BR(1.05), dye=((chest, above(.12), .30, .80),)),
  m_old=dict(body='Male_Adult_08', head='Male_Adult_03', tone=BR(.92), hair=(172, 170, 168), light=1, hairline=.060, wear=dict(style='back', long=.046, sides=.020, body=.004, gap=.0050, wide=.0085), lids=.0014, drape='lungi', weft='check', keep_body='shirt', feet='Male_Adult_15', dye=(SHIRT,)),
  w_sari=dict(body='Medical_Female_01', head='Medical_Female_01', bib=3, tone=BR(1.0), hair=(17, 14, 13), bindi=(150, 12, 24), comb=(150, 14, 20), wear=dict(style='knot', knot=.004, back=dict(kind='bun', r=.041, flowers=1)), drape='sari', weft='silk', feet='Male_Adult_15', fscale=.93, gold=(120, 8, 16)),
  w_sari2=dict(body='Medical_Female_01', head='Female_Adult_07', bib=3, wear=dict(style='knot', knot=-.012, back=dict(kind='plait', long=.44, r=.0145, tie=2, flowers=1)), tone=BR(.92), hair=(17, 14, 13), bindi=(120, 10, 20), comb=(0, 0, 0), drape='sari', weft='cotton', feet='Male_Adult_15', fscale=.93, gold=(14, 84, 44)),
  w_kameez=dict(body='Medical_Female_01', head='Female_Adult_08', bib=3, wear=dict(style='fall', part=.0, long=.115, sides=.115, body=.006, gap=.0115, wide=.016), tone=BR(1.06), hair=(17, 14, 13), bindi=(40, 8, 14), drape='kameez', weft='kurti', feet='Male_Adult_15', fscale=.93, gold=(150, 60, 14)),
  w_kameez2=dict(body='Female_Adult_06', tone=BR(1.04), dye=((lambda q, a: (q[..., 1] > .6) & (q[..., 1] < 1.0) & (np.abs(q[..., 0]) < .2), below(1.45), .35, .80),)),
  w_abaya=dict(body='Female_Adult_10', tone=BR(1.05)),
  b_shirt=dict(body='Male_Child_01', wear=dict(style='mop', long=.050, sides=.030, body=.006), tone=BR(.95), hair=INK, dye=((KID[0], above(.62), lambda c: (c[..., 2] > c[..., 0]*2.2) & (c[..., 1] < c[..., 2]*.66), .78),)),
  b_tee=dict(body='Male_Child_02', head='Male_Child_01', bib=3, wear=dict(style='side', long=.055, sides=.026, body=.009, wave=.002), tone=BR(.82), hair=(26, 18, 15), dye=(KID,)),
  g_frock=dict(body='Female_Child_02', tone=BR(1.05)),
  m_old2=dict(body='Male_Adult_15', head='Male_Adult_05', wear=dict(style='back', long=.050, sides=.022, body=.007), tone=BR(.93), hair=(26, 23, 22), dye=((chest, above(.12), .30, .80),)),
  w_granny=dict(body='Medical_Female_01', head='Female_Adult_02', bib=2, wear=dict(style='knot', knot=-.002, back=dict(kind='bun', r=.034)), crop=.186, tone=BR(.94), hair=(150, 148, 146), light=1, hairline=.046, lids=.0020, comb=(0, 0, 0), drape='sari', weft='cotton', feet='Male_Adult_15', fscale=.93, gold=(20, 80, 40)),
  m_cap=dict(body='Wood_Male_01', tone=BR(.96)),
  m_track=dict(body='Male_Adult_17', tone=BR(.88)),
  m_police=dict(body='Police_Male_01', tone=BR(.95), plain=lambda q, a: (q[..., 1] > 1.10) & (q[..., 1] < 1.48) & (np.abs(q[..., 0]) > .20) & (np.abs(q[..., 0]) < .46), cap=(1.55, 1.05, .52), dye=((chest, above(.0), .45, .80),)),
  g_tee=dict(body='Female_Child_01', tail=.165, wear=dict(style='knot', knot=.0, long=.07, body=.002, back=dict(kind='plait', long=.24, r=.0115, tie=2)), tone=BR(1.0), hair=(18, 15, 14), hairline=.046, light=1, crop=.186, comb=(0, 0, 0), dye=((lambda q, a: (q[..., 1] > .85) & (q[..., 1] < 1.0) & (np.abs(q[..., 0]) < .1), above(.62), .75, .8),)),
  m_crew=dict(body='Construction_Male_07', tone=BR(.86), hair=INK, mous=.9),
  m_crew2=dict(body='Construction_Male_08', tone=BR(.80), hair=INK),
  m_guard=dict(body='Security_Male_01', head='Male_Adult_03', tone=BR(.84), mous=1., hair=(74, 73, 74), light=1, hairline=.058, lids=.0012, wear=dict(style='side', part=-.03, long=.046, sides=.018, body=.005)),
  w_jeans=dict(body='Female_Adult_08', head='Female_Adult_03', bib=3, wear=dict(style='fall', part=-.03, long=.115, sides=.115, body=.008, gap=.0115, wide=.016, wave=.003), tone=BR(1.08), hair=(18, 15, 14), dye=((chest, above(.898), .35, .80),)),
)
if __name__ == '__main__':
    from multiprocessing import get_context; from concurrent.futures import ProcessPoolExecutor   # unlike Pool, this one says so when a worker dies
    def one(n):
        try: person(n, **CAST[n])
        except Exception: import traceback; print(n, ''.join(traceback.format_exc().splitlines(True)[-6:])[-1500:], flush=True); raise
    with ProcessPoolExecutor(int(os.environ.get('JOBS', 3)), mp_context=get_context('fork')) as p: todo = {n: p.submit(one, n) for n in sys.argv[6:] or list(CAST)}
    bad = [(n, repr(j.exception())) for n, j in todo.items() if j.exception()]; print('FAILED' if bad else 'all built', *bad); sys.exit(bool(bad))
