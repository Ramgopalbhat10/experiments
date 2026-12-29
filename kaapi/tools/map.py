"""The Outer Ring Road at Marathahalli, Bengaluru, turned into Blood tables: its true curve, every house beside it, the lanes, the trees.

usage: map.py MAP_DIR OUT.blood [PREVIEW.png]     MAP_DIR holds
  mar_n.xml mar_s.xml  api.openstreetmap.org map extracts, (c) OpenStreetMap contributors, ODbL
  building.csv         Overture Maps buildings (OpenStreetMap, Google Open Buildings, Microsoft), ODbL
  place.csv            Overture Maps places, CDLA Permissive 2.0
  h_*.npz              Google Open Buildings 2.5D Temporal, 2023, 0.5 m, CC BY 4.0
  marz.jpg             the picture from above, only looked at: for where the trees are

Everything near the road is written in the road's own coordinates: s metres north along its middle line, t metres to the right of it.
In the game x = t and z = -(s - S0). The last thing the city does before it is lit is to bend itself along the true line (BEND), so that
every corner comes to lie where it lies in the world. What is far off is written where it is, already turned.
"""
import csv, glob, math, sys, xml.etree.ElementTree as ET
import numpy as np, shapely, rasterio.features as RF
from shapely import wkt
from shapely.geometry import LineString, Polygon, box
from pyproj import Transformer
from rasterio.transform import from_origin
from PIL import Image
csv.field_size_limit(10**9); D, out = sys.argv[1:3]; S0 = -405.0; TURN = math.radians(10.0)
LAT0, LON0, K = 12.9560, 77.70085, 111320.0; KX, KY = K*math.cos(math.radians(LAT0)), K*.99377
en = lambda lon, lat: ((np.asarray(lon)-LON0)*KX, (np.asarray(lat)-LAT0)*KY)
nodes, ways = {}, {}
for f in ('mar_n', 'mar_s'):
    r = ET.parse(f'{D}/{f}.xml').getroot()
    for n in r.iter('node'): nodes[n.get('id')] = (float(n.get('lon')), float(n.get('lat')))
    for w in r.iter('way'): ways[w.get('id')] = ([x.get('ref') for x in w.iter('nd')], {t.get('k'): t.get('v') for t in w.iter('tag')})
line = lambda i: np.stack(en(*np.array([nodes[n] for n in ways[i][0] if n in nodes]).T), 1)
# ---------------------------------------------------------------- the middle line: half way between the outermost carriageways
CW = ['376978813', '1085142956', '376784366', '380704970', '380704971', '1323814011', '1323814012', '377096332', '380787519', '380787520', '380787521']
L_ = [LineString(line(i)) for i in CW]; ys = np.arange(-640, 401, 10.); mid = []
for y in ys:
    xs = [g.x for l in L_ for g in getattr(l.intersection(LineString([(-400, y), (300, y)])), 'geoms', [l.intersection(LineString([(-400, y), (300, y)]))]) if g.geom_type == 'Point']
    mid.append((min(xs)+max(xs))/2 if xs else np.nan)
mid = np.array(mid); ok = ~np.isnan(mid); yy = np.arange(-640, 401, 1.); xx = np.interp(yy, ys[ok], mid[ok])
n = 136; g = np.exp(-.5*(np.arange(-n, n+1)/34.)**2); g /= g.sum(); xx = np.convolve(np.concatenate([2*xx[0]-xx[n:0:-1], xx, 2*xx[-1]-xx[-2:-n-2:-1]]), g, 'valid')
ds = np.hypot(np.gradient(xx), 1.); S = np.concatenate([[0], np.cumsum((ds[1:]+ds[:-1])/2)]); S -= np.interp(100., yy, S); th = np.arctan2(np.gradient(xx), np.ones_like(xx))
SA, SB = S[0]+20, S[-1]-60
def at(s):
    s = np.asarray(s, float); c = np.clip(s, SA, SB); a = np.interp(c, S, th); return np.interp(c, S, xx)+np.sin(a)*(s-c), np.interp(c, S, yy)+np.cos(a)*(s-c), a
