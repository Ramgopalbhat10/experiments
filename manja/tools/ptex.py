#!/usr/bin/env python3
"""Pack prop, figure and vehicle textures into numbered layers: colour (alpha = cut-out) at 1024, normal xy + roughness (alpha = metal, or skin on people) at 512.
usage: ptex.py POLYHAVEN_CACHE FOLK_WORK THINGS_WORK OUT"""
import sys, json, os, colorsys, numpy as np
from PIL import Image
cache, folk, things, out = sys.argv[1:5]; os.makedirs(out+'/ptex', exist_ok=True)
L = ['plastic_monobloc_chair_01', 'exterior_aircon_unit', 'cement_bag', 'small_lpg_tank', 'plastic_crate_01', 'planter_pot_clay', 'brass_pot_01', 'plastic_jerrycan', 'old_tyre', 'wooden_bucket_01', 'wooden_ladder', 'utility_box_01', 'cardboard_box_01', 'wicker_basket_01', 'vintage_day_bed']
def put(i, c, n):
    c.save(f'{out}/ptex/{i:02d}_c.webp', quality=86, method=5, exact=True); Image.merge('RGBA', [ch.resize((512, 512), Image.LANCZOS) for ch in n.convert('RGBA').split()]).save(f'{out}/ptex/{i:02d}_n.webp', quality=88, method=5, exact=True)
for i, n in enumerate(L):
    im = [np.asarray(Image.open(f'{cache}/{n}_{k}.jpg').convert('RGB').resize((1024, 1024), Image.LANCZOS)) for k in ('diff', 'nor', 'arm')]; put(i, Image.fromarray(im[0]).convert('RGBA'), Image.fromarray(np.dstack([im[1][..., 0], im[1][..., 1], im[2][..., 1], im[2][..., 2]])))
def repaint(c, sel, to):   # swap the paint, keep its shading and wear
    a = np.asarray(c).astype(np.float32)/255; rgb = a[..., :3]; mx, mn = rgb.max(-1), rgb.min(-1); m = np.clip((sel(rgb)-.10)/.12, 0, 1)[..., None]; v = mx[..., None]*np.array(to, np.float32); return Image.fromarray((np.dstack([rgb*(1-m)+v*m, a[..., 3:]])*255).clip(0, 255).astype(np.uint8))
blue = lambda c: c[..., 2]-c[..., 0]; red = lambda c: c[..., 0]-np.maximum(c[..., 1], c[..., 2]); green = lambda c: np.full(c.shape[:2], 1.)*(c.max(-1) < .5)*(c[..., 1] >= c[..., 0])*(np.ptp(c, axis=-1) > .012)
ALIAS = dict(me=('runner', None, None), bike_red=('bike', blue, (1.05, .10, .08)), bike_black=('bike', blue, (.13, .13, .14)), scooter_grey=('scooter', red, (.72, .74, .74)), car_white=('ambassador', green, (4.9, 4.75, 4.4)))
for i, f in enumerate(json.load(open(out+'/folk.json'))['figures']):
    n = f['name']; b, sel, to = ALIAS.get(n, (n, None, None)); d = folk if os.path.exists(f'{folk}/{b}_c.png') else things; c = Image.open(f'{d}/{b}_c.png'); g = Image.open(f'{d}/{b}_n.png').convert('RGBA')
    if b == 'ambassador':   # coach paint, not bare metal; only bright trim stays chrome; glazing is smooth
        w, h = g.size; a = np.asarray(g).copy(); col = np.asarray(c.convert('RGB').resize((w, h))).astype(float); trim = (col.min(-1) > 60) & (np.ptp(col, -1) < 12); a[..., 3] = np.where(trim, a[..., 3], a[..., 3]*.06); gl = (col.max(-1) < 4) & (a[..., 2] > 250); a[..., 2] = np.where(gl, 24, a[..., 2]); g = Image.fromarray(a)
    if b in ('m_shirt', 'm_polo', 'm_tee'):   # these trousers were photographed black: lift the cloth to a neutral grey so that a colour can be laid over it
        from PIL import ImageDraw
        j = json.load(open(f'{folk}/{b}.json')); V = np.fromfile(f'{folk}/{b}.v', 'f4').reshape(-1, 12); F = np.fromfile(f'{folk}/{b}.f', 'u4').reshape(-1, 3); w, h = c.size; m = Image.new('L', c.size, 0); dr = ImageDraw.Draw(m)
        for p in j['parts']:
            if p['tint'] == 2:
                for t in V[F[p['f0']:p['f0']+p['nf']]][:, :, 6:8]: dr.polygon([(float(u % 1)*w, float(v)*h) for u, v in t], fill=255, outline=255)
        from PIL import ImageFilter
        k = np.asarray(m.filter(ImageFilter.MaxFilter(7))) > 0; a = np.asarray(c.convert('RGBA')).copy(); g_ = a[..., :3].astype(float).mean(-1); mean = g_[np.asarray(m) > 0].mean(); q = np.clip((g_/mean)**.8*178, 40, 250); a[k, :3] = q[k][:, None]; c = Image.fromarray(a); print(b, 'trousers mean', mean.round())
    if b == 'auto': sel, to = blue, (.10, .115, .12)   # the windscreen came painted sky blue
    put(len(L)+i, repaint(c, sel, to) if sel else c, g)
for q in (0, 1): i += 1; put(len(L)+i, Image.open(f'{folk}/arm{q}_c.png'), Image.open(f'{folk}/arm{q}_n.png'))
print(len(L)+i+1, 'layers', sum(os.path.getsize(f'{out}/ptex/{x}') for x in os.listdir(out+'/ptex'))/1e6, 'MB')
