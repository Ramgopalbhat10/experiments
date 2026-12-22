#!/usr/bin/env python3
"""Textures for the old-growth forest (src/world/oldgrowth.js), from Poly Haven scans (CC0).

    python3 tools/assets/build_forest.py

Downloads what it needs into tools/.cache/polyhaven/_forest and writes to assets/tex:
  herbs_c.webp + herbs.json   cut-out fern fronds, sorrel, broad leaves and moss sprigs
  moss_c/_n.webp              a seamless carpet laid from thousands of those sprigs
  firbark_*, cedarbark_*      furrowed bark, colour (cracks darkened) and normal
"""
import json
import os
import urllib.request

import numpy as np
from PIL import Image
from scipy import ndimage as nd

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, '..', '.cache', 'polyhaven', '_forest')
OUT = os.path.join(HERE, '..', '..', 'assets', 'tex')
UA = {'User-Agent': 'asset-build/1.0'}


def fetch(asset, kind, res='2k'):
    p = os.path.join(CACHE, f'{asset}_{kind}_{res}')
    if not os.path.exists(p):
        os.makedirs(CACHE, exist_ok=True)
        get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=120).read()
        f = json.loads(get(f'https://api.polyhaven.com/files/{asset}'))[kind][res]
        open(p, 'wb').write(get((f.get('jpg') or f['png'])['url'] if kind != 'Alpha' else f['png']['url']))
    return Image.open(p)


def cutout(asset):
    c = np.asarray(fetch(asset, 'Diffuse').convert('RGB'))
    a = fetch(asset, 'Alpha')
    a = np.asarray(a).astype(np.float32)
    return c, (a / a.max() * 255).astype(np.uint8)


def piece(c, a, box, turn=0):
    """The largest connected leaf in a box, trimmed, its colour bled outward under the edge."""
    x, y, w, h = box
    c, a = c[y:y + h, x:x + w], a[y:y + h, x:x + w].copy()
    L, n = nd.label(a > 100)
    k = 1 + np.argmax(nd.sum(a > 100, L, range(1, n + 1)))
    a[~nd.binary_dilation(L == k, iterations=2)] = 0
    ys, xs = np.where(a > 100)
    s = np.s_[max(ys.min() - 3, 0):ys.max() + 4, max(xs.min() - 3, 0):xs.max() + 4]
    c, a = c[s], a[s]
    i = nd.distance_transform_edt(a < 200, return_distances=False, return_indices=True)
    return Image.fromarray(np.dstack([c[i[0], i[1]], a])).rotate(turn, expand=True)


def save(img, name, q=88):
    p = os.path.join(OUT, name + '.webp')
    img.save(p, 'WEBP', quality=q, method=6)
    print(name, img.size, os.path.getsize(p) // 1024, 'kB')


def atlas():
    W, H = 2048, 1024
    A, rects = Image.new('RGBA', (W, H), (52, 74, 28, 0)), []

    def put(name, im, x, y, w, h):
        k = min((w - 8) / im.width, (h - 8) / im.height)
        im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
        px, py = x + (w - im.width) // 2, y + h - 4 - im.height
        # bleed the leaf's own colour a few pixels past its edge, for the mip chain
        cell = np.zeros((h, w, 4), np.uint8)
        cell[py - y:py - y + im.height, px - x:px - x + im.width] = np.asarray(im)
        i = nd.distance_transform_edt(cell[..., 3] < 128, return_distances=False, return_indices=True)
        cell[..., :3] = cell[i[0], i[1], :3]
        A.paste(Image.fromarray(cell), (x, y))
        rects.append({'card': name, 'uv': [px / W, 1 - (py + im.height) / H, im.width / W, im.height / H], 'size': [im.width, im.height]})

    c, a = cutout('fern_02')
    for i, b in enumerate([(145, 212, 355, 1754), (631, 35, 315, 1551), (1451, 200, 286, 1647), (1086, 35, 271, 990), (1022, 1023, 276, 972)]):
        put(f'frond{i}', piece(c, a, b), i * 190, 0, 190, H)
    c = np.asarray(fetch('shrub_sorrel_01', 'Diffuse').convert('RGB'))
    a = np.asarray(fetch('shrub_sorrel_01', 'Alpha').convert('L')) if False else sorrel_mask(c)
    for i, b in enumerate([(0, 0, 812, 770), (917, 10, 868, 810), (28, 860, 860, 800)]):
        put(f'sorrel{i}', piece(c, a, b), 950 + i * 360, 0, 360, 340)
    c, a = cutout('weed_plant_02')
    for i, (b, t) in enumerate([((464, 3, 940, 598), -90), ((1520, 330, 519, 720), 0), ((278, 985, 1300, 560), -90), ((677, 1546, 1200, 502), -90), ((9, 200, 520, 1000), 180)]):
        put(f'leaf{i}', piece(c, a, b, t), 950 + i * 215, 340, 215, 340)
    c, a = cutout('moss_01')
    sprigs = []
    for i, b in enumerate([(1291, 298, 340, 683), (103, 1240, 342, 522), (965, 1241, 310, 608), (1433, 1276, 360, 562), (526, 1287, 353, 567), (84, 141, 282, 415)]):
        p = piece(c, a, b)
        sprigs.append(p)
        put(f'moss{i}', p, 950 + i * 180, 680, 180, 340)
    save(A, 'herbs_c', 90)
    json.dump(rects, open(os.path.join(OUT, 'herbs.json'), 'w'))
    return sprigs


def sorrel_mask(c):
    """The sorrel scan has no alpha map: its mesh is cut to the leaf, so rasterise its UVs."""
    from PIL import ImageDraw
    p = os.path.join(CACHE, 'sorrel')
    get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=120).read()
    if not os.path.exists(p + '.gltf'):
        f = json.loads(get('https://api.polyhaven.com/files/shrub_sorrel_01'))['gltf']['1k']['gltf']
        open(p + '.bin', 'wb').write(get(next(v['url'] for k, v in f['include'].items() if k.endswith('.bin'))))
        open(p + '.gltf', 'wb').write(get(f['url']))
    g, b = json.load(open(p + '.gltf')), open(p + '.bin', 'rb').read()

    def acc(i):
        A = g['accessors'][i]
        V = g['bufferViews'][A['bufferView']]
        n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[A['type']]
        return np.frombuffer(b, {5126: '<f4', 5123: '<u2', 5125: '<u4'}[A['componentType']], A['count'] * n, V.get('byteOffset', 0) + A.get('byteOffset', 0)).reshape(-1, n)
    N = c.shape[0]
    im = Image.new('L', (N, N))
    d = ImageDraw.Draw(im)
    for m in g['meshes']:
        for q in m['primitives']:
            uv = acc(q['attributes']['TEXCOORD_0']) * N
            for t in acc(q['indices']).reshape(-1, 3):
                d.polygon([tuple(uv[k]) for k in t], fill=255)
    # round the low-polygon outline
    return ((nd.gaussian_filter(np.asarray(im).astype(np.float32), 9) > 128) * 255).astype(np.uint8)


