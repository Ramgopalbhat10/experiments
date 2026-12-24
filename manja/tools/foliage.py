#!/usr/bin/env python3
"""Foliage atlas (2048x1024 RGBA) from scanned leaves. usage: foliage.py LEAF_DIR OUT_DIR WORK_DIR DECALS_PNG"""
import sys, math, random, numpy as np
from PIL import Image, ImageFilter, ImageDraw
d, out, work, dec = sys.argv[1:5]; random.seed(4)
def cut(f, box=None, th=24):
    a = np.asarray(Image.open(f'{d}/{f}').convert('RGB')).astype(np.float32); m = np.clip((a.max(-1)-th)/18, 0, 1); im = Image.fromarray(np.dstack([a, m*255]).astype(np.uint8)); return im.crop(box) if box else im
jac = cut('jacaranda_tree_leaves_diff_1k.jpg'); isl = cut('island_tree_02_leaves_diff_1k.jpg')
A = Image.new('RGBA', (2048, 1024))
# 0: neem-like spray, 1: smaller spray (scan is 1024 px)
s0 = jac.crop((160, 20, 1010, 480)); s1 = jac.crop((0, 320, 440, 720))
print(s0.size, s1.size)
def spray(base, n, size, spread, scale):   # cluster several sprays around a twig so that a card reads as a full branch end
    S = 2; c = Image.new('RGBA', (size*S, size*S))
    for i in range(n):
        im = base[i % len(base)]; k = scale*S*random.uniform(.8, 1.1)*size/im.width; im = im.resize((int(im.width*k), int(im.height*k)), Image.LANCZOS)
        a = -90+spread*(i/(n-1)-.5)*2+random.uniform(-9, 9); b = .72+.28*(i/n); px = np.asarray(im).astype(np.float32); px[..., :3] *= b*random.uniform(.92, 1.08); im = Image.fromarray(np.clip(px, 0, 255).astype(np.uint8))
        big = Image.new('RGBA', (im.width*2, im.width*2)); big.paste(im, (im.width, im.width-im.height//2)); big = big.rotate(-a, resample=Image.BICUBIC)
        c.alpha_composite(big.crop((big.width//2-size*S//2, big.height//2-int(size*S*.97), big.width//2+size*S//2, big.height//2+int(size*S*.03)+1)).resize((size*S, size*S)))
    return c.resize((size, size), Image.LANCZOS)
A.paste(spray([s0, s1], 9, 512, 70, .50), (0, 0)); A.paste(spray([s0, s0, s1], 7, 512, 52, .54), (512, 0))
lv = [isl.crop(b) for b in [(15, 10, 160, 420), (165, 10, 345, 420), (525, 10, 690, 385), (15, 640, 160, 1000), (390, 590, 560, 1000)]]
lv = [l.rotate(90, expand=True) for l in lv]   # stem at the right -> point along +x with the stem at the left
lv = [l.transpose(Image.FLIP_LEFT_RIGHT) for l in lv]
A.paste(spray(lv, 17, 512, 96, .40), (0, 512)); A.paste(spray(lv, 12, 512, 80, .46), (512, 512))
# coconut frond: rachis along x, leaflets drawn from a scanned leaf's colour
F = Image.new('RGBA', (2048, 1024)); dr = ImageDraw.Draw(F)
for side in (-1, 1):
    for i in range(74):
        t = i/73; x = 60+t*1880; L = 470*math.sin(math.pi*min(1, .16+t*.86))**.6*random.uniform(.9, 1.05); a = math.radians(66-46*t+random.uniform(-4, 4)); y = 512-26*math.sin(t*3.1)
        ex, ey = x+L*math.cos(a), y+side*L*math.sin(a); w = 11-5*t; g = random.uniform(.8, 1.15); col = tuple(int(v*g) for v in ((92, 108, 44) if random.random() > .13 else (138, 124, 62)))
        mx, my = (x*.55+ex*.45), (y*.55+ey*.45)-6; nx, ny = -math.sin(a)*w, side*math.cos(a)*w
        dr.polygon([(x, y), (mx+nx, my+ny), (ex, ey), (mx-nx, my-ny)], fill=col+(255,)); dr.line([(x, y), (mx, my), (ex, ey)], fill=tuple(int(v*1.35) for v in col)+(255,), width=2)
dr.line([(0, 512)]+[(60+t*1880/40, 512-26*math.sin(t/40*3.1)) for t in range(41)], fill=(150, 140, 78, 255), width=12)
A.paste(F.resize((1024, 512), Image.LANCZOS), (1024, 0))
# potted leaves + grass-like weeds
pot = cut('potted_plant_02_leaves_diff_1k.jpg'); big = pot.crop((20, 0, 440, 640)).rotate(90, expand=True).transpose(Image.FLIP_LEFT_RIGHT)
A.paste(spray([big], 9, 512, 84, .42), (1024, 512))
W = Image.new('RGBA', (1024, 1024)); dr = ImageDraw.Draw(W)
for i in range(130):
    x = random.gauss(512, 90); h = random.uniform(300, 980); b = random.gauss(0, 200); c = random.choice([(120, 118, 58), (92, 112, 50), (160, 142, 84)]); pts = [(x+b*(t/8)**2, 1023-h*(t/8)*(1-.12*(t/8)*abs(b)/200)) for t in range(9)]
    for k in range(8): dr.line([pts[k], pts[k+1]], fill=c+(255,), width=max(2, 9-k))
A.paste(W.resize((512, 512), Image.LANCZOS), (1536, 512))
# bleed colour under transparent texels so mips keep green edges
def bleed(a):
    a = a.astype(np.float32); al = a[..., 3:]/255; rgb = a[..., :3]*al; w = al.copy(); res = a[..., :3].copy(); have = al > .5
    for r in (2, 6, 18, 60):
        f = lambda z, k=1: np.dstack([np.asarray(Image.fromarray((z[..., i]*k).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32)/k for i in range(z.shape[-1])])
        q, s = f(rgb), f(w, 255); est = q/np.maximum(s, 1e-4); m = (~have) & (s > .02); res = np.where(m, est, res); have = have | m
    return np.dstack([res, a[..., 3]]).clip(0, 255).astype(np.uint8)
def save(im, name): 
    b = bleed(np.asarray(im)); Image.fromarray(b).save(f'{out}/{name}.webp', quality=90, method=6, exact=True); return b
save(A, 'foliage'); save(Image.open(dec).convert('RGBA'), 'decals')
bg = Image.new('RGBA', (2048, 1024), (120, 150, 190, 255)); bg.alpha_composite(A); bg.convert('RGB').resize((1024, 512)).save(work+'/fol.jpg')
bg = Image.new('RGBA', (2048, 2048), (150, 140, 130, 255)); bg.alpha_composite(Image.open(dec).convert('RGBA')); bg.convert('RGB').resize((1024, 1024)).save(work+'/dec.jpg')
