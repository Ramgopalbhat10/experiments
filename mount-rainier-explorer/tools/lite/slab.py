"""The gorge slab's picture: the scan seen square on, with the relief it loses drawn in.  python3 -I tools/lite/slab.py <dir with slab.raw> <out dir>"""
import sys, numpy as np; from PIL import Image
from scipy import ndimage as nd
W, H = 768, 576
B = np.fromfile(sys.argv[1] + '/slab.raw', np.float32).reshape(H, W, 6); ok = B[..., 5] > -1e8
ix = nd.distance_transform_edt(~ok, return_distances=False, return_indices=True)
Y, X = np.mgrid[:H, :W]; A = B.copy()                     # past the scan's edge, its own rock again, mirrored
for k in (1.0, .6, .3, .1, 0): ry, rx = np.clip((ix[0] + (ix[0] - Y) * k).astype(int), 0, H - 1), np.clip((ix[1] + (ix[1] - X) * k).astype(int), 0, W - 1); todo = ~ok & (A[..., 5] < -1e8) & ok[ry, rx]; A[todo] = B[ry[todo], rx[todo]]
B = A
C, N = [np.asarray(Image.open(f'assets/models/tex/namaqualand_cliff_02_{k}.webp').convert('RGB')).astype(np.float32) / 255 for k in 'cn']
def tap(T):
    h, w = T.shape[:2]; x = (B[..., 0] % 1) * w - .5; y = (B[..., 1] % 1) * h - .5
    return np.stack([nd.map_coordinates(T[..., k], [y, x], order=1, mode='wrap') for k in range(3)], -1)
c, n = tap(C) ** 2.2, tap(N) * 2 - 1
h = B[..., 5]; ao = np.ones_like(h)
for s, k in ((3, 5.0), (10, 2.2), (28, .8)): ao *= np.clip(1 + (h - nd.gaussian_filter(h, s)) * k, .3, 1.18)      # crevices
nz = np.sqrt(np.clip(1 - n[..., 0] ** 2 - n[..., 1] ** 2, 0, 1)); ao *= .35 + .65 * nz ** 1.5                    # finer cracks
m = B[..., 2:5] - nd.gaussian_filter(B[..., 2:5], (24, 24, 0)); ao *= np.clip(1 + .75 * m[..., 1] + .25 * m[..., 0], .4, 1.5)    # lit from above, a little
c[c[..., 1] > c[..., 0] * 1.04] = c.mean((0, 1)); c = (c * .45 + c.mean((0, 1)) * .55 * (c.mean(-1, keepdims=True) / c.mean())) ; o = c * ao[..., None]; o *= np.array([.165, .152, .134]) / o[ok].mean(0)
Image.fromarray((np.clip(o, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)).resize((512, 384), Image.LANCZOS).save(sys.argv[2] + '/slab.webp', quality=82, method=6)
