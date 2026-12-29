"""Makers' badges that came through the garage are taken off the finished models: debadge.py DIR. A piece goes when all of it lies within r of (0, y), nose (+) or tail (-)."""
import sys, numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
OFF = dict(jazz=[(1, .644, .085)], sedan=[(1, .682, .11)], van=[(-1, 1.293, .10), (1, .82, .13)], nano=[(-1, 1.112, .09), (1, .785, .08)], suv2=[(-1, 1.106, .10), (1, .84, .10)], swift=[(1, .644, .09), (-1, 1.089, .05)], bus=[(1, 1.6, .10)])
d = sys.argv[1]
for n, L in OFF.items():
    V = np.fromfile(f'{d}/{n}.v', np.float32).reshape(-1, 12)[:, :3]; F = np.fromfile(f'{d}/{n}.f', np.uint32).reshape(-1, 3); q, w = np.unique(np.round(V/.0005).astype(np.int64), axis=0, return_inverse=True); w = w.ravel(); G = w[F]
    c = connected_components(coo_matrix((np.ones(len(G)*2), (np.r_[G[:, 0], G[:, 1]], np.r_[G[:, 1], G[:, 2]])), shape=(len(q),)*2), directed=False)[1]; o = c[w]; end = V[:, 2].max(); gone = 0
    for sg, y, r in L:
        far = np.zeros(c.max()+1); np.maximum.at(far, o, np.where(V[:, 2]*sg > end*.6, np.hypot(V[:, 0], V[:, 1]-y), 99)); k = far[c[G[:, 0]]] < r; F[k] = F[k][:, :1]; gone += int(k.sum())
    F.tofile(f'{d}/{n}.f'); print(n, 'triangles off', gone)
