#!/usr/bin/env python3
"""Clean the path tracer's grain in world space: every texel leans on those physically around it on the same surface, across chart seams. usage: denoise.py RAW SITES W H TOP   (RAW: 4 floats a texel in, rgba8 light^(1/2.6) + sun visibility out)"""
import sys, time, numpy as np
from scipy.spatial import cKDTree
raw, st, W, H, top = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]); t0 = time.time(); K = 36
a = np.fromfile(raw, np.float32).reshape(-1, 4); s = np.fromfile(st, np.float32).reshape(-1, 6); use = np.where(np.abs(s[:, 3:]).sum(1) > .5)[0]; P, N = s[use, :3], s[use, 3:]; E, al = a[use, :3], a[use, 3]; ok = al > 0; vis = np.abs(al)-1
# one very bright path in a dozen is a firefly, not light
lum = E@np.array([.3, .6, .1], np.float32); good = np.where(ok)[0]; kd = cKDTree(P[good]); g1 = np.zeros_like(E); out = np.zeros_like(E); C = 250000; near = np.zeros((len(use), K), np.int32); w0 = np.zeros((len(use), K), np.float32)
for c in range(0, len(use), C):
    q = slice(c, min(c+C, len(use))); d, i = kd.query(P[q], K, distance_upper_bound=1.6, workers=-1); miss = ~np.isfinite(d); i[miss] = 0; j = good[i]; sig = np.maximum(np.where(miss, 0, d).max(1)*.55, .01)[:, None]; dp = P[j]-P[q][:, None]; nn = np.clip((N[j]*N[q][:, None]).sum(-1), 0, 1); pl = np.abs((dp*N[q][:, None]).sum(-1)); w = np.exp(-np.where(miss, 9, d)**2/(2*sig**2)-(pl/(.25*sig+.004))**2)*nn**12*~miss+1e-9*~miss; near[q] = j; w0[q] = w
    m = (lum[j]*w).sum(1)/np.maximum(w.sum(1), 1e-12); clampk = np.minimum(1, (m*5+.05)[:, None]/np.maximum(lum[j], 1e-6)); ww = (w*clampk)[..., None]; g1[q] = (E[j]*ww).sum(1)/np.maximum(w.sum(1), 1e-12)[:, None]
gl = g1@np.array([.3, .6, .1], np.float32)
for c in range(0, len(use), C):   # second look: neighbours whose own neighbourhood is much darker or brighter stand across a shadow
    q = slice(c, min(c+C, len(use))); j = near[q]; w = w0[q]*np.exp(-np.abs(gl[j]-gl[q][:, None])/(.22*gl[q][:, None]+.012)); out[q] = (g1[j]*w[..., None]).sum(1)/np.maximum(w.sum(1), 1e-12)[:, None]
r = np.zeros((len(a), 4), np.uint8); r[use, :3] = np.clip(np.clip(out/top, 0, 1)**(1/2.6)*255+.5, 0, 255); r[use, 3] = np.clip(vis, 0, 1)*255+.5; r.tofile(raw); print('denoised', len(use), 'texels,', round(time.time()-t0), 's', flush=True)