def road(x, y):
    s = np.interp(y, yy, S)+(y-np.clip(y, yy[0], yy[-1]))
    for _ in range(14): X, Y, a = at(s); s = s+(x-X)*np.sin(a)+(y-Y)*np.cos(a)
    X, Y, a = at(s); return s, (x-X)*np.cos(a)-(y-Y)*np.sin(a)
def world(s, t): x, y, a = at(s); return x+np.cos(a)*t, y-np.sin(a)*t
OX, OY, _ = at(S0); C, Sn = math.cos(TURN), math.sin(TURN)
def true(x, y): e, n_ = x-OX, y-OY; return e*C-n_*Sn, -(e*Sn+n_*C)          # metres east/north -> the game's x, z once bent
# ---------------------------------------------------------------- heights
q = np.load(glob.glob(f'{D}/h_*.npz')[0]); H, PR, hb = q['a'][1], q['a'][2], q['b']; U = Transformer.from_crs(4326, str(q['crs']), always_xy=True)
def tall(x, y):
    ux, uy = U.transform(LON0+x/KX, LAT0+y/KY); r = ((hb[3]-uy)*2).astype(int); c = ((ux-hb[0])*2).astype(int); ok = (r >= 0) & (r < H.shape[0]) & (c >= 0) & (c < H.shape[1]); r, c = r.clip(0, H.shape[0]-1), c.clip(0, H.shape[1]-1); return np.where(ok, H[r, c], np.nan), np.where(ok, PR[r, c], np.nan)
# ---------------------------------------------------------------- near the road: a raster in s, t
R, SL, SH, T0, T1 = .5, -545., 392., -112., 112.
nt, ns = int((T1-T0)/R), int((SH-SL)/R); tg, sg = np.meshgrid(T0+(np.arange(nt)+.5)*R, SH-(np.arange(ns)+.5)*R); WX, WY = world(sg, tg); h, pr = tall(WX, WY)
TR = from_origin(T0, SH, R, R); mask = lambda g: RF.geometry_mask(g, (ns, nt), TR, invert=True) if g else np.zeros((ns, nt), bool)
B = []
for r in csv.DictReader(open(f'{D}/building.csv')):
    c = r['wkt'][:60]
    p = wkt.loads(r['wkt']); p = max(p.geoms, key=lambda v: v.area) if p.geom_type != 'Polygon' else p; e = np.array(p.exterior.coords); X, Y = en(e[:, 0], e[:, 1])
    if abs(X.mean()-20) > 1100 or abs(Y.mean()+60) > 1300: continue
    num = lambda v: float(v) if v not in ('', 'None', 'nan', None) else 0.
    B.append(dict(p=np.stack([X, Y], 1), name=r['name'], lv=num(r['num_floors']), hh=num(r['height'])))
print(len(B), 'outlines')
# the houses the run goes over are built by hand on these outlines (s from, to, t from, to)
ROUTE = [(-411.4, -382.8, -65.4, -28.4), (-377.6, -351.0, -69.0, -30.8), (-344.2, -325.8, -61.0, -29.2), (-325.9, -302.8, -66.6, -27.9), (-302.2, -290.6, -62.6, -28.2), (-288.4, -276.2, -57.0, -26.6)]
SHELL = [(-296., -219., 36., 96., 31.), (-219., -140., 44., 96., 27.)]             # the office block being built on the east side, no roof on it when the heights were taken
WD = dict(trunk=17., primary=15., secondary=10., tertiary=9., residential=5.6, living_street=4.6, unclassified=6., service=4., pedestrian=4., trunk_link=8., primary_link=7., secondary_link=6., tertiary_link=6.)
roads = []
for i, (nd, t) in ways.items():
    k = t.get('highway')
    if k in WD and len([1 for v in nd if v in nodes]) > 1: roads.append((i, k, t.get('name', ''), line(i), int(t.get('layer', '0')) if t.get('layer', '0').lstrip('-').isdigit() else 0))
