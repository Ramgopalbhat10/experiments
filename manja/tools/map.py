"""The real blocks round the Charminar, turned into the game's own axes and written out as Blood tables.

usage: map.py OSM.xml BUILDINGS.csv HEIGHTS.npz OUT.blood [PREVIEW.png]
OSM.xml       api.openstreetmap.org map extract (c) OpenStreetMap contributors, ODbL
BUILDINGS.csv Overture Maps buildings (OpenStreetMap, Google Open Buildings, Microsoft), ODbL
HEIGHTS.npz   Google Open Buildings 2.5D Temporal, 2023, 0.5 m, CC BY 4.0

North is up the street the run comes down: the street itself lies 9.7 degrees east of north, and that is turned to the game's +z.
"""
import csv, math, sys, xml.etree.ElementTree as ET
import numpy as np, shapely, rasterio.features as RF
from shapely import wkt
from pyproj import Transformer
from rasterio.transform import from_origin

osm, bld, hts, out = sys.argv[1:5]
U = Transformer.from_crs(4326, 32644, always_xy=True); C = np.array(U.transform(78.474635, 17.361600))   # the middle of the monument
A, MZ = math.radians(9.7), -352.0
# along the street from the monument, metres -> game z: true to scale but for the last hundred metres, an eighth longer so that the road works,
# the cycle cart and the way down from the roofs all fit; and how far the street has to be moved over to keep its west side straight
AL = np.array([-1e4, 0, 40, 98, 208, 1e4]); ZG = np.array([-1e4, 0, 44, 110.5, 220.5, 1e4+12.5])+MZ
SA = np.array([-1e4, 96, 104, 200, 228, 240, 264, 282, 312, 340, 1e4]); SX = np.array([0, 0, -3, -3, -1, 2.5, 5, 6.5, 9, 14, 14.])
def game(p):
    """metres east/north (UTM) -> game x (west is +), z (north is +)"""
    p = np.asarray(p, float)-C; al = p[..., 0]*math.sin(A)+p[..., 1]*math.cos(A); ac = p[..., 0]*math.cos(A)-p[..., 1]*math.sin(A)
    return np.stack([np.interp(al, SA, SX)-ac, np.interp(al, AL, ZG)], -1)
def ungame(q):
    al = np.interp(q[..., 1], ZG, AL); ac = np.interp(al, SA, SX)-q[..., 0]
    return np.stack([al*math.sin(A)+ac*math.cos(A), al*math.cos(A)-ac*math.sin(A)], -1)+C

d = np.load(hts); H, PR = d['a'][1], d['a'][2]; gx0, gy0, gx1, gy1 = d['b']
R, X0, X1, Z0, Z1 = .5, -150., 150., -450., 130.
nx, nz = int((X1-X0)/R), int((Z1-Z0)/R); gx, gz = np.meshgrid(X0+(np.arange(nx)+.5)*R, Z1-(np.arange(nz)+.5)*R)
uv = ungame(np.stack([gx, gz], -1)); ci = ((uv[..., 0]-gx0)/.5).astype(int).clip(0, H.shape[1]-1); ri = ((gy1-uv[..., 1])/.5).astype(int).clip(0, H.shape[0]-1)
h, pr = H[ri, ci], PR[ri, ci]; TR = from_origin(X0, Z1, R, R)
mask = lambda g: RF.geometry_mask(g, (nz, nx), TR, invert=True, all_touched=False) if g else np.zeros((nz, nx), bool)
poly = lambda g: shapely.transform(g, lambda a: game(np.stack(U.transform(a[:, 0], a[:, 1]), 1)))

# streets, as wide as they are on the ground (read off the aerial view: OpenStreetMap has no widths here)
root = ET.parse(osm).getroot(); N = {n.get('id'): (float(n.get('lon')), float(n.get('lat'))) for n in root.iter('node')}
WD = dict(trunk=17., primary=17., secondary=11., tertiary=10., residential=5.2, living_street=4.6, pedestrian=5., service=3.6, footway=2.4, path=2.)
roads = []
for w in root.iter('way'):
    t = {x.get('k'): x.get('v') for x in w.iter('tag')}; k = t.get('highway')
    if k not in WD: continue
    p = [N[n.get('ref')] for n in w.iter('nd') if n.get('ref') in N]
    if len(p) < 2: continue
    g = game(np.stack(U.transform(*np.array(p).T), 1)); roads.append((k, t.get('name', ''), g))
