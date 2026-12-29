#!/usr/bin/env python3
"""The runner's hands for this game: the kite flyer's finger tape comes off, and the two pictures of an arm (hand, forearm) are brought to one colour where they meet.
usage: wrist.py hand.bin IN_DIR OUT_DIR      (IN_DIR and OUT_DIR hold arm0_c.png arm0_n.png arm1_c.png arm1_n.png)"""
import sys, numpy as np
from PIL import Image
from scipy import ndimage as nd
b, src, out = sys.argv[1:4]; f = np.fromfile(b, '<f4'); u = np.frombuffer(f.tobytes(), '<u4'); nv = int(u[0]); V = f[125:125+nv*14].reshape(nv, 14); page = np.floor(V[:, 6]).astype(int); uv = np.stack([V[:, 6]-page, V[:, 7]], 1)
C = [np.asarray(Image.open(f'{src}/arm{q}_c.png').convert('RGB')).astype(np.float32) for q in (0, 1)]; N = [np.asarray(Image.open(f'{src}/arm{q}_n.png')).astype(np.float32) for q in (0, 1)]; S = C[0].shape[0]
# tape: pale and grey where skin is brown
c = C[0]; mask = (c[..., 2] > 120) & (c[..., 0]-c[..., 2] < 38); mask = nd.binary_dilation(nd.binary_opening(mask, iterations=1), iterations=14); lab, n = nd.label(mask); size = nd.sum(mask, lab, range(1, n+1)); mask = np.isin(lab, 1+np.nonzero(size > 900)[0])
print('tape', mask.mean(), 'pieces', (size > 900).sum())
def fill(a, m, grain):
    w = (~m).astype(np.float32); acc = np.zeros_like(a); got = np.zeros(a.shape[:2], np.float32)
    for s in (6, 14, 30, 60, 120):   # colours grow in from the edges
        ww = nd.gaussian_filter(w, s); im = np.dstack([nd.gaussian_filter(a[..., k]*w, s) for k in range(a.shape[2])])/np.maximum(ww, 1e-4)[..., None]; take = np.clip(ww*3, 0, 1)*(1-got); acc += im*take[..., None]; got += take
    acc /= np.maximum(got, 1e-4)[..., None]; hi = a-np.dstack([nd.gaussian_filter(a[..., k], 5) for k in range(a.shape[2])]); hi = np.roll(hi, (230, 120), (0, 1))*grain; k = nd.gaussian_filter(m.astype(np.float32), 5)[..., None]; k = np.clip(k*1.5, 0, 1); return a*(1-k)+(acc+hi)*k
C[0] = fill(C[0], mask, .7); 
if N[0].ndim == 3: N[0] = fill(N[0], mask, .5)
# the seam: the same point of the wrist in both pictures
key = {}
for i in range(nv): key.setdefault(tuple(np.round(V[i, :3]*20000).astype(int)), {}).setdefault(page[i], i)
pair = np.array([(k[0], k[1]) for k in key.values() if 0 in k and 1 in k]); print('seam points', len(pair))
def at(a, p): return np.stack([nd.map_coordinates(nd.gaussian_filter(a[..., k], 9), [p[:, 1]*S-.5, p[:, 0]*S-.5], order=1, mode='nearest') for k in range(3)], 1)
A, B = at(C[0], uv[pair[:, 0]]), at(C[1], uv[pair[:, 1]]); print('apart before', np.abs(A-B).mean(0)); goal = np.sqrt(A*B)
for q, was in ((0, A), (1, B)):
    P = uv[pair[:, q]]*S; r = np.log(goal/was); num = np.zeros((S, S, 3), np.float32); den = np.zeros((S, S), np.float32)
    for (x, y), v in zip(P, r): X, Y = int(np.clip(x, 0, S-1)), int(np.clip(y, 0, S-1)); num[Y, X] += v; den[Y, X] += 1
    s = S*.022; d = nd.gaussian_filter(den, s); field = np.dstack([nd.gaussian_filter(num[..., k], s) for k in range(3)])/np.maximum(d, 1e-9)[..., None]; dist = nd.distance_transform_edt(den == 0); k = np.exp(-(dist/(S*.075))**2)[..., None]; C[q] = C[q]*np.exp(field*k)
A, B = at(C[0], uv[pair[:, 0]]), at(C[1], uv[pair[:, 1]]); print('after', np.abs(A-B).mean(0))
for q in (0, 1): Image.fromarray(np.clip(C[q], 0, 255).astype(np.uint8)).save(f'{out}/arm{q}_c.png'); Image.fromarray(np.clip(N[q], 0, 255).astype(np.uint8)).save(f'{out}/arm{q}_n.png')