def bent(g):   # a polyline of the world in s, t
    g = np.concatenate([np.linspace(a, b, max(2, int(np.hypot(*(b-a))/8)+1))[:-1] for a, b in zip(g[:-1], g[1:])]+[g[-1:]]); s, t = road(g[:, 0], g[:, 1]); return np.stack([t, s], 1)
near = [(k, n_, bent(g), l) for i, k, n_, g, l in roads if (np.abs(g[:, 0]) < 330).any() and ((g[:, 1] > -640) & (g[:, 1] < 480)).any()]
street = mask([LineString(g).buffer(WD[k]/2) for k, _, g, _ in near if len(g) > 1]); street |= mask([box(-21.5, SL, 21.5, SH), box(T0, -14., T1, 24.)])
own = np.full((ns, nt), -1, int); hand = mask([box(t0-.5, s0-.5, t1+.5, s1+.5) for s0, s1, t0, t1 in ROUTE]+[box(t0, s0, t1, s1) for s0, s1, t0, t1, _ in SHELL])
bh = {}
for i, b in enumerate(B):
    s, t = road(b['p'][:, 0], b['p'][:, 1])
    if s.max() < SL or s.min() > SH or t.max() < T0 or t.min() > T1: continue
    g_ = Polygon(np.stack([t, s], 1)).buffer(0); m = mask(list(getattr(g_, 'geoms', [g_]))) & ~hand
    if not m.any(): continue
    v = h[m]; p_ = np.nanmean(pr[m]); y = np.nanpercentile(v, 70) if p_ > .3 else (b['lv']*3.2 or b['hh'] or 7.); own[m] = i; h[m] = np.where((np.abs(h[m]-y) > 5) | (p_ <= .3), y, h[m]); bh[i] = y
h = np.nan_to_num(h); pr = np.nan_to_num(pr); built = (((pr > .45) & (h > 2.6) & ~street) | ((own >= 0) & (h > 1.6))) & ~hand; built &= ~(street & (own < 0)); left = built.copy(); lots = []
def cover(m, most, least, spread):
    """greedy rectangles square to the road over a mask, each of one height"""
    for (j, i) in np.argwhere(m):
        if not m[j, i]: continue
        a = h[j, i]; w = d = 1; cw = cd = True; lab = own[j, i]
        while cw or cd:
            if cw:
                c = slice(j, j+d), i+w; ok = i+w < nt and w*R < most and m[c].all() and (own[c] == lab).mean() > .8 and abs(np.median(h[c])-a) < spread; w, cw = (w+1, True) if ok else (w, False)
            if cd:
                c = j+d, slice(i, i+w); ok = j+d < ns and d*R < most and m[c].all() and (own[c] == lab).mean() > .8 and abs(np.median(h[c])-a) < spread; d, cd = (d+1, True) if ok else (d, False)
            a = np.median(h[j:j+d, i:i+w])
        if w*R < least or d*R < least: continue
        m[j:j+d, i:i+w] = False; t, s = T0+i*R, SH-j*R; lots.append([t, t+w*R, s-d*R, s, float(np.percentile(h[j:j+d, i:i+w], 62))])
