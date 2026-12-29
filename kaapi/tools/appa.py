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
F.astype(np.uint32).tofile(D+'.f'); json.dump(J, open(D+'.json', 'w'))
lin = lambda c: np.where(c <= .04045, c/12.92, ((np.maximum(c, 0)+.055)/1.055)**2.4); srgb = lambda c: np.where(c <= .0031308, c*12.92, 1.055*np.maximum(c, 1e-9)**(1/2.4)-.055)
im = Image.open(D+'.first_c0.png').convert('RGBA'); A = np.asarray(im).astype(float)/255; n = A.shape[0]; yy, xx = np.mgrid[:n, :n]/n; c = A[..., :3]; l = c.mean(-1); skin = np.clip((c[..., 0]-c[..., 2]-.10)/.08, 0, 1); skin = np.clip(gaussian_filter(skin, 1.2)*1.6, 0, 1)
trs = ((xx < .305) & (yy < .455) | (xx > .72) & (yy < .455)) & ~((xx > .30) & (xx < .35)) & ~((yy > .43) & (np.abs(xx-.5) < .43) & (l > .16)); collar = (yy > .685) & (yy < .80) & (xx > .325) & (xx < .675); boot = (yy > .69) & ~collar & ((xx > .23) & (xx < .44) | (xx > .56) & (xx < .77)); shirt = ~trs & ~boot & ~((xx > .64) & (xx < .725) & (yy < .49))
C = lin(c); L = lin(l); ref_ = np.median(L[(yy > .52) & (yy < .66) & (np.abs(xx-.5) < .12)]); throat = np.clip(gaussian_filter(((np.abs(xx-.5) < .062) & (yy > .35) & (yy < .565)).astype(float), 4), 0, 1); L = np.where(collar, np.maximum(L, ref_*.8), L); L = L*(1-throat)+np.maximum(L, ref_*np.clip(.55+.45*(yy-.38)/.06, .55, .95))*throat; badge = np.zeros((n, n))
for cx in (.1537, .8584): badge = np.maximum(badge, (np.hypot(xx-cx, yy-.5215) < .0268).astype(float))
badge = np.maximum(badge, ((np.abs(xx-.5585) < .021) & (np.abs(yy-.4600) < .0085)).astype(float))
light = np.maximum(np.clip((l-.17)/.07, 0, 1), np.maximum(collar, throat))                                   # what was grey cloth; the flaps, straps and cuffs were black
cloth = np.array([.30, .43, .60])[None, None]*(L/np.median(L[(yy > .52) & (yy < .66) & (np.abs(xx-.5) < .12)]))[..., None]**.72; navy = np.array([.024, .032, .062])[None, None]*(np.clip(L, .002, None)/.010)[..., None]**.55
new = cloth*light[..., None]+navy*2.2*(1-light[..., None]); C = np.where(shirt[..., None], new*(1-skin[..., None])+C*skin[..., None], C); C = np.where(trs[..., None], navy, C); C = np.where(badge[..., None] > 0, lin(c)*np.array([.95, .72, .16]), C)
A[..., :3] = np.clip(srgb(np.clip(C, 0, 1)), 0, 1); Image.fromarray((A*255+.5).astype(np.uint8), 'RGBA').save(D+'_c0.png')
# one skin from the ears to the collar: what stayed pink takes the colour of his cheeks
im = Image.open(D+'.first_c1.png').convert('RGBA'); A = np.asarray(im).astype(float)/255; C = lin(A[..., :3]); L = C.mean(-1); ch = C/np.maximum(L, 1e-4)[..., None]; cheek = (yy > .22) & (yy < .30) & (np.abs(np.abs(xx-.5)-.13) < .04); m = np.median(ch[cheek], 0); l0 = np.median(L[cheek])
sk = np.clip((A[..., 0]-A[..., 2]-.09)/.07, 0, 1)*(yy < .55); lips = np.exp(-(((xx-.5)/.075)**4+((yy-.325)/.032)**4)); w = gaussian_filter(sk, 1.5)*(1-lips); red = np.clip((ch[..., 0]-m[0])/.12, 0, 1); w = w*red
C2 = m*L[..., None]*(np.where(L > l0*1.25, (l0*1.25/np.maximum(L, 1e-4))**.6, 1.))[..., None]; C = C*(1-.85*w[..., None])+C2*.85*w[..., None]; A[..., :3] = srgb(np.clip(C, 0, 1)); Image.fromarray((A*255+.5).astype(np.uint8), 'RGBA').save(D+'_c1.png'); print('guard', len(F), 'triangles, tie', gone, 'cheeks', srgb(m*l0).round(2))
