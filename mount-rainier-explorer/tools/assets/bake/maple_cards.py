"""Vine maple sprays (Acer circinatum) drawn leaf by leaf: palmate, seven to nine toothed lobes,
held flat in opposite pairs on thin red-brown twigs. Writes assets/tex/maple_cards_{c,n}.webp and
adds the cards' rectangles to assets/tex/cards.json.   usage: python3 maple_cards.py <assets/tex>"""
import sys, json, math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT, N, SS = sys.argv[1], 512, 4
S = N * SS
R = np.random.default_rng(7)
LOBES = [(0, 1.0), (33, .96), (-33, .96), (67, .84), (-67, .84), (103, .64), (-103, .64), (140, .42), (-140, .42)]


def outline():
    """Unit leaf, stalk at the origin, tip along +x."""
    lob = sorted((a + R.normal(0, 2), l * R.uniform(.94, 1.04)) for a, l in LOBES)
    pts = []
    for i, (a, l) in enumerate(lob):
        tip, half = l, 11 + 3 * l
        for t, w in ((.62, -1.0), (.74, -.80), (.71, -.70), (.86, -.45), (.83, -.38), (1.0, 0), (.83, .38), (.86, .45), (.71, .70), (.74, .80), (.62, 1.0)):
            ang = math.radians(a + w * half * (1.05 if t < .7 else .92))
            pts.append((tip * t * math.cos(ang), tip * t * math.sin(ang)))
        if i + 1 < len(lob):                      # the notch between lobes
            b, m = lob[i + 1]
            ang = math.radians((a + b) / 2); r = min(l, m) * R.uniform(.5, .56)
            pts.append((r * math.cos(ang), r * math.sin(ang)))
    pts.append((.03, 0))
    return np.array(pts), lob


def spray(kind):
    col = Image.new('RGB', (S, S), (60, 74, 30)); al = Image.new('L', (S, S), 0); nrm = Image.new('RGB', (S, S), (128, 128, 255))
    dc, da, dn = ImageDraw.Draw(col), ImageDraw.Draw(al), ImageDraw.Draw(nrm)
    leaves, twigs = [], []

    def grow(x, y, ang, L, depth):
        n = 4 if depth == 0 else 3
        for k in range(1, n + 1):
            nx, ny = x + math.cos(ang) * L / n, y + math.sin(ang) * L / n
            twigs.append((x, y, nx, ny, (5 - depth * 1.6) * (1 - .12 * k)))
            for s in (-1, 1):
                if depth < 1 and k in (1, 2, 3) and R.random() < .85:
                    grow(nx, ny, ang + s * R.uniform(.7, 1.05), L * R.uniform(.42, .58), depth + 1)
                elif R.random() < .93:
                    leaves.append((nx, ny, ang + s * R.uniform(.75, 1.25), R.uniform(.105, .15) * (1.0 if k < n else .85)))
            x, y, ang = nx, ny, ang + R.normal(0, .12)
        leaves.append((x, y, ang + R.normal(0, .2), R.uniform(.12, .155)))

    if kind < 3: grow(.5 + R.uniform(-.05, .05), .06, math.pi / 2, .62, 0)
    else:
        for a in (0.4, 2.3, 4.5): grow(.5, .5, a + R.uniform(-.2, .2), .3, 0)
    for x0, y0, x1, y1, w in twigs:
        p = [x0 * S, y0 * S, x1 * S, y1 * S]
        dc.line(p, fill=(92, 58, 42), width=int(w * SS * .62)); da.line(p, fill=255, width=int(w * SS * .62))
    order = R.permutation(len(leaves))
    for rank, i in enumerate(order):
        x, y, ang, r = leaves[i]
        pet = r * R.uniform(.35, .6)              # leaf stalk
        cx, cy = x + math.cos(ang) * pet, y + math.sin(ang) * pet
        if not (r < cx < 1 - r and r * .9 < cy < 1 - r): continue
        pts, lob = outline()
        tone = (.52 + .55 * rank / len(leaves)) * R.uniform(.88, 1.12)
        # each leaf droops and tips its own way, which foreshortens it and turns its normal
        tx, ty = R.normal(0, .42), R.normal(0, .42)
        ca, sa = math.cos(ang), math.sin(ang)
        def at(p, f=1.0):
            px, py = p[0] * r * f * math.cos(ty), p[1] * r * f * math.cos(tx)
            return ((cx + px * ca - py * sa) * S, (cy + px * sa + py * ca) * S)
        dc.line([x * S, y * S, *at((.03, 0))], fill=tuple(int(c * tone) for c in (150, 84, 58)), width=int(1.5 * SS)); da.line([x * S, y * S, *at((.03, 0))], fill=255, width=int(1.6 * SS))
        # cast a soft-edged shade on what lies beneath
        poly = [at(p) for p in pts]
        x0, y0 = int(min(p[0] for p in poly)) - 24, int(min(p[1] for p in poly)) - 24; x1, y1 = int(max(p[0] for p in poly)) + 24, int(max(p[1] for p in poly)) + 24
        box = (max(x0, 0), max(y0, 0), min(x1, S), min(y1, S))
        m = Image.new('L', (box[2] - box[0], box[3] - box[1]), 0)
        ImageDraw.Draw(m).polygon([(p[0] - box[0] + 7, p[1] - box[1] - 9) for p in poly], fill=120)
        m = m.filter(ImageFilter.GaussianBlur(9)); reg = col.crop(box); col.paste(Image.composite(Image.new('RGB', reg.size, (14, 20, 8)), reg, m), box)
        base = np.array([104 + R.normal(0, 9), 134 + R.normal(0, 8), 52 + R.normal(0, 6)]) * tone
        dc.polygon(poly, fill=tuple(int(c) for c in np.clip(base, 0, 255))); da.polygon(poly, fill=255)
        nx_, ny_ = math.sin(ty) * .8, math.sin(tx) * .8
        for j, (a, l) in enumerate(lob):          # every lobe is a shallow trough about its rib
            e = math.radians(a); tip = (l * .97 * math.cos(e), l * .97 * math.sin(e))
            for side, sh in ((-1, .9), (1, 1.12)):
                h = math.radians(a + side * 13)
                wedge = [at((.05, 0)), at(tip), at((l * .72 * math.cos(h), l * .72 * math.sin(h))), at((l * .5 * math.cos(math.radians(a + side * 16)), l * .5 * math.sin(math.radians(a + side * 16))))]
                dc.polygon(wedge, fill=tuple(int(c) for c in np.clip(base * sh, 0, 255)))
                bx, by = nx_ + math.sin(e) * side * .22, ny_ - math.cos(e) * side * .22
                gx, gy = bx * ca - by * sa, bx * sa + by * ca; gz = math.sqrt(max(.1, 1 - gx * gx - gy * gy))
                dn.polygon(wedge, fill=(int(128 + 127 * gx), int(128 + 127 * gy), int(128 + 127 * gz)))
            dc.line([*at((.02, 0)), *at(tip, .93)], fill=tuple(int(c) for c in np.clip(base * 1.32 + 10, 0, 255)), width=max(2, int(SS * .55)))
            for t in (.35, .5, .65):              # side veins
                for side in (-1, 1):
                    o = (l * t * math.cos(e), l * t * math.sin(e)); q = math.radians(a + side * 9 / t * .62); k = l * (t + .13)
                    dc.line([*at(o), *at((k * math.cos(q), k * math.sin(q)))], fill=tuple(int(c) for c in np.clip(base * 1.16, 0, 255)), width=max(1, int(SS * .3)))
    return col, al, nrm


