#!/usr/bin/env python3
"""The evening before the blossom shower, from Poly Haven's belfast_sunset_puresky (CC0): sun and sky apart, the cloud drawn together over the north and east, and reflections prefiltered.
usage: sky.py PICTURE.hdr OUT_DIR"""
import sys, os, json, math, numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from hdr import read
from scipy.ndimage import gaussian_filter, zoom
src_, out = sys.argv[1], sys.argv[2]
SUN, AZ = 7.0, 279.0; cu, ce = .39514, 2.07        # where the sun stands here (elevation, bearing), and where it was photographed (u once turned about, elevation)
c = read(src_); c = c[:c.shape[0]//2, ::-1]; c = zoom(c, (2, 2, 1), order=1) if c.shape[1] < 8000 else c; Hc, Wc, _ = c.shape; c = np.roll(c, int(round((.25-cu)*Wc)), axis=1)   # turned left for right: the bank of cloud belongs north of the sun
# the sun and its glare come out of the picture first; ours is added back at its new height
e8 = np.pi/2-(np.arange(Hc)+.5)/Hc*np.pi/2; p8 = ((np.arange(Wc)+.5)/Wc-.25)*2*np.pi
def sep(e, se): return np.degrees(np.arccos(np.clip(np.sin(e)[:, None]*math.sin(se)+np.cos(e)[:, None]*math.cos(se)*np.cos(p8)[None], -1, 1))).astype(np.float32)
a8 = sep(e8, math.radians(ce)); ring = np.median(c[(a8 > 3.6) & (a8 < 4.6)], 0); c = np.minimum(c, ring*(1+np.clip(a8-3, 0, 90)[..., None]*3)); 
def warp(rows, H):                          # target elevation -> photographed elevation
    e = 90-(np.arange(rows)+.5)/H*90; f = SUN/ce; k = np.where(e < SUN, e/f, ce+(e-SUN)*(90-ce)/(90-SUN)); return np.clip((90-k)/90*Hc-.5, 0, Hc-1)
y = warp(Hc, Hc); i = np.floor(y).astype(int); t = (y-i)[:, None, None].astype(np.float32); c = c[i]*(1-t)+c[np.minimum(i+1, Hc-1)]*t
soft = gaussian_filter(c, (0, 70, 0), mode='wrap'); k = np.clip((SUN*1.1-np.degrees(e8))/(SUN*.7), 0, 1)[:, None, None]; c = c*(1-k*.92)+soft*(k*.92)   # the last few degrees were drawn out of very few rows: haze
# the storm: clouds with more in them, slate where they are thick, a dark shelf from the north round to the east with rain hanging under it
LUM = np.array([.2126, .7152, .0722], np.float32); E8 = np.degrees(e8)[:, None]; se = math.radians(SUN); a8 = sep(e8, se); turn = np.degrees(np.arctan2(np.sin(p8), np.cos(p8)))[None]   # how far round from the sun, to its right
c = np.maximum(c, 1e-4); l = c@LUM; c *= 1/np.median(l); l = c@LUM; wide = np.stack([gaussian_filter(l, (90, 220), mode=('nearest', 'wrap'))]*1)[0]
on_ = (turn+90)%360-90; bank = np.clip((on_+20)/55, 0, 1)*np.clip((255-on_)/70, 0, 1); bank = bank*bank*(3-2*bank); over = .35+.65*np.exp(-np.maximum(E8-30, 0)/34)
k_ = l/np.maximum(wide, .05); l2 = wide*np.power(np.maximum(k_, .05), 1+1.15*np.clip(a8/40, .15, 1)); l2 = l2*(1-.50*bank*over)*(1-.22*np.clip(a8/120, 0, 1)); c *= (l2/np.maximum(l, 1e-4))[..., None]
l = c@LUM; g = np.clip(a8/70, 0, 1)[..., None]; c = l[..., None]+(c-l[..., None])*(1.25-.35*g); c *= 1+g*(np.array([.84, .97, 1.20], np.float32)-1)
rng0 = np.random.default_rng(5); veil = gaussian_filter(rng0.random((1, Wc)).astype(np.float32), (0, 60), mode='wrap')[0]; veil = (veil-veil.min())/np.ptp(veil); fine = gaussian_filter(rng0.random((1, Wc)).astype(np.float32), (0, 9), mode='wrap')[0]; fine = (fine-fine.mean())/fine.std()
slant = ((np.arange(Wc)[None]+(E8*9)).astype(int)) % Wc; curtain = np.clip(veil[slant]*1.5-.35, 0, 1)*(1+.10*fine[slant])*bank*np.exp(-np.maximum(E8-1, 0)/9.5)   # rain falling out of it, leaning a little
rainc = np.array([.30, .36, .46], np.float32)*np.median(c@LUM)*1.5; c = c*(1-.80*curtain[..., None])+rainc*(.80*curtain[..., None])
gold = np.exp(-(a8/44)**2)[..., None]*np.exp(-np.maximum(E8-6, 0)/20)[..., None]; low = np.exp(-E8/6.0)[..., None]*np.exp(-(a8/75)**2)[..., None]
c = c*(1+gold*np.array([.80, .12, -.42], np.float32))*(1+low*np.array([.70, .16, -.30], np.float32))
# the sun goes in under the edge of the cloud: all round, the lowest strip of sky is lit peach and rose, and the ragged undersides catch it
lit = np.exp(-(np.maximum(E8-3, 0)/9.0)**1.4); belly = np.clip((k_-1.0)*1.6, 0, 1)*np.exp(-np.maximum(E8-6, 0)/26)*(1-.45*np.clip(a8/150, 0, 1)); rose = np.clip((a8-50)/90, 0, 1)[..., None]
warm = np.array([1.55, 1.02, .66], np.float32)*(1-rose)+np.array([1.30, .98, .92], np.float32)*rose
c = c*(1+(lit*.75+belly*.85)[..., None]*(warm*1.35-1))
c *= .40/np.median(c@LUM)
pk = c.max(-1, keepdims=True); k = np.minimum(1, 5.6/pk); c = c*k; c = c+(5.6-c)*np.clip(1-k, 0, 1)*.75; vis = c
H, W = Hc*2//4, Wc//4; sk = np.concatenate([c.reshape(Hc//4, 4, Wc//4, 4, 3).mean((1, 3)).astype(np.float64)]*1+[np.zeros((H-Hc//4, W, 3))]); sk = np.minimum(sk, 9.0)
s = dict(el=SUN); el = np.pi/2-(np.arange(H)+.5)/H*np.pi; dw = np.cos(el)*(np.pi/H)*(2*np.pi/W); lum = None
E_sun = np.array([1.0, .60, .275])*12.5
up = el > 0; E_sky = (sk[up]*(dw*np.sin(el))[up][:, None, None]).sum((0, 1))
print('E_sun(normal)', E_sun, 'E_sky(horizontal)', E_sky, 'max sky', sk[up].max((0, 1)))
# visible sky: rows from the zenith to 4 deg below the horizon mirrored
rows = H//2; M = 6.0
enc = np.clip(vis/M, 0, 1)**(1/2.6); rng = np.random.default_rng(1)
Image.fromarray(np.clip(enc*255+rng.random(enc.shape), 0, 255).astype(np.uint8)).save(out+'/sky.webp', quality=96, method=4)
# environment with a dusty city lower half
env = sk.copy(); g = np.array([.27, .245, .215])*(E_sky+E_sun*math.sin(se)*.45)/np.pi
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
json.dump(dict(el=s['el'], az=360-AZ, E_sun=E_sun.tolist(), E_sky=E_sky.tolist(), M=M, sh=(shc*A).round(5).tolist(), low=low[:8].round(4).ravel().tolist(), ground=g.tolist()), open(out+'/sky.json', 'w'))