def carpet(sprigs, N=1024, count=14000):
    """Moss seen from above: sprigs strewn layer on layer, each lying on the ones before."""
    rnd = np.random.default_rng(7)
    turned = []
    for s in sprigs:
        s = s.crop((0, 0, s.width, int(s.height * 0.62)))          # the green tips; the stems are buried
        for k in range(18):
            z = rnd.uniform(74, 112) / s.height
            turned.append(np.asarray(s.resize((max(4, int(s.width * z)), int(s.height * z)), Image.LANCZOS).rotate(k * 20 + rnd.uniform(0, 20), expand=True)).astype(np.float32))
    C, Z = np.zeros((N, N, 3), np.float32), np.zeros((N, N), np.float32)
    # soft cushions: where the carpet swells the tips are brighter
    f = np.fft.ifft2(np.fft.fft2(rnd.normal(size=(N, N))) * np.exp(-(np.add.outer(np.fft.fftfreq(N) ** 2, np.fft.fftfreq(N) ** 2)) * (2 * np.pi * 46) ** 2 / 2)).real
    f = np.clip(f / f.std() * 0.22 + 0.5, 0, 1)
    for i in range(count):
        t = turned[rnd.integers(len(turned))]
        h, w = t.shape[:2]
        x, y, q = rnd.integers(N), rnd.integers(N), i / count
        ys, xs = np.arange(y, y + h) % N, np.arange(x, x + w) % N
        ix = np.ix_(ys, xs)
        a = t[..., 3:] / 255
        lit = (0.3 + 0.9 * q ** 1.5) * (0.62 + 0.6 * f[y, x]) * rnd.uniform(0.8, 1.2)
        C[ix] = C[ix] * (1 - a) + (t[..., :3] / 255) ** 2.2 * lit * a
        Z[ix] = np.maximum(Z[ix] * 0.996, a[..., 0] * (q * 0.7 + 0.5 * f[y, x]))
    Z = nd.gaussian_filter(Z, 1.0, mode='wrap')
    gx, gy = (np.roll(Z, -1, 1) - np.roll(Z, 1, 1)) * 5, (np.roll(Z, 1, 0) - np.roll(Z, -1, 0)) * 5
    n = np.dstack([-gx, -gy, np.ones_like(Z)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    print('moss mean (linear)', C.mean((0, 1)).round(4))
    save(Image.fromarray((np.clip(C, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)), 'moss_c')
    save(Image.fromarray(((n * 0.5 + 0.5) * 255).astype(np.uint8)), 'moss_n', 84)


def bark(asset, name, size):
    c = np.asarray(fetch(asset, 'Diffuse').convert('RGB').resize(size, Image.LANCZOS)).astype(np.float32) / 255
    d = np.asarray(fetch(asset, 'Displacement').convert('F').resize(size, Image.LANCZOS))
    lo = nd.gaussian_filter(d, 24, mode='wrap')
    k = np.clip((d - lo) / (d - lo).std() * 0.2 + 0.72, 0.28, 1.12)
    c = np.clip(c ** 2.2 * k[..., None], 0, 1)
    print(name, 'mean (linear)', c.mean((0, 1)).round(4))
    save(Image.fromarray((c ** (1 / 2.2) * 255).astype(np.uint8)), name + '_c')
    save(fetch(asset, 'nor_gl').convert('RGB').resize(size, Image.LANCZOS), name + '_n', 84)


if __name__ == '__main__':
    carpet(atlas())
    bark('bark_brown_02', 'firbark', (1024, 1024))
    bark('japanese_cedar_bark', 'cedarbark', (1024, 1024))