cover(left, 34., 4.5, 5.); left &= own >= 0; cover(left, 20., 3., 9.)
def merge(L):   # slivers go to the neighbour they share a wall with
    L = np.array(L); live = np.ones(len(L), bool); done = np.zeros(len(L), bool)
    while True:
        ar = (L[:, 1]-L[:, 0])*(L[:, 3]-L[:, 2]); small = live & ~done & ((np.minimum(L[:, 1]-L[:, 0], L[:, 3]-L[:, 2]) < 6) | (ar < 60))
        if not small.any(): return [list(l) for l in L[live]]
        i = np.flatnonzero(small)[np.argmin(ar[small])]; a = L[i]; ux, uz = np.maximum(a[1], L[:, 1])-np.minimum(a[0], L[:, 0]), np.maximum(a[3], L[:, 3])-np.minimum(a[2], L[:, 2])
        ok = live & (np.abs(a[4]-L[:, 4]) < 5) & (ux <= 32) & (uz <= 32) & (ux*uz <= (ar+ar[i])*1.12); ok[i] = False
        if not ok.any(): done[i] = True; continue
        j = np.flatnonzero(ok)[np.argmin((ux*uz/(ar+ar[i]))[ok])]; b = L[j]; w = ar[j]/(ar[j]+ar[i]); L[j] = [min(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), max(a[3], b[3]), b[4]*w+a[4]*(1-w)]; live[i] = False; done[j] = False
lots = merge(lots); fr = [(-27.5, 1), (31., 0)]
for l in lots:   # whoever nearly stands on the building line stands on it
    if -31. < l[1] < -23.5 and not -14 < l[3] < 24: l[1] = -25.5 if l[1] > -26.5 else l[1]
L = np.array(sorted(lots, key=lambda l: (l[2], l[0]))); print(len(L), 'lots; built m2', built.sum()*R*R, 'covered', ((L[:, 1]-L[:, 0])*(L[:, 3]-L[:, 2])).sum())
allL = np.concatenate([L, [[t0, t1, s0, s1, 12.] for s0, s1, t0, t1 in ROUTE], [[t0, t1, s0, s1, y] for s0, s1, t0, t1, y in SHELL]])
top = np.zeros((ns, nt)); who = np.full((ns, nt), -1)
for k in np.argsort(allL[:, 4]): t0, t1, s0, s1, y = allL[k]; c = slice(max(0, int((SH-s1)/R)), int((SH-s0)/R)), slice(max(0, int((t0-T0)/R)), int((t1-T0)/R)); top[c] = y; who[c] = k
def side(k):
    """2 bits a side (+z = south, +x = east, -z = north, -x = west): 0 windows, 1 bare brick, 2 bare plaster, 3 nothing to be seen; and which face a street"""
    t0, t1, s0, s1, y = allL[k]; code = front = 0
    for e, (at_, as_, bt, bs, ot, os_) in enumerate(((t0, s0, t1, s0, 0, -1), (t1, s0, t1, s1, 1, 0), (t1, s1, t0, s1, 0, 1), (t0, s1, t0, s0, -1, 0))):
        u = np.linspace(.08, .92, 9); hs = []
        for o in (1., 2.6): i = ((at_+(bt-at_)*u+ot*o-T0)/R).astype(int).clip(0, nt-1); j = ((SH-(as_+(bs-as_)*u+os_*o))/R).astype(int).clip(0, ns-1); hs.append(np.where(who[j, i] == k, 0, top[j, i]))
        op = ((hs[0] < 1) & (hs[1] < 1)).mean(); shut = (hs[0] > y-.6).mean(); st = 0.
        for o in (3., 5., 7.): i = ((at_+(bt-at_)*u+ot*o-T0)/R).astype(int).clip(0, nt-1); j = ((SH-(as_+(bs-as_)*u+os_*o))/R).astype(int).clip(0, ns-1); st = max(st, street[j, i].mean())
        v = 0 if op > .55 else 3 if shut > .85 else (1 if (k*7+e*3) % 5 == 0 else 2); code |= v << (2*e)
        if v == 0 and st > .5: front |= 1 << e
    return code, front