W = 2 * N
C, NM = np.zeros((W, W, 4), np.float32), np.zeros((W, W, 3), np.float32)
rects = {}
for k in range(4):
    c, a, n = spray(k)
    a_ = np.asarray(a, np.float32)[..., None] / 255
    def down(im): return im.reshape(N, SS, N, SS, -1).mean((1, 3))
    A = down(a_); rgb = down(np.asarray(c, np.float32) / 255 * a_) / np.maximum(A, 1e-3)
    # bleed leaf colour outward so mips never pull in a backdrop
    mean = (np.asarray(c, np.float32) / 255 * a_).sum((0, 1)) / a_.sum()
    rgb = np.where(A > .02, rgb, mean)
    x, y = (k % 2) * N, (k // 2) * N          # y counted from the bottom, like uv
    row = slice(W - y - N, W - y)
    C[row, x:x + N] = np.concatenate([rgb, A], -1)[::-1]; NM[row, x:x + N] = down(np.asarray(n, np.float32) / 255)[::-1]
    rects[f'maple_cards/{k}'] = dict(card=f'maple_{k}', uv=[x / W, y / W, .5, .5], size=[.6, .6], axis=0)
# the plant shader works from luminance relative to a known mean (0.084 linear)
lin = np.where(C[..., :3] <= .04045, C[..., :3] / 12.92, ((C[..., :3] + .055) / 1.055) ** 2.4)
w = C[..., 3] > .5; lin *= .084 / (lin[w] @ np.array([.3, .59, .11])).mean()
C[..., :3] = np.where(lin <= .0031308, lin * 12.92, 1.055 * np.maximum(lin, 1e-6) ** (1 / 2.4) - .055)
Image.fromarray((np.clip(C, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA').save(f'{OUT}/maple_cards_c.webp', quality=88, method=6, exact=True)
Image.fromarray((np.clip(NM, 0, 1) * 255 + .5).astype(np.uint8), 'RGB').save(f'{OUT}/maple_cards_n.webp', quality=80, method=6)
d = json.load(open(f'{OUT}/cards.json')); d.update(rects); json.dump(d, open(f'{OUT}/cards.json', 'w'), indent=1)
