#!/usr/bin/env python3
"""Pack prop, figure and vehicle textures into numbered layers: colour (alpha = cut-out) at 1024, normal xy + roughness (alpha = metal, or skin on people) at 512.
People take two layers, clothes then head; there the alpha of the colour is how much of the figure's dye a solid surface takes (1 none, .6 all), and only hair is cut out by it.
usage: ptex.py POLYHAVEN_CACHE RIG_WORK PEOPLE THINGS_WORK GARAGE_WORK LOOSE_WORK OUT STRANDS   (the page of strands from locks.py)"""
import sys, json, os, numpy as np
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
cache, folk, people, things, garage, loose, out, strands = sys.argv[1:9]; os.makedirs(out+'/ptex', exist_ok=True)
L = ['plastic_monobloc_chair_01', 'exterior_aircon_unit', 'cement_bag', 'small_lpg_tank', 'plastic_crate_01', 'planter_pot_clay', 'brass_pot_01', 'plastic_jerrycan', 'old_tyre', 'wooden_bucket_01', 'wooden_ladder', 'utility_box_01', 'cardboard_box_01', 'wicker_basket_01', 'vintage_day_bed']
def put(i, c, n):
    c.save(f'{out}/ptex/{i:02d}_c.webp', quality=86, method=5, exact=True); Image.merge('RGBA', [ch.resize((512, 512), Image.LANCZOS) for ch in n.convert('RGBA').split()]).save(f'{out}/ptex/{i:02d}_n.webp', quality=88, method=5, exact=True)
for i, n in enumerate(L):
    im = [np.asarray(Image.open(f'{cache}/{n}_{k}.jpg').convert('RGB').resize((1024, 1024), Image.LANCZOS)) for k in ('diff', 'nor', 'arm')]; put(i, Image.fromarray(im[0]).convert('RGBA'), Image.fromarray(np.dstack([im[1][..., 0], im[1][..., 1], im[2][..., 1], im[2][..., 2]])))
meta = json.load(open(out+'/folk.json')); pool = ThreadPoolExecutor(4); jobs = []; done = set()
for f in meta['figures']:
    n, i = f['name'], f['layer']
    if f.get('prop') is not None: continue
    if f.get('sheet'):
        if f['sheet'] not in done: done.add(f['sheet']); put(len(L)+i, Image.open(f"{loose}/{f['sheet']}_c.png"), Image.open(f"{loose}/{f['sheet']}_n.png"))
        continue
    two = next((d for d in (people, garage) if os.path.exists(f'{d}/{n}_c0.png')), None)
    if two:
        for q in range(f.get('pages', 1) if two == garage else 2): jobs.append(pool.submit(lambda i=i, n=n, q=q, d=two: put(len(L)+i+q, Image.open(f'{d}/{n}_c{q}.png'), Image.open(f'{d}/{n}_n{q}.png'))))
        continue
    n = 'runner' if n == 'me' else n; d = folk if os.path.exists(f'{folk}/{n}_c.png') else things; nm = np.array(Image.open(f'{d}/{n}_n.png').convert('RGBA'))
    if n == 'runner': nm[..., 3] = np.clip(127-nm[..., 3].astype(int), 0, 127)*2     # painted like a person (half is cloth, more is skin), drawn like a thing (how much of it is metal)
    cm = Image.open(f'{d}/{n}_c.png').convert('RGBA')
    if n == 'runner':     # his jeans: dark indigo, not faded blue
        q = np.array(cm).astype(float)/255; h, w = q.shape[:2]; y, x = np.mgrid[:h, :w]; den = ((x/w > .31) & (x/w < .79) & (y/h < .675) & (q[..., 0] < q[..., 2]*1.05))[..., None]; g = q[..., :3].mean(-1, keepdims=True)
        q[..., :3] = np.where(den, (q[..., :3]*.55+g*.45)*[.50, .56, .74], q[..., :3]); cm = Image.fromarray((q*255+.5).astype(np.uint8), 'RGBA')
    put(len(L)+i, cm, Image.fromarray(nm))
for q in (0, 1): put(len(L)+meta['arms']+q, Image.open(f'{folk}/arm{q}_c.png'), Image.open(f'{folk}/arm{q}_n.png'))
for j in jobs: j.result()
put(len(L)+meta['layers'], Image.open(strands), Image.fromarray(np.full((1024, 1024, 4), (128, 128, 107, 128), np.uint8)))   # all hair, last
for x in os.listdir(out+'/ptex'):
    if x[:2].isdigit() and int(x.split('_')[0]) > len(L)+meta['layers']: os.remove(f'{out}/ptex/{x}')
def mean(i):   # what light picks up from it, for the bake
    a = np.asarray(Image.open(f'{out}/ptex/{i:02d}_c.webp').convert('RGBA').resize((128, 128), Image.BOX)).astype(float)/255; return [round(float(x), 4) for x in np.where(a[..., :3] <= .04045, a[..., :3]/12.92, ((a[..., :3]+.055)/1.055)**2.4).reshape(-1, 3).mean(0)]
json.dump([mean(i) for i in range(len(L)+meta['layers']+1)], open(out+'/ptex/means.json', 'w'))
print(len(L)+meta['layers']+1, 'layers', sum(os.path.getsize(f'{out}/ptex/{x}') for x in os.listdir(out+'/ptex'))/1e6, 'MB')