SF = [side(k) for k in range(len(L))]
# ---------------------------------------------------------------- farther off: true places, true turns
FAR = []
for i, b in enumerate(B):
    g_ = Polygon(b['p']).buffer(0)
    if g_.is_empty or g_.area < 24: continue
    c = g_.centroid; s, t = road(np.array([c.x]), np.array([c.y])); s, t = s[0], t[0]
    if SL-2 < s < SH+2 and T0-2 < t < T1+2: continue
    ds_ = max(SL-s, s-SH, 0); d = math.hypot(ds_, max(T0-t, t-T1, 0)); r_ = g_.minimum_rotated_rectangle; e = np.array(r_.exterior.coords)[:4]; a, w = e[1]-e[0], e[2]-e[1]; la, lw = np.hypot(*a), np.hypot(*w)
    f = math.sqrt(g_.area/(la*lw)); la, lw = la*f, lw*f; v, p_ = tall(*(np.array(g_.representative_point().coords)+np.random.default_rng(i).uniform(-.2, .2, (24, 2))*min(la, lw)).T)
    y = float(np.nanpercentile(v, 70)) if np.isfinite(v).any() and np.nanmean(p_) > .3 else (b['lv']*3.2 or b['hh'] or 6.+(i*7 % 5)*1.4)
    if d > 260 and y < 7.5 and g_.area < 90 or d > 480 and y < 12 and g_.area < 200 or d > 900 and y < 20: continue
    x, z = true(c.x, c.y); ang = math.atan2(a[0], a[1])-TURN; FAR.append((x, z, lw/2, la/2, ang, max(y, 3.), d))   # half width across, half length along the direction `ang` (clockwise from -z)
print(len(FAR), 'far houses')
# ---------------------------------------------------------------- trees, by their green in the picture
A = np.asarray(Image.open(f'{D}/marz.jpg').convert('RGB')).astype(np.float32); la1, lo0, la0, lo1 = 12.962, 77.693, 12.944, 77.705; my = lambda la: np.arcsinh(np.tan(np.radians(la)))
def green(X, Y, box_=False):
    lon, lat = LON0+X/KX, LAT0+Y/KY; ix = (lon-lo0)/(lo1-lo0)*A.shape[1]; iy = (my(la1)-my(lat))/(my(la1)-my(la0))*A.shape[0]; ok = (ix >= 0) & (ix < A.shape[1]) & (iy >= 0) & (iy < A.shape[0]); c = A[iy.clip(0, A.shape[0]-1).astype(int), ix.clip(0, A.shape[1]-1).astype(int)]; return (2*c[..., 1]-c[..., 0]-c[..., 2])*ok, c.sum(-1)/3
from scipy.ndimage import gaussian_filter, maximum_filter
def trees(X, Y, blocked, r_, gap):   # one tree for every `gap` metres of unbroken green, thickest places first
    G, V = green(X, Y); on = ((G > 7) & (V < 128)).astype(np.float32); near_ = gaussian_filter(on, 1.6/r_)*(~blocked); wide = gaussian_filter(on, 3.6/r_); sc = near_+wide+1e-4*np.random.default_rng(1).random(on.shape); n_ = int(gap/r_)|1
    return np.argwhere((sc == maximum_filter(sc, n_)) & (near_ > .55) & (wide > .30)), wide
