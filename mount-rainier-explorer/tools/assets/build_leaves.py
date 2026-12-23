#!/usr/bin/env python3
"""Leaves you can look at from an arm's length, from ambientCG scans (CC0).

    python3 tools/assets/build_leaves.py

Downloads LeafSet010, 019 and 027 into tools/.cache/ambientcg and writes to assets/tex:
  maple_leaf_c.webp   4 x 2 maple leaves, each lying along its cell's diagonal (stalk at the lower
                      left), so a quad folded on that diagonal folds the leaf on its midrib
  frond_c.webp        a seamless mat of scaly conifer sprays, all pointing along +u: rgb is their
                      light and shade, alpha how far inside a spray a point lies
"""
import io
import os
import urllib.request
import zipfile

import numpy as np
from PIL import Image
from scipy import ndimage as nd

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, '..', '.cache', 'ambientcg')
OUT = os.path.join(HERE, '..', '..', 'assets', 'tex')


def leafset(n):
    p = os.path.join(CACHE, f'LeafSet{n}.zip')
    if not os.path.exists(p):
        os.makedirs(CACHE, exist_ok=True)
        r = urllib.request.Request(f'https://ambientcg.com/get?file=LeafSet{n}_2K-PNG.zip', headers={'User-Agent': 'asset-build/1.0'})
        open(p, 'wb').write(urllib.request.urlopen(r, timeout=120).read())
    z = zipfile.ZipFile(p)
    get = lambda k: Image.open(io.BytesIO(z.read(f'LeafSet{n}_2K-PNG_{k}.png')))
    return np.asarray(get('Color').convert('RGB')), np.asarray(get('Opacity').convert('L'))


def pieces(n):
    """Every leaf of a set, trimmed, colour bled outward under its edge. Reading order."""
    c, a = leafset(n)
    L, k = nd.label(a > 100)
    boxes = [(s, i + 1) for i, s in enumerate(nd.find_objects(L)) if (L[s] == i + 1).sum() > 6000]
    boxes.sort(key=lambda b: (round(b[0][0].start / 400), b[0][1].start))
    for s, i in boxes:
        s = tuple(slice(max(q.start - 4, 0), q.stop + 4) for q in s)
        m = np.where(nd.binary_dilation(L[s] == i, iterations=2), a[s], 0)
        j = nd.distance_transform_edt(m < 230, return_distances=False, return_indices=True)
        yield np.dstack([c[s][j[0], j[1]], m]).astype(np.uint8)


def save(img, name, q):
    p = os.path.join(OUT, name + '.webp')
    img.save(p, 'WEBP', quality=q, method=6, exact=True)
    print(name, img.size, os.path.getsize(p) // 1024, 'kB')


def maple(N=512):
    leaves = list(pieces('027'))[:9]
    green = list(pieces('010'))
    pick = [leaves[i] for i in (0, 1, 2, 5, 6, 8)] + [green[0], green[1]]
    out = np.zeros((2 * N, 4 * N, 4), np.uint8)
    for k, p in enumerate(pick):
        h, w = p.shape[:2]
        a = p[..., 3] > 100
        # where stalk meets blade: the lowest row that is still wide
        width = a.sum(1)
        base = max(y for y in range(h) if width[y] > 0.16 * w)
        cx = np.where(a[min(base + 6, h - 1)])[0].mean()
        keep = int(max(y for y in range(h) if width[y] > 0.07 * w) + 0.12 * h)                    # a short length of stalk
        p = p[:keep]
        # upright -> lying on the diagonal, stalk foot at the cell's corner
        size = 3 * max(h, w)
        big = Image.new('RGBA', (size, size)); fx, fy = size // 2, size // 2
        fill = tuple(int(v) for v in p[p[..., 3] > 200][:, :3].mean(0))
        big.paste(Image.new('RGBA', big.size, (*fill, 0)))
        big.paste(Image.fromarray(p), (int(fx - cx), fy - keep))
        big = big.rotate(-45, resample=Image.BICUBIC, center=(fx, fy), fillcolor=(*fill, 0))
        b = np.asarray(big); ys, xs = np.where(b[..., 3] > 60)
        ext = max(xs.max() - fx, fy - ys.min()) + 8
        m = max(fx - xs.min(), ys.max() - fy) + 8       # the rear lobes reach back past the foot of the stalk
        cell = big.crop((fx - m, fy - ext, fx + ext, fy + m)).resize((N, N), Image.LANCZOS)
        c = np.asarray(cell).copy()
        i = nd.distance_transform_edt(c[..., 3] < 200, return_distances=False, return_indices=True)
        c[..., :3] = c[i[0], i[1], :3]
        c[:4, :, 3] = c[-2:, :, 3] = c[:, :2, 3] = c[:, -4:, 3] = 0
        # every leaf equally bright on average: the game gives the light, the scan the pattern
        lin = np.where(c[..., :3] <= 10, c[..., :3] / 3294.6, ((c[..., :3] / 255 + .055) / 1.055) ** 2.4)
        lin *= 0.2 / (lin[c[..., 3] > 128] @ np.array([.3, .59, .11])).mean()
        c[..., :3] = np.clip(np.where(lin <= .0031308, lin * 12.92, 1.055 * np.maximum(lin, 1e-6) ** (1 / 2.4) - .055) * 255, 0, 255)
        out[(k // 4) * N:(k // 4 + 1) * N, (k % 4) * N:(k % 4 + 1) * N] = c
    save(Image.fromarray(out), 'maple_leaf_c', 88)


def frond(N=512, seed=4):
    r = np.random.default_rng(seed)
    src = [Image.fromarray(np.rot90(p, 2).copy()) for p in pieces('019')]   # stalk left, tip right
    col, hgt = np.zeros((N, N, 3), np.float32), np.zeros((N, N), np.float32)
    for k in range(150):
        im = src[r.integers(len(src))]
        L = N * r.uniform(0.2, 0.34); s = L / im.width
        im = im.resize((int(im.width * s), int(im.height * s * r.uniform(0.8, 1.1))), Image.LANCZOS)
        if r.random() < 0.5: im = im.transpose(Image.FLIP_TOP_BOTTOM)
        im = np.asarray(im.rotate(r.choice([-1, 1]) * r.uniform(8, 48), expand=True, resample=Image.BICUBIC)).astype(np.float32)
        x, y = r.integers(N, size=2)
        iy, ix = np.ix_((np.arange(im.shape[0]) + y) % N, (np.arange(im.shape[1]) + x) % N)
        m = im[..., 3:] / 255
        z = 0.3 + 0.7 * k / 150                          # later sprays lie nearer the eye, in better light
        # each spray darkens what it covers
        sh = nd.gaussian_filter(m[..., 0], N / 200)[..., None]
        col[iy, ix] = (col[iy, ix] * (1 - 0.45 * sh)) * (1 - m) + im[..., :3] * z * m
        hgt[iy, ix] = np.maximum(hgt[iy, ix] * (1 - 0.3 * sh[..., 0]), m[..., 0] * z)
    a = hgt / hgt.max()
    # spread the values evenly, so a threshold t keeps the nearest (1 - t) of the mat
    rank = np.empty(a.size, np.float32); rank[np.argsort(a, axis=None, kind='stable')] = np.linspace(0, 1, a.size)
    a = nd.gaussian_filter(rank.reshape(a.shape), 0.5, mode='wrap')
    lum = col @ np.array([0.3, 0.59, 0.11], np.float32); col *= (110 / max(lum.mean(), 1))
    save(Image.fromarray(np.dstack([np.clip(col, 0, 255), a * 255]).astype(np.uint8)), 'frond_c', 82)


maple()
frond()
