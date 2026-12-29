"""The night guard's clothes, from an American security officer's to a Bengaluru agency's: pale blue shirt, navy trousers, no tie. usage: appa.py PEOPLE_DIR (the first version is kept beside it)"""
import sys, os, json, shutil, numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter
D = sys.argv[1]+'/m_guard'
for e in ('.v', '.f', '.json', '_c0.png', '_c1.png'):
    if not os.path.exists(D+'.first'+e): shutil.copy(D+e, D+'.first'+e)
V = np.fromfile(D+'.first.v', np.float32).reshape(-1, 12); F = np.fromfile(D+'.first.f', np.uint32).reshape(-1, 3); J = json.load(open(D+'.first.json'))
from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
_, l = connected_components(coo_matrix((np.ones(len(F)*2), (np.r_[F[:, 0], F[:, 1]], np.r_[F[:, 1], F[:, 2]])), shape=(len(V),)*2), directed=False); l = l[F[:, 0]]; Q = V[F][:, :, :3]; tie = np.zeros(len(F), bool)
for i in np.unique(l[:J['parts'][0]['nf']]):                      # the tie and its knot: whatever hangs by itself down the middle of the chest
    k = l == i; a, b = Q[k].min((0, 1)), Q[k].max((0, 1))
    if abs(a[0]) < .045 and b[0] < .045 and a[1] > .98 and b[1] < 1.512 and a[2] > .055: tie |= k
p0 = J['parts'][0]
keep = np.ones(len(F), bool); keep[tie] = False; a, b = p0['f0'], p0['nf']; gone = int((~keep[a:a+b]).sum()); F = F[keep]; p0['nf'] -= gone; [q.update(f0=q['f0']-gone) for q in J['parts'][1:]]; 
# the shirt was never sewn shut behind the tie: the edge of the hole, walked round, and closed from its middle
_, w = np.unique(np.round(V[:, :3]*2e4).astype(np.int64), axis=0, return_inverse=True); w = w.ravel(); q = F[:p0['nf']]; g = w[q]; E = {}
for k in range(3):
    for x, y, i, j in zip(g[:, k], g[:, (k+1) % 3], q[:, k], q[:, (k+1) % 3]): E.setdefault((min(x, y), max(x, y)), []).append((x, y, i, j))
open_ = [e[0] for e in E.values() if len(e) == 1 and all(abs(V[i][0]) < .06 and 1.25 < V[i][1] < 1.52 and V[i][2] > .03 for i in e[0][2:])]; nx_ = {x: (y, i, j) for x, y, i, j in open_}; new, add = [], []
while nx_:
    s, (y, i, j) = nx_.popitem(); ring = [i]
    while y in nx_: y, i, j = nx_.pop(y); ring.append(i)
    if len(ring) < 3 or y != s: continue
    R = V[ring].copy(); R[:, 6] = 1.545+(R[:, 0]-R[:, 0].mean())*.8; R[:, 7] = .60-(R[:, 1]-R[:, 1].mean())*.5; m = R.mean(0); near = R[np.argmin(np.linalg.norm(R[:, :3]-m[:3], axis=1))]; m[9:] = near[9:]; m[3:6] = [0, .15, .985]; R[:, 3:6] = R[:, 3:6]*.5+np.array([0, .1, .5]); R[:, 3:6] /= np.linalg.norm(R[:, 3:6], axis=1)[:, None]; b0 = len(V)+sum(len(a_) for a_ in add); add.append(np.vstack([R, m[None]])); n_ = len(R); new += [[b0+(k+1) % n_, b0+k, b0+n_] for k in range(n_)]; print('closed a hole of', n_, 'edges', R[:, :3].min(0).round(3), R[:, :3].max(0).round(3))
if new: V = np.vstack([V]+add).astype(np.float32); F = np.vstack([F[:p0['nf']], np.array(new, np.uint32), F[p0['nf']:]]); [q_.update(f0=q_['f0']+len(new)) for q_ in J['parts'][1:]]; p0['nf'] += len(new); V.tofile(D+'.v')
# he has seen who is coming: the corners of the mouth go up and out, the cheeks fill, the lower lids lift
pg = (V[:, 6] >= 8) & (V[:, 6] < 9); uvat = lambda u, v: V[np.where(pg)[0][np.argmin(np.hypot(V[pg, 6]-8-u, V[pg, 7]-v))], :3].copy(); P0 = V[:, :3].copy(); lift = np.zeros_like(P0)
for s in (-1, 1):
    for u, v, mv, r_ in ((.052, .328, (.0042*1, .0060, -.0022), .0125), (.105, .272, (.0020, .0034, .0034), .0175), (.067, .254, (0, .0013, .0004), .0085), (.020, .326, (0, -.0004, .0), .010)):
        q = uvat(.5+s*u, v); sx = np.sign(q[0]) or 1; lift += np.array([sx*mv[0], mv[1], mv[2]])*np.exp(-(((P0-q)/r_)**2).sum(1))[:, None]