tr = []; P, wide = trees(WX, WY, (who >= 0) | mask([box(-21., SL, 13., SH), box(T0, -13., T1, 23.), box(-8, 20, 30, 200)]), R, 6.5)
for j, i in P: tr.append((tg[j, i], -(sg[j, i]-S0), 2.4+3.2*float(np.clip((wide[j, i]-.35)/.5, 0, 1))))
fx, fy = np.meshgrid(np.arange(-640, 720, 1.), np.arange(-1150, 480, 1.)); fs, ft = road(fx.ravel(), fy.ravel()); fs, ft = fs.reshape(fx.shape), ft.reshape(fx.shape); P, wide = trees(fx, fy, (fs > SL) & (fs < SH) & (ft > T0) & (ft < T1), 1., 11.)
ftr = [(*true(fx[j, i], fy[j, i]), 2.4+3.2*float(np.clip((wide[j, i]-.35)/.5, 0, 1))) for j, i in P]; print(len(tr), 'trees near', len(ftr), 'far')
# ---------------------------------------------------------------- shops: what kind stands where; names are never taken over
KIND = [('phone', 'electronic|mobile|computer|phone|laptop'), ('food', 'restaurant|cafe|eatery|food|bar\\b|bakery|sweet|dessert|coffee'), ('cloth', 'fashion|apparel|cloth|saree|boutique|shoe'), ('bank', 'bank|financ|loan|atm|gold|insur'), ('med', 'pharm|clinic|dental|hospital|doctor|health|care|lab'), ('class', 'school|education|learning|training|college|class|academy'), ('stay', 'hotel|lodg|resort|hostel|pg\\b'), ('home', 'furnit|hardware|home|tile|kitchen|light'), ('motor', 'vehicle|dealer|motor|auto|bike|tyre'), ('salon', 'salon|beauty|spa|tattoo|barber'), ('travel', 'travel|transport|tour|courier|pack')]
import re
sh = []
for r in csv.DictReader(open(f'{D}/place.csv')):
    X, Y = en(float(r['lon']), float(r['lat']))
    if abs(X-20) > 260 or not -640 < Y < 470: continue
    s, t = road(np.array([X]), np.array([Y])); s, t = float(s[0]), float(t[0]); k = next((i for i, (_, p_) in enumerate(KIND) if re.search(p_, (r['cat'] or '')+' '+r['name'], re.I)), None)
    if SL < s < SH and 18 < abs(t) < 70 and k is not None and float(r['confidence']) > .3: sh.append((t, -(s-S0), k))
sh.sort(key=lambda a: a[1]); print(len(sh), 'shops', np.bincount([a[2] for a in sh]).tolist())
# ---------------------------------------------------------------- out
f = lambda v: f'{v:.1f}'.replace('-0.0', '0.0'); tab = lambda o, doc, name, rows, fm=f: o.write(f'/// {doc}\npub const {name}: [f32; {len(rows)*len(rows[0])}] = [\n'+''.join('    '+', '.join(fm(v) for v in r)+',\n' for r in rows)+']\n\n')
Z = lambda s: -(s-S0); lt = lambda a: (a[0], a[1], Z(a[3]), Z(a[2]))
with open(out, 'w') as o:
    o.write('/// Written by tools/map.py from open map data: the Outer Ring Road at Marathahalli and every house beside it. Do not edit.\n/// (c) OpenStreetMap contributors and Overture Maps Foundation, ODbL; heights Google Open Buildings 2.5D Temporal, CC BY 4.0.\nnamespace atlas\n\n')
    b = []
    for s in np.arange(-805., 596., 8.): x, y, a = at(s); b.append((*true(x, y), a-TURN))
    o.write(f'/// The true line of the road: every 8 m from z = BEND_Z northward, where its middle lies and how far it has turned to the right of -z.\npub const BEND_Z: f32 = {Z(-805.):.1f}\npub const BEND_STEP: f32 = 8.0\n'); tab(o, 'x, z, turn', 'BEND', b, lambda v: f'{v:.4f}')
    tab(o, 'Houses the run goes over: x0, x1, z0, z1 of the real outline', 'RUN', [lt((t0, t1, s0, s1)) for s0, s1, t0, t1 in ROUTE])
    tab(o, 'The office block still being built: x0, x1, z0, z1, height', 'SHELL', [(*lt((t0, t1, s0, s1)), y) for s0, s1, t0, t1, y in SHELL])
    tab(o, 'x0, x1, z0, z1, height, what its four walls are, which of them face a street', 'LOTS', [(*lt(l), l[4], a, b_) for l, (a, b_) in zip(L, SF)])
    tab(o, 'Farther off, already where it is: x, z, half width, half length, turn, height, how far from the near part', 'FAR', FAR, lambda v: f'{v:.2f}')
    tab(o, 'Trees: x, z, how wide the crown', 'TREES', tr); tab(o, 'and farther off', 'WOODS', ftr)
    seg = [(a[0], Z(a[1]), b_[0], Z(b_[1]), WD[k]) for k, nm, g_, l in near if l >= 0 for a, b_ in zip(g_[:-1], g_[1:]) if min(abs(a[0]), abs(b_[0])) > 21 and T0 < a[0] < T1 and T0 < b_[0] < T1 and SL < a[1] < SH and SL < b_[1] < SH]
    tab(o, 'Lanes beside the road: from x z, to x z, how wide', 'LANES', seg)
    fseg = []
    for i, k, nm, g_, l in roads:
        s, t = road(g_[:, 0], g_[:, 1])
        for a in range(len(g_)-1):
            if (SL < s[a] < SH and T0 < t[a] < T1) and (SL < s[a+1] < SH and T0 < t[a+1] < T1) or abs(g_[a]).max() > 1250 or l < 0: continue
            if k in ('service', 'living_street', 'pedestrian') and math.hypot(max(SL-s[a], s[a]-SH, 0), max(T0-t[a], t[a]-T1, 0)) > 150: continue
            fseg.append((*true(*g_[a]), *true(*g_[a+1]), WD[k]))
    tab(o, 'and farther off', 'ROADS', fseg); tab(o, 'Shops: x, z, kind ('+', '.join(f'{i} {k}' for i, (k, _) in enumerate(KIND))+')', 'SHOPS', sh)
