#!/usr/bin/env python3
"""Pack the scanned props' textures into 512 px layers. usage: ptex.py CACHE OUT"""
import sys, glob, numpy as np, os
from PIL import Image
cache, out = sys.argv[1:3]; os.makedirs(out+'/ptex', exist_ok=True)
L = ['plastic_monobloc_chair_01', 'exterior_aircon_unit', 'cement_bag', 'small_lpg_tank', 'plastic_crate_01', 'planter_pot_clay', 'brass_pot_01', 'plastic_jerrycan', 'old_tyre', 'wooden_bucket_01', 'wooden_ladder', 'utility_box_01', 'cardboard_box_01', 'wicker_basket_01', 'vintage_day_bed']
for i, n in enumerate(L):
    im = [np.asarray(Image.open(f'{cache}/{n}_{k}.jpg').convert('RGB').resize((512, 512), Image.LANCZOS)) for k in ('diff', 'nor', 'arm')]
    Image.fromarray(im[0]).save(f'{out}/ptex/{i:02d}_c.webp', quality=88, method=6)
    Image.fromarray(np.dstack([im[1][..., 0], im[1][..., 1], im[2][..., 1]])).save(f'{out}/ptex/{i:02d}_n.webp', quality=90, method=6)
    print(i, n, 'metal', round(im[2][..., 2].mean()/255, 2), 'rough', round(im[2][..., 1].mean()/255, 2))