V[:, :3] += lift; print('smile, at most', (np.linalg.norm(lift, axis=1).max()*1000).round(1), 'mm'); V.tofile(D+'.v')
J['tint'] = [.215, .213, .218]
F.astype(np.uint32).tofile(D+'.f'); json.dump(J, open(D+'.json', 'w'))
lin = lambda c: np.where(c <= .04045, c/12.92, ((np.maximum(c, 0)+.055)/1.055)**2.4); srgb = lambda c: np.where(c <= .0031308, c*12.92, 1.055*np.maximum(c, 1e-9)**(1/2.4)-.055)
im = Image.open(D+'.first_c0.png').convert('RGBA'); A = np.asarray(im).astype(float)/255; n = A.shape[0]; yy, xx = np.mgrid[:n, :n]/n; c = A[..., :3]; l = c.mean(-1); skin = np.clip((c[..., 0]-c[..., 2]-.10)/.08, 0, 1); skin = np.clip(gaussian_filter(skin, 1.2)*1.6, 0, 1)
TONE = np.array([.80, .82, .87]); trs = ((xx < .305) & (yy < .455) | (xx > .72) & (yy < .455)) & ~((xx > .30) & (xx < .35)) & ~((yy > .43) & (np.abs(xx-.5) < .43) & (l > .16)); collar = (yy > .685) & (yy < .80) & (xx > .325) & (xx < .675); boot = (yy > .69) & ~collar & ((xx > .23) & (xx < .44) | (xx > .56) & (xx < .77)); shirt = ~trs & ~boot & ~((xx > .64) & (xx < .725) & (yy < .49))
C = lin(c); L = lin(l); ref_ = np.median(L[(yy > .52) & (yy < .66) & (np.abs(xx-.5) < .12)]); throat = np.clip(gaussian_filter(((np.abs(xx-.5) < .062) & (yy > .35) & (yy < .565)).astype(float), 4), 0, 1); L = np.where(collar, np.maximum(L, ref_*.8), L); L = L*(1-throat)+np.maximum(L, ref_*np.clip(.55+.45*(yy-.38)/.06, .55, .95))*throat; badge = np.zeros((n, n))
for cx in (.1537, .8584): badge = np.maximum(badge, (np.hypot(xx-cx, yy-.5215) < .0268).astype(float))
badge = np.maximum(badge, ((np.abs(xx-.5585) < .021) & (np.abs(yy-.4600) < .0085)).astype(float))
light = np.maximum(np.clip((l-.17)/.07, 0, 1), np.maximum(collar, throat))                                   # what was grey cloth; the flaps, straps and cuffs were black
cloth = np.array([.30, .43, .60])[None, None]*(L/np.median(L[(yy > .52) & (yy < .66) & (np.abs(xx-.5) < .12)]))[..., None]**.72; navy = np.array([.024, .032, .062])[None, None]*(np.clip(L, .002, None)/.010)[..., None]**.55
new = cloth*light[..., None]+navy*2.2*(1-light[..., None]); C = np.where(shirt[..., None], new*(1-skin[..., None])+C*skin[..., None], C); C = np.where(trs[..., None], navy, C); C = np.where(badge[..., None] > 0, lin(c)*np.array([.95, .72, .16]), C); bare = (skin*(~shirt | (skin > .5)))[..., None]*(badge[..., None] == 0); g = C.mean(-1, keepdims=True); C = C*(1-bare)+(g+(C-g)*.76)*TONE*bare
A[..., :3] = np.clip(srgb(np.clip(C, 0, 1)), 0, 1); Image.fromarray((A*255+.5).astype(np.uint8), 'RGBA').save(D+'_c0.png')
# one skin from the ears to the collar: what stayed pink takes the colour of his cheeks
im = Image.open(D+'.first_c1.png').convert('RGBA'); A = np.asarray(im).astype(float)/255; C = lin(A[..., :3]); L = C.mean(-1); ch = C/np.maximum(L, 1e-4)[..., None]; cheek = (yy > .22) & (yy < .30) & (np.abs(np.abs(xx-.5)-.13) < .04); m = np.median(ch[cheek], 0); l0 = np.median(L[cheek])
sk = np.clip((A[..., 0]-A[..., 2]-.09)/.07, 0, 1)*(yy < .55); lips = np.exp(-(((xx-.5)/.075)**4+((yy-.325)/.032)**4)); w = gaussian_filter(sk, 1.5)*(1-lips); red = np.clip((ch[..., 0]-m[0])/.12, 0, 1); w = w*red
C2 = m*L[..., None]*(np.where(L > l0*1.25, (l0*1.25/np.maximum(L, 1e-4))**.6, 1.))[..., None]; C = C*(1-.85*w[..., None])+C2*.85*w[..., None]; A[..., :3] = srgb(np.clip(C, 0, 1)); Image.fromarray((A*255+.5).astype(np.uint8), 'RGBA').save(D+'_c1.png'); print('guard', len(F), 'triangles, tie', gone, 'cheeks', srgb(m*l0).round(2))
# sixty-odd years on that face: brows and moustache hair by hair, two days of white stubble, lines on the forehead and beside eyes and mouth, sun on the skin
if not os.path.exists(D+'.first_n1.png'): shutil.copy(D+'_n1.png', D+'.first_n1.png')
R = np.random.default_rng(7); Z = 4; H = {}
def strokes(name, where, count, length, lean, width=1):
    """hairs whose roots fall where `where(u, v)` allows (0..1), `lean(u, v)` their direction"""
    im = Image.new('L', (n*Z, n*Z)); d = ImageDraw.Draw(im); done = 0
    while done < count:
        u, v = R.uniform(.27, .73, 4096), R.uniform(.12, .42, 4096); k = R.uniform(size=4096) < where(u, v)
        for a, b in zip(u[k], v[k]):
            t = lean(a, b)+R.normal(0, .28); q = length*R.uniform(.5, 1.2); s = R.uniform(-.5, .5); p = [(a, b), (a+np.sin(t)*q*.5, b+np.cos(t)*q*.5), (a+np.sin(t+s)*q, b+np.cos(t+s)*q)]
            d.line([(x*n*Z, y*n*Z) for x, y in p], fill=int(R.uniform(150, 255)), width=width); done += 1
            if done >= count: break
    H[name] = np.asarray(im.resize((n, n), Image.BOX)).astype(float)/255