print('lanes', len(seg), 'far roads', len(fseg))
if len(sys.argv) > 3:
    from PIL import ImageDraw
    k = 4; im = Image.new('RGB', (int((SH-SL)*k), int((T1-T0)*k)), (40, 40, 44)); d = ImageDraw.Draw(im); P = lambda t, s: ((s-SL)*k, (t-T0)*k)
    for a in seg: d.line([P(a[0], S0-a[1]), P(a[2], S0-a[3])], fill=(90, 90, 96), width=int(a[4]*k))
    d.rectangle([*P(-21, SL), *P(21, SH)], fill=(70, 70, 76)); d.rectangle([*P(T0, -13), *P(T1, 23)], fill=(70, 70, 76))
    for (t0, t1, s0, s1, y), (cd, fr) in zip(L, SF):
        v = min(y/24, 1); d.rectangle([*P(t0, s0), *P(t1, s1)], fill=(int(60+180*v), int(110+60*(1-v)), int(190*(1-v))+30), outline=(0, 0, 0)); d.text(P((t0+t1)/2-1, (s0+s1)/2-2), f'{y:.0f}', fill='white')
        for e, (a, b_) in enumerate((((t0, s0), (t1, s0)), ((t1, s0), (t1, s1)), ((t1, s1), (t0, s1)), ((t0, s1), (t0, s0)))):
            v = cd >> (2*e) & 3
            if v != 3: d.line([P(*a), P(*b_)], fill=(255, 255, 255) if fr >> e & 1 else (120, 255, 120) if v == 0 else (90, 20, 20), width=2)
    for s0, s1, t0, t1 in ROUTE: d.rectangle([*P(t0, s0), *P(t1, s1)], outline=(255, 80, 255), width=3)
    for s0, s1, t0, t1, _ in SHELL: d.rectangle([*P(t0, s0), *P(t1, s1)], outline=(80, 255, 255), width=3)
    for x, z, r_ in tr: d.ellipse([P(x, S0-z)[0]-r_*k, P(x, S0-z)[1]-r_*k, P(x, S0-z)[0]+r_*k, P(x, S0-z)[1]+r_*k], outline=(60, 220, 80))
    for x, z, kk in sh: d.ellipse([P(x, S0-z)[0]-3, P(x, S0-z)[1]-3, P(x, S0-z)[0]+3, P(x, S0-z)[1]+3], fill=[(255, 255, 0), (255, 120, 0), (255, 0, 200)][int(kk) % 3])
    im.save(sys.argv[3])
