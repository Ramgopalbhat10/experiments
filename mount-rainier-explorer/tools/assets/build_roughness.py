#!/usr/bin/env python3
"""Fetch the roughness maps that belong to the Poly Haven (CC0) scans the game uses.

    python3 tools/assets/build_roughness.py

Each goes into the alpha channel of its <name>_n.webp, so that one texture read gives a surface's
normal and its roughness. Safe to run again: the normals are kept as they are.
"""
import io
import json
import os
import sys
import urllib.request

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, '..', '..', 'assets')
UA = {'User-Agent': 'asset-fetch/1.0'}
GROUND = {
    'meadow': 'withered_grass', 'forest': 'forest_leaves_04', 'cliff': 'cliff_side', 'talus': 'aerial_rocks_02', 'trail': 'rocky_trail',
    'snow': 'snow_02', 'river': 'river_small_rocks', 'moss': 'moss_01',
    'bark': 'pine_bark', 'firbark': 'bark_brown_02', 'cedarbark': 'japanese_cedar_bark',
}
MODELS = ['rock_moss_set_01', 'rock_moss_set_02', 'boulder_01', 'rock_face_01', 'rock_face_02', 'namaqualand_boulder_03', 'mountainside', 'namaqualand_cliff_02',
          'tree_stump_01', 'dead_tree_trunk', 'dead_tree_trunk_02', 'dry_branches_medium_01', 'weathered_plank_siding', 'rustic_stone_wall_02', 'grey_roof_01']


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()


def rough_url(files):
    """The plain roughness map, or the packed one that holds it in green."""
    for key, channel in (('Rough', 0), ('rough', 0), ('arm', 1)):
        if key in files:
            return files[key]['1k']['jpg']['url'], channel
    for key in files:   # models with several materials
        if 'rough' in key.lower() and '1k' in files[key]:
            return files[key]['1k']['jpg']['url'], 0
    return None, 0


def main():
    jobs = [(os.path.join(ASSETS, 'tex', f'{k}_n.webp'), v) for k, v in GROUND.items()] + [(os.path.join(ASSETS, 'models', 'tex', f'{m}_n.webp'), m) for m in MODELS]
    before = after = 0
    for path, asset in jobs:
        normal = Image.open(path)
        before += os.path.getsize(path)
        if normal.mode != 'RGBA':
            url, channel = rough_url(json.loads(get(f'https://api.polyhaven.com/files/{asset}')))
            if not url:
                print('no roughness map:', asset)
                continue
            rough = Image.open(io.BytesIO(get(url))).convert('RGB').getchannel(channel).resize((512, 512), Image.LANCZOS).resize(normal.size, Image.BICUBIC)
            # nothing out here is smoother than wet leaves; and colour under a transparent pixel may be lost
            rough = rough.point(lambda v: max(v, 64))
            normal = normal.convert('RGB')
            normal.putalpha(rough)
            normal.save(path, 'WEBP', quality=80, alpha_quality=12, method=6)
        after += os.path.getsize(path)
        lo, hi = normal.getchannel('A').getextrema()
        print(f'{os.path.basename(path):34s} roughness {lo / 255:.2f}..{hi / 255:.2f}  {os.path.getsize(path) // 1024} kB')
    print(f'{before / 1e6:.2f} MB -> {after / 1e6:.2f} MB')


if __name__ == '__main__':
    sys.exit(main())
