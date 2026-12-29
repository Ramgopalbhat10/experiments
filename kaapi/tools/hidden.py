"""Which triangles of a vehicle cannot be seen from outside with its glass in: the simplifier spends little on those. usage: hidden.py DIR NAME… -> NAME.hid, a byte a triangle"""
import sys, bpy, numpy as np
from mathutils.bvhtree import BVHTree
from mathutils import Vector
d = sys.argv[1]; k = np.arange(40)+.5; z = 1-2*k/40; a = k*2.39996; D = [Vector(v) for v in np.stack([np.sqrt(1-z*z)*np.cos(a), z, np.sqrt(1-z*z)*np.sin(a)], 1).tolist() if v[1] > -.35]
for n in sys.argv[2:]:
    V = np.fromfile(f'{d}/{n}.v', np.float32).reshape(-1, 12)[:, :3].astype(float); F = np.fromfile(f'{d}/{n}.f', np.uint32).reshape(-1, 3); t = BVHTree.FromPolygons(V.tolist(), F.tolist()); P = V[F]; c = P.mean(1); g = np.cross(P[:, 1]-P[:, 0], P[:, 2]-P[:, 0]); g /= np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-12); out = np.ones(len(F), np.uint8)
    for i in range(len(F)):
        for s in (1, -1):   # either side: panels are thin and some are wound the wrong way
            m = Vector((g[i]*s).tolist()); o = Vector(c[i].tolist())+m*.002
            for v in D:
                if v.dot(m) > .15 and t.ray_cast(o, v, 6)[0] is None: out[i] = 0; break
            if not out[i]: break
    out.tofile(f'{d}/{n}.hid'); print(n, len(F), 'hidden', int(out.sum()), flush=True)