box = lambda x, a, b, s: 1/(1+np.exp(-(x-a)/s))/(1+np.exp((x-b)/s))
lip = lambda u, v: np.exp(-(((u-.5)/.052)**4+((v-.328)/.016)**4)); sg = lambda u: np.sign(u-.5); au = lambda u: np.abs(u-.5)
arch = lambda u: .1985-.0065*np.sin(np.clip((au(u)-.028)/.075, 0, 1)*2.2)+.004*(au(u) > .09)
brow = lambda u, v: box(au(u), .030, .102, .004)*np.exp(-((v-arch(u))/(.0062-.03*np.clip(au(u)-.07, 0, .1)))**2)
tash = lambda u, v: box(au(u), .004, .060, .003)*np.exp(-((v-(.309+.012*(au(u)/.055)**2))/.0088)**2)
beard = lambda u, v: np.clip(box(v, .312+.10*np.clip(.16-au(u), 0, .2)*(au(u) > .062), .400, .006)*box(au(u), -.1, .185, .010)+box(au(u), .165, .200, .006)*box(v, .25, .33, .010), 0, 1)*(1-lip(u, v))*(au(u)+(v > .335)*.2 > .058)
strokes('brow', brow, 900, .011, lambda u, v: sg(u)*1.25); strokes('browg', brow, 260, .012, lambda u, v: sg(u)*1.2)
strokes('tash', tash, 1700, .013, lambda u, v: sg(u)*(.25+9*au(u))); strokes('tashg', tash, 800, .013, lambda u, v: sg(u)*(.25+9*au(u)))
strokes('beard', beard, 5200, .0042, lambda u, v: sg(u)*.5); strokes('beardd', beard, 2600, .0040, lambda u, v: sg(u)*.5)
def crease(pts, w):                                                                    # a line pressed into the skin: how deep, by how far off
    im = Image.new('L', (n*Z, n*Z)); ImageDraw.Draw(im).line([(x*n*Z, y*n*Z) for x, y in pts], fill=255, width=max(2, int(w*Z)), joint='curve'); return gaussian_filter(np.asarray(im.resize((n, n), Image.BOX)).astype(float)/255, w*.55)
