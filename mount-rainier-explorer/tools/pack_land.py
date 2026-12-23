#!/usr/bin/env python3
"""
Pack the baked park for the web: what build_data.py and build_detail.py wrote (tools/land/*, 13.5 MB of PNG and
WebP) becomes the files the game loads.

    python3 tools/pack_land.py       # needs clang++; reads tools/land, writes assets/

heights.bin   elevation in decimetres, lossless, by the coder in tools/land/heights.cpp
cover.webp    grey, forest / meadow / snow one below the other (channels squeezed into one colour picture
              smear into each other: 12 levels of error against 2)
flags.webp    lake 1, river 2, road 4, glacier 8, times 16; lossless
relief.webp   fine relief, grey
The gaps that roofs, car parks and worn lawns leave in the meadows are healed here, not while the game loads.
"""
import os
import subprocess
import tempfile

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC, OUT = os.path.join(ROOT, 'tools', 'land'), os.path.join(ROOT, 'assets')


def box(a, r):
    p = np.pad(a, r, 'edge').astype(np.float64)
    c = np.cumsum(np.pad(p, ((1, 0), (0, 0))), 0)
    p = (c[2 * r + 1:] - c[:-2 * r - 1]) / (2 * r + 1)
    c = np.cumsum(np.pad(p, ((0, 0), (1, 0))), 1)
    return (c[:, 2 * r + 1:] - c[:, :-2 * r - 1]) / (2 * r + 1)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def heal(h, flags, cover, cell=20.0):
    """Land cover comes from 10 m imagery that reads lodge roofs, car parks and worn lawns as bare rock. In the
    subalpine band, small bare gaps on gentle ground in the middle of vegetation become meadow again; big bare
    areas (moraines, river bars, talus) keep their own surroundings and stay."""
    lake, river = flags & 1 > 0, flags & 2 > 0
    rip = np.minimum(255, box(river.astype(float), 3) * 600)
    around = box(np.where(lake, 150, np.minimum(255, cover[..., 0].astype(int) + cover[..., 1])), 7)
    p = np.pad(h, 1, 'edge')
    dx, dz = (p[1:-1, 2:] - p[1:-1, :-2]) / (2 * cell), (p[2:, 1:-1] - p[:-2, 1:-1]) / (2 * cell)
    flat = smooth(0.86, 0.95, 1 / np.sqrt(1 + dx * dx + dz * dz))
    want = 215 * smooth(95, 150, around) * flat * (1 - rip / 255) - cover[..., 0]
    want[(h < 1150) | (h > 1950) | (around < 95) | river] = 0
    cover[..., 1] = np.maximum(cover[..., 1], np.clip(want, 0, 255))
    return cover


def main():
    t = np.asarray(Image.open(os.path.join(SRC, 'terrain.png')).convert('RGB'))
    h, flags = t[..., 0].astype(np.uint16) * 256 + t[..., 1], t[..., 2]
    cover = heal(h / 10.0, flags, np.array(Image.open(os.path.join(SRC, 'landcover.png')).convert('RGB')))
    Image.fromarray(np.concatenate([cover[..., k] for k in range(3)], 0)).save(os.path.join(OUT, 'cover.webp'), quality=88, method=6)
    Image.fromarray(flags * 16).convert('RGB').save(os.path.join(OUT, 'flags.webp'), lossless=True, method=6)
    relief = Image.open(os.path.join(SRC, 'detail.webp')).convert('RGB').getchannel(0)
    relief.save(os.path.join(OUT, 'relief.webp'), quality=80, method=6)
    with tempfile.TemporaryDirectory() as d:
        exe, raw = os.path.join(d, 'pack'), os.path.join(d, 'h')
        subprocess.run(['clang++', '-O2', '-std=c++17', '-DENCODE', '-Wno-parentheses', os.path.join(ROOT, 'tools/land/heights.cpp'), '-o', exe], check=True)
        h.astype('<u2').tofile(raw)
        subprocess.run([exe, raw, str(h.shape[0]), os.path.join(OUT, 'heights.bin')], check=True)
    for f in ('heights.bin', 'cover.webp', 'flags.webp', 'relief.webp'):
        print(f'{f:12} {os.path.getsize(os.path.join(OUT, f)) / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
