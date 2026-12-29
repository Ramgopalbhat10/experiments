#!/usr/bin/env python3
"""Pink tabebuia for the leaf atlas: round heads of trumpet flowers on bare twigs, drawn petal by petal, as a third row under the leaves,
and in the fourth whole boughs of the green trees for those further off, so that a leaf stays the size of a leaf.
usage: blossom.py foliage.webp        (2048x1024 in, 2048x2048 out; run again it only redraws its own two rows)"""
import sys, math, random, numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter
random.seed(9); R = np.random.default_rng(9); p = sys.argv[1]; N = 144
def flower(hue):
    """One corolla seen from the front: five frilled lobes, creases between them, a yellow throat."""
    y, x = np.mgrid[0:N, 0:N]; x = (x-N/2)/(N/2); y = (y-N/2)/(N/2); r = np.hypot(x, y); t = np.arctan2(y, x); ph = R.uniform(0, 6.28); w = R.uniform(-1, 1, 5)
    k = (t+ph)*5; lobe = np.abs(np.cos(k/2))**.55; edge = .60+.27*lobe+.022*np.sin(t*17+ph*3)+.016*np.sin(t*29+ph)+.035*sum(w[i]*np.cos((t+ph)*(i+1)) for i in range(3))
    q = r/edge; a = np.clip((1-q)*N*.22, 0, 1); crease = np.exp(-(np.cos(k/2)/.16)**2)*np.clip(q*1.3-.25, 0, 1); vein = .5+.5*np.sin(t*46+np.sin(r*7)*.6)
    c0 = np.array(hue, float); c = np.ones((N, N, 1))*c0*(.80+.34*np.clip(q, 0, 1)**1.5)[..., None]; c += (np.array([255, 236, 246])-c)*(.34*np.clip(q-.72, 0, 1)/.28)[..., None]
    c *= (1-.30*crease-.07*vein*np.clip(q*1.5-.3, 0, 1)*np.clip(1.6-q*1.5, 0, 1))[..., None]; throat = np.exp(-(r/.17)**2); ring = np.exp(-((r-.24)/.10)**2)
    c = c*(1-.42*ring[..., None])+np.array([176, 40, 104])*.42*ring[..., None]*.9; c = c*(1-throat[..., None])+np.array([226, 188, 84])*throat[..., None]
    c *= (1+.10*(-x*.6-y*.8))[..., None]; return Image.fromarray(np.dstack([np.clip(c, 0, 255), a*255]).astype(np.uint8))
HUES = [(232, 128, 178), (238, 146, 192), (224, 112, 166), (243, 166, 204), (216, 100, 156)]
F = [flower(HUES[i % 5]) for i in range(20)]
def head(c, x, y, rad):
    """A dozen or so round the end of a twig, a loose untidy bunch: those behind darker, those at the rim seen from the side."""
    dr = ImageDraw.Draw(c); n = random.randint(9, 17); pts = []; ax, ay = random.uniform(.75, 1.25), random.uniform(.7, 1.1)
    for i in range(n): z = 1-1.75*(i+.5)/n; a = i*2.39996+random.uniform(-.3, .3); s = math.sqrt(max(0, 1-z*z)); j = random.uniform(.55, 1.35); pts.append((z, s*math.cos(a)*ax*j, s*math.sin(a)*ay*j))
    for z, u, v in sorted(pts):
        f = random.choice(F); d = rad*random.uniform(.95, 1.45); wide = max(.42, .5+.5*z); im = f.rotate(random.uniform(0, 360), resample=Image.BICUBIC).resize((max(3, int(d*wide)), max(3, int(d))), Image.LANCZOS).rotate(-math.degrees(math.atan2(v, u)), expand=True, resample=Image.BICUBIC)
        sh = (.62+.38*(z*.5+.5))*(1-.16*v)*random.uniform(.93, 1.06); px = np.asarray(im).astype(np.float32); px[..., :3] *= sh; px[..., 2] = px[..., 2]*(1+.05*(1-sh)); im = Image.fromarray(np.clip(px, 0, 255).astype(np.uint8))
        X, Y = int(x+u*rad*.78-im.width/2), int(y+v*rad*.78-im.height/2)
        if X >= 0 and Y >= 0 and X+im.width <= c.width and Y+im.height <= c.height: c.alpha_composite(im, (X, Y))
    for _ in range(3):   # buds
        a = random.uniform(0, 6.28); bx, by = x+math.cos(a)*rad*1.28, y+math.sin(a)*rad*1.28; dr.line([(x+math.cos(a)*rad*.9, y+math.sin(a)*rad*.9), (bx, by)], fill=(120, 92, 74, 255), width=3); dr.ellipse([bx-6, by-6, bx+6, by+6], fill=(206, 104, 146, 255))