dent = np.zeros((n, n)); t = np.linspace(-1, 1, 40)
for y0, w, a in ((.158, 2.0, .7), (.169, 2.4, 1.), (.181, 2.2, .8)): dent = np.maximum(dent, a*crease([(.5+q*(.070+.01*R.uniform()), y0+.004*np.cos(q*3)+.0012*np.sin(q*11+y0*900)) for q in t], w))
for s in (-1, 1):
    dent = np.maximum(dent, 1.1*crease([(.5+s*(.040+.030*q+.004*np.sin(q*3)), .282+.052*q) for q in (t+1)/2], 3.2))                        # nose to mouth
    dent = np.maximum(dent, .8*crease([(.5+s*(.036+.050*q), .247+.010*np.sin(q*2.6)) for q in (t+1)/2], 2.4))                              # under the eye
    dent = np.maximum(dent, .25*crease([(.5+s*.0125, .190+.016*q) for q in (t+1)/2], 2.0))                                                  # between the brows
    for a in (-.35, 0., .38): dent = np.maximum(dent, .65*crease([(.5+s*(.113+.028*q), .230+a*(.012+.026*q)) for q in (t+1)/2], 1.6))       # crow's feet
A = np.asarray(Image.open(D+'_c1.png').convert('RGBA')).astype(float)/255; C = lin(A[..., :3]); face = gaussian_filter(((au(xx) < .235) & (yy > .14) & (yy < .47)).astype(float), 8)*gaussian_filter((C[..., 0] > C[..., 2]*1.25).astype(float), 1)
g = C.mean(-1, keepdims=True); allskin = gaussian_filter(((C[..., 0] > C[..., 2]*1.25) & (C[..., 0] > .03) & (yy < .60) & ~((yy > .52) & (xx < .36))).astype(float), 1.5)[..., None]; C = C*(1-allskin)+(g+(C-g)*.76)*TONE*allskin                              # darker, less orange
mott = gaussian_filter(R.normal(size=(n, n)), 9); mott /= mott.std(); fine = gaussian_filter(R.normal(size=(n, n)), 1.1); fine /= fine.std(); C *= 1+face[..., None]*(.055*mott+.045*fine)[..., None]
spots = gaussian_filter((R.uniform(size=(n, n)) > .9994).astype(float), 1.6)*9; C *= 1-.35*np.clip(spots, 0, 1)[..., None]*face[..., None]
eye = np.exp(-(((au(xx)-.067)/.045)**2+((yy-.243)/.016)**2)); C *= 1-.24*eye[..., None]*np.array([.8, 1., .95]); C *= 1-.30*np.clip(dent, 0, 1)[..., None]*face[..., None]
scalp = gaussian_filter((C.mean(-1) < .020).astype(float)*((yy < .20) | (au(xx) > .20))*(yy < .60), 2.5); C = C*(1-.9*scalp[..., None])+np.array([.034, .031, .031])*(1+.25*fine[..., None])*.9*scalp[..., None]   # skin under grey hair is not black
low = beard(xx, yy); C = C*(1-.20*low[..., None])+np.array([.115, .118, .122])*.20*low[..., None]*1.15
old = tash(xx, yy); C *= 1-.0*old[..., None]; under = np.clip(brow(xx, yy)*.55+old*.75, 0, .8)[..., None]; C = C*(1-under)+np.array([.030, .024, .020])*under
for k_, col, a in (('beardd', (.035, .030, .027), .55), ('beard', (.36, .36, .36), .62), ('brow', (.014, .012, .011), .95), ('browg', (.24, .24, .24), .45), ('tash', (.013, .011, .010), .95), ('tashg', (.27, .27, .265), .55)): m_ = np.clip(H[k_]*a, 0, 1)[..., None]; C = C*(1-m_)+np.array(col)*m_
A[..., :3] = srgb(np.clip(C, 0, 1)); Image.fromarray((np.clip(A, 0, 1)*255+.5).astype(np.uint8), 'RGBA').save(D+'_c1.png')
N = np.asarray(Image.open(D+'.first_n1.png').convert('RGBA')).astype(float); pore = gaussian_filter(R.normal(size=(n, n)), .8)-gaussian_filter(R.normal(size=(n, n)), 2.0); pore /= pore.std()
h = (-1.9*dent+.10*pore+.5*(H['tash']+H['tashg']+H['brow']+H['browg'])+.10*(H['beard']+H['beardd']))*face; gy, gx = np.gradient(h); N[..., 0] = np.clip(N[..., 0]-gx*127, 6, 250); N[..., 1] = np.clip(N[..., 1]+gy*127, 6, 250)
Image.fromarray(N.astype(np.uint8), 'RGBA').save(D+'_n1.png')
