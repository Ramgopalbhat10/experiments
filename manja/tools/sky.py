#!/usr/bin/env python3
"""Split the captured sky into sun + sky, and prefilter reflections. usage: sky.py CACHE_DIR OUT_DIR"""
import sys, json, math, numpy as np
from PIL import Image
cache, out = sys.argv[1], sys.argv[2]
h = np.load(cache+'/sky.npy').astype(np.float64); H, W, _ = h.shape; s = json.load(open(cache+'/sky.json'))
# rotate so that the sun sits at u = 0.25 (world azimuth is applied in the shader)
h = np.roll(h, int(round((0.25-s['u'])*W)), axis=1)
el = np.pi/2-(np.arange(H)+.5)/H*np.pi; dw = np.cos(el)*(np.pi/H)*(2*np.pi/W); lum = h@np.array([.2126, .7152, .0722])
ph = ((np.arange(W)+.5)/W-0.25)*2*np.pi; se = math.radians(s['el'])
ca = np.sin(el)[:, None]*math.sin(se)+np.cos(el)[:, None]*math.cos(se)*np.cos(ph)[None]; ang = np.degrees(np.arccos(np.clip(ca, -1, 1)))
sun = np.where((ang < 3.0)[..., None], np.maximum(h-np.percentile(h[(ang > 3) & (ang < 4)], 50, axis=0), 0), 0)
E_sun = (sun*dw[:, None, None]).sum((0, 1)); sk = h-sun
sk = np.minimum(sk, 9.0)
up = el > 0; E_sky = (sk[up]*(dw*np.sin(el))[up][:, None, None]).sum((0, 1))
print('E_sun(normal)', E_sun, 'E_sky(horizontal)', E_sky, 'max sky', sk[up].max((0, 1)))
# visible sky: rows from the zenith to 4 deg below the horizon mirrored
rows = H//2; vis = sk[:rows]; M = 6.0
enc = np.clip(vis/M, 0, 1)**(1/2.6); rng = np.random.default_rng(1)
Image.fromarray(np.clip(enc*255+rng.random(enc.shape), 0, 255).astype(np.uint8)).save(out+'/sky.webp', quality=94, method=6)
# environment with a dusty city lower half
env = sk.copy(); g = np.array([.30, .255, .205])*(E_sky+E_sun*math.sin(se)*.45)/np.pi
hz = sk[rows-6:rows].mean(0); t = np.clip(-el[rows:]/math.radians(12), 0, 1)[:, None, None]; env[rows:] = hz[None]*(1-t)*.6+g*(.4*(1-t)+t)
def down(a, w): f = a.shape[1]//w; return a.reshape(a.shape[0]//f, f, a.shape[1]//f, f, 3).mean((1, 3))
src = down(env, 128); sh, sw = src.shape[:2]
def dirs(hh, ww):
    e = np.pi/2-(np.arange(hh)+.5)/hh*np.pi; p = (np.arange(ww)+.5)/ww*2*np.pi; E, P = np.meshgrid(e, p, indexing='ij')
    return np.stack([np.cos(E)*np.cos(P), np.sin(E), np.cos(E)*np.sin(P)], -1), np.cos(E)
sd, sc = dirs(sh, sw); sd = sd.reshape(-1, 3); sw_ = sc.reshape(-1); sv = src.reshape(-1, 3)
lv = [down(env, 256)]
for i, r in enumerate([.3, .5, .75, 1.0]):
    d, _ = dirs(64 >> i, 128 >> i); d = d.reshape(-1, 3); a = r*r; c = np.clip(d@sd.T, 0, 1)
    hv = np.sqrt((1+c)/2); D = a*a/((hv*hv*(a*a-1)+1)**2); w = D*c*sw_; lv.append(((w@sv)/w.sum(1, keepdims=True)).reshape(64 >> i, 128 >> i, 3))
np.concatenate([np.dstack([l, np.ones(l.shape[:2])]).astype(np.float16).ravel() for l in lv]).tofile(out+'/env.bin')
x, y, z = sd.T; B = np.stack([.282095+0*x, .488603*y, .488603*z, .488603*x, 1.092548*x*y, 1.092548*y*z, .315392*(3*z*z-1), 1.092548*x*z, .546274*(x*x-y*y)])
dwv = sw_*(np.pi/sh)*(2*np.pi/sw); shc = (B*dwv)@sv; A = np.array([np.pi]+[2.094395]*3+[.785398]*5)[:, None]
low = down(env, 32); 
json.dump(dict(el=s['el'], E_sun=E_sun.tolist(), E_sky=E_sky.tolist(), M=M, sh=(shc*A).round(5).tolist(), low=low[:8].round(4).ravel().tolist(), ground=g.tolist()), open(out+'/sky.json', 'w'))
