#!/usr/bin/env python3
"""Pack prop, figure and vehicle textures into numbered layers: colour (alpha = cut-out) at 1024, normal xy + roughness (alpha = metal, or skin on people) at 512.
People take two layers, clothes then head; there the alpha of the colour is how much of the figure's dye a solid surface takes (1 none, .6 all), and only hair is cut out by it.
usage: ptex.py POLYHAVEN_CACHE RIG_WORK PEOPLE THINGS_WORK OUT"""
import sys, json, os, colorsys, numpy as np
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
cache, folk, people, things, out = sys.argv[1:6]; os.makedirs(out+'/ptex', exist_ok=True)
L = ['plastic_monobloc_chair_01', 'exterior_aircon_unit', 'cement_bag', 'small_lpg_tank', 'plastic_crate_01', 'planter_pot_clay', 'brass_pot_01', 'plastic_jerrycan', 'old_tyre', 'wooden_bucket_01', 'wooden_ladder', 'utility_box_01', 'cardboard_box_01', 'wicker_basket_01', 'vintage_day_bed']
def put(i, c, n):
    c.save(f'{out}/ptex/{i:02d}_c.webp', quality=86, method=5, exact=True); Image.merge('RGBA', [ch.resize((512, 512), Image.LANCZOS) for ch in n.convert('RGBA').split()]).save(f'{out}/ptex/{i:02d}_n.webp', quality=88, method=5, exact=True)
for i, n in enumerate(L):
    im = [np.asarray(Image.open(f'{cache}/{n}_{k}.jpg').convert('RGB').resize((1024, 1024), Image.LANCZOS)) for k in ('diff', 'nor', 'arm')]; put(i, Image.fromarray(im[0]).convert('RGBA'), Image.fromarray(np.dstack([im[1][..., 0], im[1][..., 1], im[2][..., 1], im[2][..., 2]])))
def repaint(c, sel, to):   # swap the paint, keep its shading and wear
    a = np.asarray(c).astype(np.float32)/255; rgb = a[..., :3]; mx, mn = rgb.max(-1), rgb.min(-1); m = np.clip((sel(rgb)-.10)/.12, 0, 1)[..., None]; v = mx[..., None]*np.array(to, np.float32); return Image.fromarray((np.dstack([rgb*(1-m)+v*m, a[..., 3:]])*255).clip(0, 255).astype(np.uint8))
blue = lambda c: c[..., 2]-c[..., 0]; red = lambda c: c[..., 0]-np.maximum(c[..., 1], c[..., 2]); green = lambda c: np.full(c.shape[:2], 1.)*(c.max(-1) < .5)*(c[..., 1] >= c[..., 0])*(np.ptp(c, axis=-1) > .012)
ALIAS = dict(me=('runner', None, None), bike_red=('bike', blue, (1.05, .10, .08)), bike_black=('bike', blue, (.13, .13, .14)), scooter_grey=('scooter', red, (.72, .74, .74)), car_white=('ambassador', green, (4.9, 4.75, 4.4)))
meta = json.load(open(out+'/folk.json')); pool = ThreadPoolExecutor(4); jobs = []
for f in meta['figures']:
    n, i = f['name'], f['layer']
    if os.path.exists(f'{people}/{n}_c0.png'):
        for q in (0, 1): jobs.append(pool.submit(lambda i=i, n=n, q=q: put(len(L)+i+q, Image.open(f'{people}/{n}_c{q}.png'), Image.open(f'{people}/{n}_n{q}.png'))))
        continue
    b, sel, to = ALIAS.get(n, (n, None, None)); d = folk if os.path.exists(f'{folk}/{b}_c.png') else things; c = Image.open(f'{d}/{b}_c.png'); g = Image.open(f'{d}/{b}_n.png').convert('RGBA')
    if b == 'ambassador':   # coach paint, not bare metal; only bright trim stays chrome; glazing is smooth
        w, h = g.size; a = np.asarray(g).copy(); col = np.asarray(c.convert('RGB').resize((w, h))).astype(float); trim = (col.min(-1) > 60) & (np.ptp(col, -1) < 12); a[..., 3] = np.where(trim, a[..., 3], a[..., 3]*.06); gl = (col.max(-1) < 4) & (a[..., 2] > 250); a[..., 2] = np.where(gl, 24, a[..., 2]); g = Image.fromarray(a)
    if b == 'auto': sel, to = blue, (.10, .115, .12)   # the windscreen came painted sky blue
    put(len(L)+i, repaint(c, sel, to) if sel else c, g)
for q in (0, 1): put(len(L)+meta['arms']+q, Image.open(f'{folk}/arm{q}_c.png'), Image.open(f'{folk}/arm{q}_n.png'))
for j in jobs: j.result()
for x in os.listdir(out+'/ptex'):
    if x[:2].isdigit() and int(x[:2]) >= len(L)+meta['layers']: os.remove(f'{out}/ptex/{x}')
def mean(i):   # what light picks up from it, for the bake
    a = np.asarray(Image.open(f'{out}/ptex/{i:02d}_c.webp').convert('RGBA').resize((128, 128), Image.BOX)).astype(float)/255; return [round(float(x), 4) for x in np.where(a[..., :3] <= .04045, a[..., :3]/12.92, ((a[..., :3]+.055)/1.055)**2.4).reshape(-1, 3).mean(0)]
json.dump([mean(i) for i in range(len(L)+meta['layers'])], open(out+'/ptex/means.json', 'w'))
print(len(L)+meta['layers'], 'layers', sum(os.path.getsize(f'{out}/ptex/{x}') for x in os.listdir(out+'/ptex'))/1e6, 'MB')
