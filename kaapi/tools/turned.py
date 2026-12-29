"""Panels seen from their back: the first thing a ray from outside meets must face it. usage: turned.py DIR [--fix] name...
With --fix a triangle met from behind far more often than from in front is turned round, normals and all; one that is met from both sides gets a back of its own."""
import sys, os, json, bpy, numpy as np
from mathutils.bvhtree import BVHTree
from mathutils import Vector
def clean(V, F, new):   # a panel that was baked from its inside has the dirt of the inside on it: it borrows the paint of the nearest sound one that faces its way
    from scipy.spatial import cKDTree
    P = V[F][:, :, :3].astype(float); c = P.mean(1); g = np.cross(P[:, 1]-P[:, 0], P[:, 2]-P[:, 0]); a = np.linalg.norm(g, axis=1); g /= a[:, None]+1e-12; ok = np.ones(len(F), bool); ok[new] = False; ok &= a > np.median(a)*.5; ok = np.where(ok)[0]
    _, near = cKDTree(c[ok]).query(c[new], k=24); near = ok[near]; best = near[np.arange(len(new)), np.argmax((g[near]*g[new][:, None]).sum(-1) > .85, 1)]
    u = V[F[best]][:, :, 6:8]; m = u.mean(1, keepdims=True); V[F[new].ravel(), 6:8] = (m+(u-m)*.35).reshape(-1, 2)
d = sys.argv[1]; fix = '--fix' in sys.argv; k = np.arange(44)+.5; z = 1-2*k/44; a = k*2.39996; D = [v for v in np.stack([np.sqrt(1-z*z)*np.cos(a), z, np.sqrt(1-z*z)*np.sin(a)], 1) if -.12 < v[1] < .95]
for n in [x for x in sys.argv[2:] if x != '--fix']:
    V = np.fromfile(f'{d}/{n}.v', np.float32).reshape(-1, 12); F = np.fromfile(f'{d}/{n}.f', np.uint32).reshape(-1, 3); P = V[:, :3].astype(float); t = BVHTree.FromPolygons(P.tolist(), F.tolist()); lo, hi = P.min(0), P.max(0); c = (lo+hi)/2; R = np.linalg.norm(hi-lo)/2; T = P[F]; g = np.cross(T[:, 1]-T[:, 0], T[:, 2]-T[:, 0]); front = np.zeros(len(F), int); back = np.zeros(len(F), int)
    for v in D:
        e = np.cross(v, [0, 1, 0]); e /= np.linalg.norm(e); u = np.cross(e, v); m = Vector((-v).tolist()); s = R/75
        for y in np.arange(-R, R, s):
            for x in np.arange(-R, R, s):
                o = c+v*R*1.5+e*x+u*y; h = t.ray_cast(Vector(o.tolist()), m, R*3)
                if h[2] is not None: (back if g[h[2]]@v < 0 else front)[h[2]] += 1
    bad = back > 3*front; A = np.linalg.norm(g, axis=1)/2; print(n, 'rays met', front.sum(), 'in front', back.sum(), 'from behind;', bad.sum(), 'triangles to turn, %.3f m2' % A[bad].sum(), 'rays through them', back[bad].sum(), flush=True)
    if not fix: continue
    two = (back > 1) & ~bad; J = json.load(open(f'{d}/{n}.json')); own = [(p, i) for p in J['parts'] if not p['alpha'] for i in [np.where(two[p['f0']:p['f0']+p['nf']])[0]+p['f0']] if len(i)]
    q = F[bad]; W = V[q.ravel()].copy(); W[:, 3:6] *= -1; F[bad] = (len(V)+np.arange(len(W)).reshape(-1, 3))[:, ::-1]; V = np.vstack([V, W]); hid = np.fromfile(f'{d}/{n}.hid', np.uint8) if os.path.exists(f'{d}/{n}.hid') else None
    for p, i in own:
        q = F[i]; W = V[q.ravel()].copy(); W[:, 3:6] *= -1; J['parts'].append({**p, 'f0': len(F), 'nf': len(i)}); F = np.vstack([F, (len(V)+np.arange(len(W)).reshape(-1, 3))[:, ::-1]]); V = np.vstack([V, W])
    if hid is not None: np.append(hid, np.zeros(len(F)-len(hid), np.uint8)).astype(np.uint8).tofile(f'{d}/{n}.hid')
    n0 = len(V)-3*(int(bad.sum())+sum(len(i) for p, i in own)); clean(V, F, np.where(F.min(1) >= n0)[0])
    V.astype(np.float32).tofile(f'{d}/{n}.v'); F.astype(np.uint32).tofile(f'{d}/{n}.f'); json.dump(J, open(f'{d}/{n}.json', 'w')); print('   ', n, 'turned', int(bad.sum()), 'and backed', sum(len(i) for _, i in own), flush=True)