street = mask([shapely.LineString(g).buffer(WD[k]/2) for k, _, g in roads])
street |= mask([shapely.box(-11., -238., 5., 130.), shapely.box(-9., -303., 9., -238.), shapely.Point(0, MZ).buffer(38), shapely.Point(-12, -131).buffer(13), shapely.box(-150, -138.8, 150, -123.0)])

B = []
for r in csv.DictReader(open(bld)):
    g = poly(wkt.loads(r['wkt'])); g = max(g.geoms, key=lambda q: q.area) if g.geom_type != 'Polygon' else g
    if g.bounds[2] < X0 or g.bounds[0] > X1 or g.bounds[3] < Z0 or g.bounds[1] > Z1 or r['name'] in ('Charminar', 'Char Kaman', 'Machli Kaman') or 'Mecca' in r['name']: continue
    B.append(g)
built = (pr > .33) & (h > 2.4) & ~street; own = np.full((nz, nx), -1, int)
for i, g in enumerate(B): m = mask([g]) & ~street; own[m] = i
built |= (own >= 0) & (h > 1.6)
left = built.copy(); lots = []
def cover(m, most, least, spread):
    """greedy axis-aligned rectangles over a mask, each of one height"""
    global left
    seeds = np.argwhere(m)
    for (j, i) in seeds:
        if not m[j, i]: continue
        a = h[j, i]; w = 1; q = 1; can_w = can_q = True; lab = own[j, i]
        while can_w or can_q:
            if can_w:
                c = slice(j, j+q), i+w; ok = i+w < nx and w*R < most and m[c].all() and (own[c] == lab).mean() > .8 and abs(np.median(h[c])-a) < spread
                if ok: w += 1; 
                else: can_w = False
            if can_q:
                c = j+q, slice(i, i+w); ok = j+q < nz and q*R < most and m[c].all() and (own[c] == lab).mean() > .8 and abs(np.median(h[c])-a) < spread
                if ok: q += 1
                else: can_q = False
            a = np.median(h[j:j+q, i:i+w])
        if w*R < least or q*R < least: continue
        m[j:j+q, i:i+w] = False; left[j:j+q, i:i+w] = False
        x, z = X0+i*R, Z1-j*R; lots.append([x, x+w*R, z-q*R, z, float(np.percentile(h[j:j+q, i:i+w], 62))])
cover(left & (own >= 0), 26., 4., 3.4); cover(left, 16., 4.5, 3.4); cover(left, 16., 3., 9.)
# slivers go to the neighbour they share a wall with
def merge(L):
    L = np.array(L); live = np.ones(len(L), bool); done = np.zeros(len(L), bool)
    while True:
        ar = (L[:, 1]-L[:, 0])*(L[:, 3]-L[:, 2]); small = live & ~done & ((np.minimum(L[:, 1]-L[:, 0], L[:, 3]-L[:, 2]) < 6) | (ar < 60))
        if not small.any(): return [list(l) for l in L[live]]
        i = np.flatnonzero(small)[np.argmin(ar[small])]; a = L[i]
        ux, uz = np.maximum(a[1], L[:, 1])-np.minimum(a[0], L[:, 0]), np.maximum(a[3], L[:, 3])-np.minimum(a[2], L[:, 2])
        ok = live & (np.abs(a[4]-L[:, 4]) < 4.5) & (ux <= 24) & (uz <= 24) & (ux*uz <= (ar+ar[i])*1.12); ok[i] = False
        if not ok.any(): done[i] = True; continue
        j = np.flatnonzero(ok)[np.argmin((ux*uz/(ar+ar[i]))[ok])]; b = L[j]; w = ar[j]/(ar[j]+ar[i])
        L[j] = [min(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), max(a[3], b[3]), b[4]*w+a[4]*(1-w)]; live[i] = False; done[j] = False
lots = merge(lots)
# building lines: whoever nearly stands on the street stands on it
for l in lots:
    if l[2] > -238 and -2 < l[0]-5 < 3: l[0] = 5.
for z in np.arange(-238, 126, 14.):
    e = [l for l in lots if l[2] < z+14 and l[3] > z and -34 < l[1] < -11]
    if e: 
        m = max(l[1] for l in e if l[1]-l[0] > 3) if any(l[1]-l[0] > 3 for l in e) else None
        for l in e:
            if m is not None and m-3.0 < l[1] < m: l[1] = m
