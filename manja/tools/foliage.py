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
def main_part(im):   # keep the spray itself, drop scraps of its neighbours on the scan
    from scipy import ndimage as nd
    a = np.asarray(im).copy(); l, n = nd.label(nd.binary_dilation(a[..., 3] > 90, iterations=2)); k = 1+np.argmax(nd.sum(np.ones(l.shape), l, range(1, n+1))); a[..., 3] = np.where(l == k, a[..., 3], 0)
    p = a[..., :3].astype(np.float32); g = p.mean(-1, keepdims=True); a[..., :3] = np.clip((g*.3+p*.7)*np.array([.86, 1.02, .80]), 0, 255); return Image.fromarray(a)
s0, s1 = main_part(s0), main_part(s1)
def leafs(im, k, jitter=.12):   # one leaf or compound leaf with its own shade
    im = im.resize((max(2, int(im.width*k)), max(2, int(im.height*k))), Image.LANCZOS); px = np.asarray(im).astype(np.float32); px[..., :3] *= random.uniform(1-jitter, 1+jitter)*np.array([random.uniform(.94, 1.08), 1, random.uniform(.9, 1.05)]); return Image.fromarray(np.clip(px, 0, 255).astype(np.uint8))
def put(c, im, x, y, ang, shade):   # im's stem is at its left middle; ang in degrees, 0 = right, 90 = up
    if shade != 1: px = np.asarray(im).astype(np.float32); px[..., :3] *= shade; im = Image.fromarray(np.clip(px, 0, 255).astype(np.uint8))
    n = im.width*2+4; big = Image.new('RGBA', (n, n)); big.paste(im, (n//2, n//2-im.height//2)); big = big.rotate(ang, resample=Image.BICUBIC)
    x0, y0 = int(x-n//2), int(y-n//2); bx = (max(0, -x0), max(0, -y0), min(n, c.width-x0), min(n, c.height-y0))
    if bx[2] > bx[0] and bx[3] > bx[1]: c.alpha_composite(big.crop(bx), (x0+bx[0], y0+bx[1]))
def branch(base, size, twigs, leaves, length, spread, droop=0.):
    """A branch end about a metre long: a stem, side twigs, and small leaves set along every twig, back ones darker."""
    S = 2; N = size*S; c = Image.new('RGBA', (N, N)); dr = ImageDraw.Draw(c); items = []
    def walk(x, y, a, L, w, depth):
        pts = [(x, y)]; n = 9
        for i in range(n): a += random.uniform(-5, 5)-droop*(1 if math.cos(math.radians(a)) > 0 else -1); x += math.cos(math.radians(a))*L/n; y -= math.sin(math.radians(a))*L/n; pts.append((x, y))
        items.append((depth, 'stem', pts, w)); return pts, a
    pts, a = walk(N*.5, N*.995, 90, N*.74, 9, 0)
    tw = [(pts, 90)]
    for i in range(twigs):
        t = .16+.80*i/twigs; j = min(8, int(t*9)); px, py = pts[j]; sd = 1 if i % 2 else -1; an = 90-sd*(spread-26*t+random.uniform(-9, 9)); q, _ = walk(px, py, an, N*(.44-.22*t)*random.uniform(.88, 1.1), 5, 1); tw.append((q, an))
    for q, an in tw:
        m = leaves
        for i in range(m):
            t = .22+.78*i/(m-1); f = t*9; j = min(8, int(f)); x = q[j][0]+(q[j+1][0]-q[j][0])*(f-j); y = q[j][1]+(q[j+1][1]-q[j][1])*(f-j); d = math.degrees(math.atan2(-(q[j+1][1]-q[j][1]), q[j+1][0]-q[j][0])); sd = 1 if i % 2 else -1
            an2 = d+sd*random.uniform(28, 66)*(1-.75*(i == m-1)); L = length*N*random.uniform(.72, 1.1); ex, ey = x+math.cos(math.radians(an2))*L, y-math.sin(math.radians(an2))*L
            if not (3 < ex < N-3 and 3 < ey < N-3): continue
            im = random.choice(base); items.append((2+random.random(), 'leaf', im, L/im.width, x, y, an2))
    for it in sorted(items, key=lambda z: z[0]):
        if it[1] == 'stem': dr.line(it[2], fill=(104, 88, 62, 255), width=it[3], joint='curve')
        else: put(c, leafs(it[2], it[3]), it[4], it[5], it[6], .60+.44*(it[0]-2)); dr = ImageDraw.Draw(c)
    return c.resize((size, size), Image.LANCZOS)
def spray(base, n, size, spread, scale):   # leaves fanned from one point, for pots
    c = Image.new('RGBA', (size, size))
    for i in range(n): im = base[i % len(base)]; put(c, leafs(im, scale*size/im.width*random.uniform(.8, 1.1)), size/2, size*.97, 90-spread*(i/(n-1)-.5)*2+random.uniform(-9, 9), .72+.28*i/n)
    return c
# neem: pinnate leaves along twigs. broad: peepal/mango-like single leaves
A.paste(branch([s0, s0, s1], 512, 9, 6, .25, 58, .5), (0, 0)); A.paste(branch([s0, s1, s0], 512, 7, 7, .27, 50, .8), (512, 0))
lv = [isl.crop(b) for b in [(15, 10, 160, 420), (165, 10, 345, 420), (525, 10, 690, 385), (15, 640, 160, 1000), (390, 590, 560, 1000)]]
lv = [l.rotate(90, expand=True) for l in lv]   # stem at the right -> point along +x with the stem at the left
lv = [l.transpose(Image.FLIP_LEFT_RIGHT) for l in lv]
def tone(im):   # the scanned magnolia is olive; street mango and peepal are a cooler, deeper green
    p = np.asarray(im).astype(np.float32); l = p[..., :3].mean(-1, keepdims=True); p[..., :3] = (l*.45+p[..., :3]*.55)*np.array([.80, 1.06, .72]); return Image.fromarray(np.clip(p, 0, 255).astype(np.uint8))
lv = [tone(l) for l in lv]
A.paste(branch(lv, 512, 11, 9, .135, 60, .6), (0, 512)); A.paste(branch(lv, 512, 9, 9, .15, 52, 1.2), (512, 512))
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
save(A, 'foliage')
if dec == '-': sys.exit()
save(Image.open(dec).convert('RGBA'), 'decals')
bg = Image.new('RGBA', (2048, 1024), (120, 150, 190, 255)); bg.alpha_composite(A); bg.convert('RGB').resize((1024, 512)).save(work+'/fol.jpg')
bg = Image.new('RGBA', (2048, 2048), (150, 140, 130, 255)); bg.alpha_composite(Image.open(dec).convert('RGBA')); bg.convert('RGB').resize((1024, 1024)).save(work+'/dec.jpg')
