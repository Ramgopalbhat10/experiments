#!/usr/bin/env python3
"""Split the captured sky into sun + sky, and prefilter reflections. usage: sky.py CACHE_DIR OUT_DIR"""
import sys, json, math, numpy as np
from PIL import Image
cache, out = sys.argv[1], sys.argv[2]
from scipy.ndimage import map_coordinates
SUN = 12.0; cu, ce = .63922, 5.779        # where the sun stands here, and where it was photographed (u, elevation)
c = np.load(cache+'/clouds.npy').astype(np.float32); Hc, Wc, _ = c.shape; c = np.roll(c, int(round((.25-cu)*Wc)), axis=1)
# the sun and its glare come out of the picture first; ours is added back at its new height
e8 = np.pi/2-(np.arange(Hc)+.5)/Hc*np.pi/2; p8 = ((np.arange(Wc)+.5)/Wc-.25)*2*np.pi
def sep(e, se): return np.degrees(np.arccos(np.clip(np.sin(e)[:, None]*math.sin(se)+np.cos(e)[:, None]*math.cos(se)*np.cos(p8)[None], -1, 1))).astype(np.float32)
a8 = sep(e8, math.radians(ce)); ring = np.median(c[(a8 > 3.6) & (a8 < 4.6)], 0); c = np.minimum(c, ring*(1+np.clip(a8-3, 0, 90)[..., None]*3)); 
def warp(rows, H):                          # target elevation -> photographed elevation
    e = 90-(np.arange(rows)+.5)/H*90; f = SUN/ce; k = np.where(e < SUN, e/f, ce+(e-SUN)*(90-ce)/(90-SUN)); return np.clip((90-k)/90*Hc-.5, 0, Hc-1)
y = warp(Hc, Hc); i = np.floor(y).astype(int); t = (y-i)[:, None, None].astype(np.float32); c = c[i]*(1-t)+c[np.minimum(i+1, Hc-1)]*t
# richer than the camera saw it: deeper blue overhead, gold towards the sun
l = c@np.array([.2126, .7152, .0722], np.float32); c = np.maximum(l[..., None]+(c-l[..., None])*1.45, l[..., None]*.05)
se = math.radians(SUN); a8 = sep(e8, se); gold = np.exp(-(a8/38)**2)[..., None]*np.exp(-np.maximum(np.degrees(e8)-8, 0)/26)[:, None, None]; low = np.exp(-np.degrees(e8)/7.5)[:, None, None]*np.exp(-(a8/110)**2)[..., None]
c = c*(1+gold*np.array([.95, .30, -.34], np.float32))*(1+low*np.array([.75, .24, -.18], np.float32))*(1-.30*np.clip(np.sin(e8)-.25, 0, 1))[:, None, None]
c *= 1.35/np.median(c@np.array([.2126, .7152, .0722], np.float32))*.32; 
far = np.exp(-((np.degrees(e8)-3)/9.0)**2)[:, None, None]*np.clip((a8-60)/70, 0, 1)[..., None]; c = c*(1+far*np.array([.95, .42, .50], np.float32))   # rose light opposite the sun
pk = c.max(-1, keepdims=True); k = np.minimum(1, 5.6/pk); c = c*k; c = c+(5.6-c)*np.clip(1-k, 0, 1)*.75; vis = c
H, W = Hc*2//4, Wc//4; sk = np.concatenate([c.reshape(Hc//4, 4, Wc//4, 4, 3).mean((1, 3)).astype(np.float64)]*1+[np.zeros((H-Hc//4, W, 3))]); sk = np.minimum(sk, 9.0)
s = dict(el=SUN); el = np.pi/2-(np.arange(H)+.5)/H*np.pi; dw = np.cos(el)*(np.pi/H)*(2*np.pi/W); lum = None
E_sun = np.array([1.0, .66, .36])*13.5
up = el > 0; E_sky = (sk[up]*(dw*np.sin(el))[up][:, None, None]).sum((0, 1))
print('E_sun(normal)', E_sun, 'E_sky(horizontal)', E_sky, 'max sky', sk[up].max((0, 1)))
# visible sky: rows from the zenith to 4 deg below the horizon mirrored
rows = H//2; M = 6.0
enc = np.clip(vis/M, 0, 1)**(1/2.6); rng = np.random.default_rng(1)
Image.fromarray(np.clip(enc*255+rng.random(enc.shape), 0, 255).astype(np.uint8)).save(out+'/sky.webp', quality=96, method=4)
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
