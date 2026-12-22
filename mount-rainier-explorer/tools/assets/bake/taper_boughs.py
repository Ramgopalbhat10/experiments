#!/usr/bin/env python3
"""Give the bough cards a ragged, pointed tip and a narrow foot.

    python3 tools/assets/bake/taper_boughs.py

The bake's frame cuts through the longest boughs. Trimming the card's alpha to
a tapering outline (with needle-scale teeth) hides that straight cut up close.
Run once after pack_boughs.py; running it again changes nothing visible.
"""
import json
import os

import numpy as np
from PIL import Image

TEX = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'assets', 'tex')


def main():
    cards = json.load(open(os.path.join(TEX, 'cards.json')))
    path = os.path.join(TEX, 'bough_cards_c.webp')
    im = np.asarray(Image.open(path).convert('RGBA')).copy()
    H, W = im.shape[:2]
    rng = np.random.default_rng(7)
    for key, c in cards.items():
        if not key.startswith('bough_cards/') or not c['card'].startswith('bough_'):
            continue
        u, v, w, h = c['uv']
        x0, x1, y0, y1 = round(u * W), round((u + w) * W), round((1 - v - h) * H), round((1 - v) * H)
        a = im[y0:y1, x0:x1, 3].astype(np.float32)
        n, m = a.shape
        q = (np.arange(m) + 0.5) / m
        s = 1 - (np.arange(n) + 0.5) / n - c.get('axis', 0.5)      # signed distance from the stem
        # teeth: needles running out along the bough at a shallow angle
        noise = rng.random((n // 3 + 2, 64))
        yy, xx = np.mgrid[0:n, 0:m]
        teeth = noise[(yy // 3), ((xx // 9) + (yy // 3) * 7) % 64] * 0.07
        room = np.minimum(np.clip((1 - q) / 0.3, 0, 1) ** 0.8, np.clip(0.1 + q * 4.5, 0, 1)) * 0.62
        wave = np.interp(np.arange(m), np.arange(0, m + 40, 40), rng.random(len(np.arange(0, m + 40, 40))) * 0.11)
        edge = 0.485 - wave - teeth
        keep = np.abs(s)[:, None] < room[None, :] - teeth * (room[None, :] < 0.6)
        t = (np.arange(n) + 0.5) / n - 0.5
        keep &= np.abs(t)[:, None] < edge
        im[y0:y1, x0:x1, 3] = np.where(keep, a, 0).astype(np.uint8)
    Image.fromarray(im).save(path, 'WEBP', quality=86, method=6, exact=True)
    print('wrote', os.path.relpath(path), os.path.getsize(path) // 1024, 'KB')


if __name__ == '__main__':
    main()