def spray(heads, rad):
    M = 1536; c = Image.new('RGBA', (M, M)); dr = ImageDraw.Draw(c); ends = []
    def twig(x, y, a, L, w):
        q = [(x, y)]
        for _ in range(8): a += random.uniform(-9, 9); x += math.cos(a*math.pi/180)*L/8; y -= math.sin(a*math.pi/180)*L/8; q.append((x, y))
        for i in range(8): dr.line([q[i], q[i+1]], fill=(112, 98, 86, 255), width=max(3, int(w*(1-.5*i/8))))
        return q
    m = twig(M*.5, M*.995, 90, M*.70, 17); ends.append(m[-1])
    for i in range(heads-1):
        t = .22+.70*i/(heads-2); j = min(7, int(t*8)); sd = 1 if i % 2 else -1; q = twig(*m[j], 90-sd*(62-30*t+random.uniform(-10, 10)), M*(.34-.14*t)*random.uniform(.7, 1.15), 9); ends.append(q[-1]); (ends.append(q[random.choice((4, 5, 6))]) if random.random() < .6 else 0)
    for x, y in sorted(ends, key=lambda e: random.random()): e = rad*random.uniform(.55, 1.15); m2 = e*1.75; head(c, min(max(x, m2), M-m2), min(max(y, m2), M-m2), e)
    return c.resize((512, 512), Image.LANCZOS)
def finer(T, n):
    """A bough of the same tree seen from further off: smaller sprays of it set along a branching twig, the lit ones on top."""
    M = 1536; W = 2400; c = Image.new('RGBA', (W, W)); dr = ImageDraw.Draw(c); put = []
    def twig(x, y, a, L, w):
        q = [(x, y)]
        for _ in range(8): a += random.uniform(-8, 8); x += math.cos(a*math.pi/180)*L/8; y -= math.sin(a*math.pi/180)*L/8; q.append((x, y))
        for i in range(8): dr.line([q[i], q[i+1]], fill=(92, 78, 60, 255), width=max(3, int(w*(1-.6*i/8))))
        return q, a
    m, a0 = twig(W*.5, W-4, 90, M*.62, 18); put.append((*m[-1], a0)); put.append((*m[5], a0+25)); put.append((*m[6], a0-28))
    for i in range(n):
        t = .20+.72*i/(n-1); j = min(7, int(t*8)); sd = 1 if i % 2 else -1; q, a = twig(*m[j], 90-sd*(66-34*t+random.uniform(-10, 10)), M*(.34-.17*t)*random.uniform(.85, 1.1), 9); put.append((*q[-1], a)); put.append((*q[4], a+sd*random.uniform(20, 45)))
    random.shuffle(put)
    for k, (x, y, a) in enumerate(put):
        s = random.uniform(.40, .50)*M; im = random.choice(T).resize((int(s), int(s)), Image.LANCZOS); px = np.asarray(im).astype(np.float32); px[..., :3] *= (.66+.42*k/len(put))*np.array([random.uniform(.94, 1.08), 1, random.uniform(.90, 1.05)], np.float32); im = Image.fromarray(np.clip(px, 0, 255).astype(np.uint8))
        b = Image.new('RGBA', (int(s*2), int(s*2))); b.paste(im, (int(s*.5), 0)); b = b.rotate(a-90, resample=Image.BICUBIC); X, Y = int(x-s), int(y-s)     # its stem end sits in the middle, so it turns about that
        lay = Image.new('RGBA', (W, W)); lay.paste(b, (X, Y)); c.alpha_composite(lay)
    x0, y0, x1, _ = c.getbbox(); k = max((W/2-x0)/250, (x1-W/2)/250, (W-y0)/506); o = Image.new('RGBA', (512, 512)); q = c.resize((round(W/k), round(W/k)), Image.LANCZOS); o.paste(q, (256-q.width//2, 512-q.height)); return o
A = Image.open(p).convert('RGBA').crop((0, 0, 2048, 1024)); B = Image.new('RGBA', (2048, 2048)); B.paste(A, (0, 0)); tile = lambda i: A.crop((i % 4*512, i//4*512, i % 4*512+512, i//4*512+512))
for i, (h, r) in enumerate(((13, 104), (12, 116), (15, 96), (14, 108))): B.paste(spray(h, r), (i*512, 1024))
for i, (T, n) in enumerate((((0, 1), 9), ((0, 1), 11), ((4, 5), 9), ((4, 5), 11))): B.paste(finer([tile(j) for j in T], n), (i*512, 1536))
# the colour goes on under the cut-out, so no dark rim shows when it is made smaller
q = np.asarray(B).astype(np.float32).copy(); row = q[1024:]; a = row[..., 3:]/255; col = row[..., :3]*a
for s in (2, 6, 18):
    w = gaussian_filter(a, (s, s, 0)); f = gaussian_filter(col, (s, s, 0))/np.maximum(w, 1e-3); hole = (row[..., 3:] < 8) & (w > .004) & (row[..., :3].sum(2, keepdims=True) < 3); row[..., :3] = np.where(hole, f, row[..., :3])
q[1024:] = row; Image.fromarray(np.clip(q, 0, 255).astype(np.uint8)).save(p, quality=92, method=5, exact=True)