L = np.array(lots); print(len(L), 'lots', 'built m2', built.sum()*R*R, 'covered', ((L[:, 1]-L[:, 0])*(L[:, 3]-L[:, 2])).sum())
top = np.zeros((nz, nx)); who = np.full((nz, nx), -1)
for q in np.argsort(L[:, 4]): x0, x1, z0, z1, y = L[q]; c = slice(int((Z1-z1)/R), int((Z1-z0)/R)), slice(int((x0-X0)/R), int((x1-X0)/R)); top[c] = y; who[c] = q
def side(q):
    """2 bits a side (+z, +x, -z, -x): 0 a front with windows, 1 bare brick, 2 bare plaster, 3 nothing to be seen"""
    x0, x1, z0, z1, y = L[q]; code = 0; front = 0
    for k, (ax, az, bx, bz, ox, oz) in enumerate(((x0, z1, x1, z1, 0, 1), (x1, z1, x1, z0, 1, 0), (x1, z0, x0, z0, 0, -1), (x0, z0, x0, z1, -1, 0))):
        t = np.linspace(.08, .92, 9); hs = []
        for o in (1., 2.6):
            i = ((ax+(bx-ax)*t+ox*o-X0)/R).astype(int).clip(0, nx-1); j = ((Z1-(az+(bz-az)*t+oz*o))/R).astype(int).clip(0, nz-1); hs.append(np.where(who[j, i] == q, 0, top[j, i]))
        near, far = hs; op = ((near < 1) & (far < 1)).mean(); shut = (near > y-.6).mean()
        i = ((ax+bx)/2+ox*3-X0)/R; j = (Z1-((az+bz)/2+oz*3))/R; st = street[int(np.clip(j, 0, nz-1)), int(np.clip(i, 0, nx-1))]
        v = 0 if op > .55 else 3 if shut > .85 else (1 if (q*7+k*3) % 5 == 0 else 2); code |= v << (2*k)
        if v == 0 and st: front |= 1 << k
    return code, front
SF = [side(q) for q in range(len(L))]
# trees: where the picture from above is green and the height map sees no roof; read off by eye, metres in the game's axes
near = [(k, n, g) for k, n, g in roads if (np.abs(g[:, 0]) < 185).any() and (g[:, 1] > -465).any() and (g[:, 1] < 125).any()]
f = lambda v: f'{v:.1f}'
with open(out, 'w') as o:
    o.write('/// Written by tools/map.py from open map data: every house, lane and height round the Charminar. Do not edit.\n/// (c) OpenStreetMap contributors and Overture Maps Foundation, ODbL; heights Google Open Buildings 2.5D Temporal, CC BY 4.0.\nnamespace atlas\n\n')
    o.write(f'/// x0, x1, z0, z1, height, what its four walls are, which of them face a street\npub const LOTS: [f32; {len(L)*7}] = [\n'+''.join('    '+', '.join([f(v) for v in l]+[f'{a}.0', f'{b}.0'])+',\n' for l, (a, b) in zip(L, SF))+']\n\n')
    S = [(a[0], a[1], b[0], b[1], WD[k]) for k, _, g in near for a, b in zip(g[:-1], g[1:]) if abs(a-b).sum() > .2]
    o.write(f'/// lanes: from x z, to x z, how wide\npub const LANES: [f32; {len(S)*5}] = [\n'+''.join('    '+', '.join(f(v) for v in s)+',\n' for s in S)+']\n')
if len(sys.argv) > 5:
    from PIL import Image, ImageDraw
    k = 4; im = Image.new('RGB', (int((X1-X0)*k), int((Z1-Z0)*k)), (40, 40, 44)); D = ImageDraw.Draw(im); P = lambda x, z: ((X1-x)*k, (Z1-z)*k)   # west on the left, as on a map
    for (x0, x1, z0, z1, y), (cd, fr) in zip(L, SF):
        t = min(y/18, 1); D.rectangle([*P(x1, z1), *P(x0, z0)], fill=(int(60+180*t), int(110+60*(1-t)), int(190*(1-t))+30), outline=(0, 0, 0))
        for q, (a, b) in enumerate((((x0, z1), (x1, z1)), ((x1, z1), (x1, z0)), ((x1, z0), (x0, z0)), ((x0, z0), (x0, z1)))):
            v = cd >> (2*q) & 3
            if v != 3: D.line([P(*a), P(*b)], fill=(255, 255, 255) if fr >> q & 1 else (120, 255, 120) if v == 0 else (90, 20, 20), width=2)
    for kk, n, g in near: D.line([P(*p) for p in g], fill=(230, 230, 120), width=1)
    im.crop((int((X1-95)*k), 0, int((X1+95)*k), int((Z1+400)*k))).save(sys.argv[5])
