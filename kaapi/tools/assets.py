#!/usr/bin/env python3
"""Fetch CC0 scans from Poly Haven and pack them for the game (textures, sky, prop textures).
usage: assets.py CACHE_DIR OUT_DIR"""
import sys, os, json, subprocess, math
import numpy as np
from PIL import Image
os.environ['OPENCV_IO_ENABLE_OPENEXR'] = '1'
cache, out = sys.argv[1], sys.argv[2]
os.makedirs(cache, exist_ok=True); os.makedirs(out+'/tex', exist_ok=True)
def get(u, f):
    p = os.path.join(cache, f)
    if not os.path.exists(p) or os.path.getsize(p) == 0: subprocess.run(['curl', '-sSLf', '--retry', '3', '-m', '180', '-o', p, u], check=True)
    return p
def files(n): return json.load(open(get('https://api.polyhaven.com/files/'+n, n+'.files.json')))
# name, neutralise: divide out the mean colour so that a paint tint can be applied in the shader
TEX = [('painted_plaster_wall', 1), ('beige_wall_001', 1), ('white_rough_plaster', .55), ('concrete_wall_003', .45), ('wall_bricks_plaster', 0),
       ('concrete_wall_008', .7), ('white_plaster_02', .6), ('brushed_concrete_2', .6), ('cracked_concrete_02', .6), ('brick_wall_006', 0),
       ('asbestos_sheet', .5), ('rusty_metal_02', 0), ('green_metal_rust', 1), ('worn_shutter', .8), ('patterned_brick_floor_02', .15),
       ('weathered_planks', .3), ('rough_linen', 1), ('asphalt_02', 0), ('palm_bark', 0), ('blue_plaster_weathered', 0), ('corrugated_iron_02', .3),
       # numbers 21 to 24 belong to plain colour, light, skin and thread: these are 25 and up in src/kit.blood
       ('medieval_blocks_03', .45), ('square_cobblestone', .7), ('worn_plaster_wall', .5), ('damaged_plaster', .25), ('worn_mossy_plasterwall', .6), ('peeling_painted_wall', .85),
       ('grey_plaster_02', .6), ('rough_plaster_broken', .65), ('concrete_pavers_03', .5), ('red_brick_plaster_patch_02', 0), ('cracked_concrete_wall', .5), ('sandstone_blocks_08', .6)]
def tex():
    meta = []
    info = json.load(open(get('https://api.polyhaven.com/assets?t=textures', 'textures.json')))
    for i, (n, neu) in enumerate(TEX):
        d = files(n); im = {}
        for k in ('Diffuse', 'nor_gl', 'arm'): im[k] = Image.open(get(d[k]['1k']['jpg']['url'], f'{n}_{k}.jpg')).convert('RGB').resize((1024, 1024), Image.LANCZOS)
        a = np.asarray(im['Diffuse']).astype(np.float32)/255; lin = a**2.2; m = lin.mean((0, 1))
        if neu: 
            g = lin/m*.5; lin = lin*(1-neu)+g*neu
            a = np.clip(lin, 0, 1)**(1/2.2)
        Image.fromarray((a*255+.5).astype(np.uint8)).save(f'{out}/tex/{i:02d}_c.webp', quality=86, method=6)
        nn = np.asarray(im['nor_gl']); ar = np.asarray(im['arm'])
        # x, y of the normal, roughness; AO goes in alpha-free blue mix: B = rough, and AO multiplies albedo in the shader through its own file
        o = np.dstack([nn[..., 0], nn[..., 1], ar[..., 1]]); Image.fromarray(o).save(f'{out}/tex/{i:02d}_n.webp', quality=90, method=6)
        L = (np.asarray(Image.open(f'{out}/tex/{i:02d}_c.webp')).astype(np.float32)/255)**2.2
        dim = info[n].get('dimensions') or [2000, 2000]
        meta.append(dict(name=n, size=dim[0]/1000, mean=[round(float(x), 4) for x in L.mean((0, 1))], rough=round(float(ar[..., 1].mean()/255), 3)))
        print(i, n, meta[-1])
    json.dump(meta, open(out+'/tex/meta.json', 'w'), indent=0)
def readhdr(p):
    b = open(p, 'rb').read(); i = b.index(b'\n\n')+2; j = b.index(b'\n', i); w = b[i:j].split(); H, W = int(w[1]), int(w[3]); d = np.frombuffer(b, np.uint8, offset=j+1); o = 0
    img = np.zeros((H, W, 4), np.uint8)
    for y in range(H):
        assert d[o] == 2 and d[o+1] == 2; o += 4
        for c in range(4):
            x = 0; row = img[y, :, c]
            while x < W:
                n = int(d[o]); o += 1
                if n > 128: row[x:x+n-128] = d[o]; o += 1; x += n-128
                else: row[x:x+n] = d[o:o+n]; o += n; x += n
    return img[..., :3].astype(np.float32)*np.ldexp(1.0, img[..., 3].astype(int)-136)[..., None].astype(np.float32)
def sky(n='qwantani_late_afternoon_puresky'):
    d = files(n); h = readhdr(get(d['hdri']['4k']['hdr']['url'], n+'_4k.hdr')); H, W, _ = h.shape
    lum = h@np.array([.2126, .7152, .0722], np.float32); y, x = np.unravel_index(lum.argmax(), lum.shape)
    el = 90-(y+.5)/H*180; az = (x+.5)/W*360
    print('sky', h.shape, 'sun el', el, 'u', az/360, 'max', lum.max(), 'median', np.median(lum[:H//2]))
    np.save(cache+'/sky.npy', h); json.dump(dict(el=float(el), u=float(az/360)), open(cache+'/sky.json', 'w'))
if len(sys.argv) < 4 or 'tex' in sys.argv[3]: tex()
if len(sys.argv) < 4 or 'sky' in sys.argv[3]: sky()
