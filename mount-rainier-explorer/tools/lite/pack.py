"""Packs what bake.cjs wrote into the files the no-GPU renderer downloads (assets/lite).
   python3 tools/lite/pack.py <bake dir> <out dir>"""
import json, os, sys
import numpy as np
from PIL import Image
D, O = sys.argv[1] + '/', sys.argv[2] + '/'
os.makedirs(O, exist_ok=True)
info = json.load(open(D + 'info.json'))
if os.path.exists(D + 'sprites.json'): info['sprites'] = json.load(open(D + 'sprites.json'))

def bleed(rgb, a):
    # spread the colour of what is there into what is not, so the lossy edge does not go dark
    c, w = rgb.astype(np.float32) * a[..., None], a.astype(np.float32)
    lv = [(c, w)]
    while min(lv[-1][1].shape) > 8:
        c, w = lv[-1]; h2, w2 = w.shape[0] // 2 * 2, w.shape[1] // 2 * 2
        lv.append((c[:h2, :w2].reshape(h2 // 2, 2, w2 // 2, 2, 3).sum((1, 3)), w[:h2, :w2].reshape(h2 // 2, 2, w2 // 2, 2).sum((1, 3))))
    c, w = lv[-1]; out = c / np.maximum(w, 1e-6)[..., None]
    for c, w in reversed(lv[:-1]):
        up = np.repeat(np.repeat(out, 2, 0), 2, 1); pad = ((0, max(0, w.shape[0] - up.shape[0])), (0, max(0, w.shape[1] - up.shape[1])), (0, 0)); up = np.pad(up, pad, 'edge')[:w.shape[0], :w.shape[1]]
        out = np.where(w[..., None] > 0, c / np.maximum(w, 1e-6)[..., None], up)
    return np.clip(out, 0, 255).astype(np.uint8)

def save(name, c, a, n, q=78):
    Image.fromarray(np.dstack([bleed(c, a), a])).save(O + name + '_c.webp', quality=q, method=6, alpha_quality=70, exact=True)
    Image.fromarray(bleed(n, a)).save(O + name + '_n.webp', quality=q - 14, method=6)

kinds = {}
for k, t in info['trees'].items():
    W, H = t['size']; cw, ch, w, h = 160, 384, 128, 320
    p = [np.frombuffer(open(D + f'tree_{k}_{s}.rgba', 'rb').read(), np.uint8).reshape(H, W, 4) for s in 'cn']
    C, A, N = np.zeros((h * 3, w * 8, 3), np.uint8), np.zeros((h * 3, w * 8), np.uint8), np.zeros((h * 3, w * 8, 3), np.uint8)
    for e in range(3):
        for i in range(8):
            q = [x[e * ch:(e + 1) * ch, i * cw:(i + 1) * cw][::-1] for x in p]; al = q[0][..., 3]
            un = [bleed(np.clip(x[..., :3] * 255.0 / np.maximum(x[..., 3:], 1), 0, 255).astype(np.uint8), al) for x in q]
            r = [np.asarray(Image.fromarray(u).resize((w, h), Image.LANCZOS)) for u in un]; s = np.s_[e * h:(e + 1) * h, i * w:(i + 1) * w]
            # the needles' tint in the game's own shader: a little less saturated, a little greener
            l2 = (r[0] / 255.0) ** 2; lu = l2 @ np.array([.3, .59, .11]); l2 = (lu[..., None] + (l2 - lu[..., None]) * .86) * np.array([1, 1.13, 1.04]); r[0] = np.clip(np.sqrt(np.maximum(l2, 0)) * 255, 0, 255).astype(np.uint8)
            C[s], N[s], A[s] = r[0], r[1], np.asarray(Image.fromarray(al).resize((w, h), Image.LANCZOS))
    save('tree_' + k, C, A, N); kinds[k] = dict(R=t['R'], H=t['H'], y0=0, cw=w, ch=h, az=8, sheet='tree_' + k, x=0, y=0)
# the small things share one sheet, tallest first
half = [v for v in info['sprites'].values() if v['cw'] * v['az'] > 2048]   # too wide for the sheet: every other view will do
for v in half: v['az'] //= 2
S, x, y, row = 2048, 0, 0, 0; place = []
for k, v in sorted(info['sprites'].items(), key=lambda t: -t[1]['ch']):
    w, h = v['cw'] * v['az'], v['ch'] * 3
    if x + w > S: x, y, row = 0, y + row, 0
    place.append((k, v, x, y)); row = max(row, h); x += w
C, A, N = np.zeros((y + row, S, 3), np.uint8), np.zeros((y + row, S), np.uint8), np.zeros((y + row, S, 3), np.uint8)
for k, v, x, y in place:
    w, h = v['cw'] * v['az'], v['ch'] * 3
    c, n = [np.frombuffer(open(D + f'sp_{k}_{s}.rgba', 'rb').read(), np.uint8)for s in 'cn']
    c, n = [t.reshape(h, v['az'] * (2 if any(v is q for q in half) else 1), v['cw'], 4)[:, ::2 if any(v is q for q in half) else 1].reshape(h, w, 4) if any(v is q for q in half) else t.reshape(h, w, 4) for t in (c, n)]; s = np.s_[y:y + h, x:x + w]
    C[s], A[s], N[s] = bleed(c[..., :3], c[..., 3]), c[..., 3], bleed(n[..., :3], c[..., 3]); kinds[k] = dict(R=v['R'], H=v['H'], y0=v['y0'], cw=v['cw'], ch=v['ch'], az=v['az'], sheet='plants', x=x, y=y, size=[round(q, 4) for q in v['size']])
save('plants', C, A, N)
# noise and weather for the clouds, the ground's scans, the satellite picture
# the ferns' fronds, for those close enough to be drawn leaf by leaf
fr = [r for r in json.load(open('assets/tex/herbs.json')) if r['card'].startswith(('frond', 'leaf', 'sorrel'))]; h_ = Image.open('assets/tex/herbs_c.webp').resize((1024, 512), Image.LANCZOS); h_.save(O + 'herbs.webp', quality=78, method=6)
# maple leaves, evened out: the season's own colour is laid over them (average 1 of a scale that ends at 2.4)
m_ = np.asarray(Image.open('assets/tex/maple_leaf_c.webp').resize((1024, 512), Image.LANCZOS)).astype(np.float32) / 255; k_ = m_[..., 3] > .5; l_ = (m_[..., :3] ** 2.2); l_ = l_ / l_[k_].mean(0); g_ = l_ @ np.array([.3, .59, .11]); l_ = np.clip((l_ * .4 + g_[..., None] * .6) / 2.4, 0, 1) ** (1 / 2.2)
Image.fromarray((np.dstack([l_, m_[..., 3]]) * 255).astype(np.uint8)).save(O + 'leaves.webp', quality=78, method=6)
json.dump(dict(kinds=kinds, herbs=fr), open(O + 'kinds.json', 'w'), separators=(',', ':'))
for n, w in (('layers_c.rgb', 3), ('layers_n.rgba', 4)):
    a = np.frombuffer(open(D + n, 'rb').read(), np.uint8).reshape(8, 512, 512, w)
    if w == 3: Image.fromarray(a.reshape(4096, 512, 3)).save(O + 'ground_c.webp', quality=80, method=6)
    else: Image.fromarray(np.dstack([a[..., 0].reshape(4096, 512), a[..., 1].reshape(4096, 512), a[..., 3].reshape(4096, 512)])).save(O + 'ground_n.webp', quality=72, method=6)
Image.fromarray(np.frombuffer(open(D + 'sat.rgb', 'rb').read(), np.uint8).reshape(2048, 2048, 3)).save(O + 'satellite.webp', quality=80, method=6)
for n, t in (('shape', 64), ('detail', 32)): a = np.frombuffer(open(D + n + '.u8', 'rb').read(), np.uint8); Image.fromarray(a.reshape(512 if t == 64 else 256, -1)).save(O + n + '.webp', quality=60, method=6)
Image.fromarray(np.dstack([w := np.frombuffer(open(D + 'weather.u8', 'rb').read(), np.uint8).reshape(256, 256, 2), w[..., :1] * 0])).save(O + 'weather.webp', quality=85, method=6)
# textures for the few things made of triangles, small, with their relief worked into the colour
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../assets/')
def flat(c, n, out, size, k=1.0, grey=None, q=80):
    a = np.asarray(Image.open(R + c).convert('RGB').resize(size, Image.LANCZOS)).astype(np.float32) / 255; lin = a ** 2.2
    if grey is not None:
        l = lin @ np.array([.3, .59, .11]); lin = np.array(grey) * np.maximum(l / l.mean(), 0)[..., None] ** 0.9
    if n:
        m = np.asarray(Image.open(R + n).convert('RGB').resize(size, Image.LANCZOS)).astype(np.float32) / 127.5 - 1; lin = lin * np.clip(0.62 + k * (0.5 * m[..., 1] * 0.9 + 0.42 * np.sqrt(np.maximum(1 - m[..., 0] ** 2 - m[..., 1] ** 2, 0))), 0.2, 1.7)[..., None]
    Image.fromarray((np.clip(lin, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)).save(O + out, quality=q, method=6)
# (the gorge's rock, slab.webp, comes from slab.mjs and slab.py)
flat('tex/firbark_c.webp', 'tex/firbark_n.webp', 'bark.webp', (256, 512), 1.1, (.115, .088, .07))
from PIL import ImageDraw, ImageFilter
flat('models/tex/grey_roof_01_c.webp', 'models/tex/grey_roof_01_n.webp', 'roof.webp', (256, 256), 1.1, (.6, .6, .6))
flat('models/tex/rustic_stone_wall_02_c.webp', 'models/tex/rustic_stone_wall_02_n.webp', 'stone.webp', (256, 256), 1.0, (.55, .55, .55))
flat('models/tex/weathered_plank_siding_c.webp', 'models/tex/weathered_plank_siding_n.webp', 'siding.webp', (256, 256), 1.1, (.6, .6, .6))
# one bay of wall (3.2 m high, from 0.9 m up): boards, and a window in its painted frame, for each of the park's three paints
def bay(out, wall, paint):
    lin = lambda h: np.array([(int(h[i:i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)]); enc = lambda c: tuple(int(min(1, max(0, v)) ** (1 / 2.2) * 255) for v in c)
    b = (np.asarray(Image.open(O + 'siding.webp').convert('RGB').resize((256, 256))) / 255.) ** 2.2; b = b.mean(-1); b = b / b.mean(); w = Image.fromarray((np.clip(b[..., None] * lin(wall), 0, 1) ** (1 / 2.2) * 255).astype(np.uint8))
    x0, x1, y0, y1 = 82, 174, int(256 * (1 - .72)), int(256 * (1 - .2)); f = 9; q = enc(paint)
    sh = Image.new('L', w.size, 0); ImageDraw.Draw(sh).rectangle([x0 - 8, y0 - 6, x1 + 12, y1 + 18], fill=120); w = Image.composite(Image.new('RGB', w.size, enc(lin(wall) * .3)), w, sh.filter(ImageFilter.GaussianBlur(4))); d = ImageDraw.Draw(w)
    d.rectangle([x0, y0, x1, y1], fill=q); d.rectangle([x0 - 8, y1, x1 + 8, y1 + 7], fill=q)
    for y in range(y0 + f, y1 - f): t = (y - y0) / (y1 - y0); d.line([x0 + f, y, x1 - f, y], fill=enc(np.array([.075, .1, .13]) * (1 - t) ** 1.5 + np.array([.028, .031, .034])))
    m = (x0 + x1) // 2; d.rectangle([m - 2, y0, m + 2, y1], fill=q); m = (y0 + y1) // 2; d.rectangle([x0, m - 2, x1, m + 2], fill=q)
    g = Image.new('L', w.size, 255); e = ImageDraw.Draw(g); e.rectangle([x0 + f, y0 + f, x1 - f, y1 - f], fill=128); m = (x0 + x1) // 2; e.rectangle([m - 2, y0, m + 2, y1], fill=255); m = (y0 + y1) // 2; e.rectangle([x0, m - 2, x1, m + 2], fill=255); w.putalpha(g)   # half clear where a lamp shines through
    w.save(O + out, quality=84, method=6)
bay('wall_p.webp', '6d6d63', (.055, .17, .12)); bay('wall_b.webp', '50392a', (.36, .33, .27)); bay('wall_t.webp', '665f54', (.36, .33, .27))
print(sum(os.path.getsize(O + f) for f in os.listdir(O)) / 1e6, 'MB'); print({f: os.path.getsize(O + f) // 1000 for f in os.listdir(O)})
