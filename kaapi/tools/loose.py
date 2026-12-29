#!/usr/bin/env python3
"""Loose things that can be kicked about: scans from Poly Haven (CC0) and a few turned shapes, small ones sharing one sheet of picture. usage: loose.py POLYHAVEN_CACHE OUT"""
import sys, os, json, math, subprocess, numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
cache, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True); PG = 1024
# name: source, height (or None to keep it), triangles near and far; `prop` = the scanned-prop layer it already has, `at` = its tile on the shared sheet (x, y, w, h)
T = dict(
  l_chair=dict(src='plastic_monobloc_chair_01', near=1500, far=260, prop=0), l_crate=dict(src='plastic_crate_01', near=1600, far=160, prop=4), l_pot=dict(src='planter_pot_clay', near=600, far=110, prop=5),
  l_brass=dict(src='brass_pot_01', near=800, far=140, prop=6), l_jerry=dict(src='plastic_jerrycan', near=800, far=140, prop=7), l_tyre=dict(src='old_tyre', near=800, far=150, prop=8, flat=1), l_box=dict(src='cardboard_box_01', near=600, far=60, prop=12), l_basket=dict(src='wicker_basket_01', near=9000, far=1400, prop=13),
  l_football=dict(src='dirty_football', near=700, far=80, at=(0, 0, 256, 256)), l_tin=dict(src='oil_tin', near=600, far=60, at=(256, 0, 256, 256)), l_gallon=dict(src='plastic_bottle_gallon', near=600, far=80, at=(512, 0, 256, 256)), l_stool=dict(src='wooden_stool_01', near=800, far=120, at=(768, 0, 256, 256)),
  l_jug=dict(src='metal_jug', near=700, far=100, at=(0, 256, 256, 256)), l_can=dict(src='can_rusted', near=300, far=40, at=(256, 256, 128, 128)), l_lime=dict(src='food_lime_01', scan=1, near=160, far=30, at=(384, 256, 128, 128)), l_onion=dict(src='yellow_onion', near=260, far=40, at=(256, 384, 128, 128)), l_apple=dict(src='food_pomegranate_01', near=260, far=40, at=(384, 384, 128, 128)),
  l_bag=dict(src='trashbag', near=900, far=120, at=(512, 256, 256, 256)),
  l_bucket=dict(turn='bucket', near=1500, far=200, at=(768, 256, 256, 256)), l_water=dict(turn='water', near=1700, far=200, at=(0, 512, 256, 256)), l_cone=dict(turn='cone', near=900, far=120, at=(256, 512, 256, 256)), l_mug=dict(turn='mug', near=600, far=80, at=(512, 512, 128, 128)), l_coco=dict(turn='coco', near=360, far=60, at=(640, 512, 128, 128)), l_thali=dict(turn='thali', near=400, far=60, at=(512, 640, 128, 128)),
)
def curl(u, f):
    p = f'{cache}/{f}'
    if not os.path.exists(p) or not os.path.getsize(p): subprocess.run(['curl', '-sSLf', '--retry', '3', '-m', '180', '-o', p, u], check=True)
    return p
def quat(q): x, y, z, w = q; return np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
def scan(n):
    g = json.load(open(curl('https://api.polyhaven.com/files/'+n, n+'.files.json')))['gltf']['1k']['gltf']; gl = json.load(open(curl(g['url'], n+'.gltf'))); inc = g['include']
    buf = [open(curl(next(v['url'] for k, v in inc.items() if k.endswith(b['uri'].split('/')[-1])), n+'_'+b['uri'].split('/')[-1]), 'rb').read() for b in gl['buffers']]
    for k, v in inc.items():
        kind = next((b_ for a_, b_ in (('_diff', 'diff'), ('_col', 'diff'), ('_nor', 'nor'), ('_arm', 'arm'), ('_rough', 'rough'), ('_metal', 'metal')) if a_ in k), None)
        if kind: curl(v['url'], f'{n}_{kind}.jpg')
    def acc(i):
        a = gl['accessors'][i]; bv = gl['bufferViews'][a['bufferView']]; T_ = {5126: '<f4', 5125: '<u4', 5123: '<u2', 5121: 'u1'}[a['componentType']]; k = dict(SCALAR=1, VEC2=2, VEC3=3, VEC4=4)[a['type']]; sz = np.dtype(T_).itemsize*k; st = bv.get('byteStride', sz); o = bv.get('byteOffset', 0)+a.get('byteOffset', 0)
        r = np.frombuffer(buf[bv['buffer']], np.uint8, st*(a['count']-1)+sz, o); return r[(np.arange(a['count'])[:, None]*st+np.arange(sz)).ravel()].view(T_).reshape(-1, k)
    V, N, U, F = [], [], [], []; b = 0; seen = set()
    def visit(i, M):
        nonlocal b; q = gl['nodes'][i]; L = np.eye(4)
        if 'matrix' in q: L = np.array(q['matrix']).reshape(4, 4).T
        else: L[:3, :3] = quat(q.get('rotation', [0, 0, 0, 1]))*np.array(q.get('scale', [1, 1, 1])); L[:3, 3] = q.get('translation', [0, 0, 0])
        M = M@L
        if 'mesh' in q:
            for p in gl['meshes'][q['mesh']]['primitives']:
                a = p['attributes']; v = acc(a['POSITION'])@M[:3, :3].T+M[:3, 3]; n_ = acc(a['NORMAL'])@np.linalg.inv(M[:3, :3]); V.append(v); N.append(n_/np.linalg.norm(n_, axis=1, keepdims=True)); U.append(acc(a['TEXCOORD_0'])); F.append(acc(p['indices']).reshape(-1, 3).astype(int)+b); b += len(v)
        for c in q.get('children', []): visit(c, M)
    top = gl['scenes'][gl.get('scene', 0)]['nodes']; sizes = [(i, gl['nodes'][i].get('name', '')) for i in top]
    visit(top[0], np.eye(4)) if len(top) > 1 and n not in ('plastic_monobloc_chair_01',) else [visit(i, np.eye(4)) for i in top]
    print('  ', n, 'nodes', [s for _, s in sizes][:5], 'tris', sum(map(len, F)))
    get = lambda k: np.asarray(Image.open(f'{cache}/{n}_{k}.jpg').convert('RGB')).astype(np.float32)/255 if os.path.exists(f'{cache}/{n}_{k}.jpg') else None
    a = get('arm')
    if a is None: r, m = get('rough'), get('metal'); a = np.dstack([np.ones(r.shape[:2], np.float32), r[..., 1 if m is not None or r[..., 2].std() > 0 else 0], m[..., 0] if m is not None else np.zeros(r.shape[:2], np.float32)])
    im = [get('diff'), get('nor'), a]; return np.concatenate(V), np.concatenate(N), np.concatenate(U), np.concatenate(F), im
def smooth(prof, n):   # a rounded line through the points: (r, y) with sharp ones given twice
    P = np.array(prof, float); o = [P[0]]
    for a, b_, c in zip(P[:-2], P[1:-1], P[2:]):
        k = .34; o += [b_+(a-b_)*k, b_+(a-b_)*k*.35+(c-b_)*k*.35*0+(b_-b_)*0, b_+(c-b_)*k]
    return np.array(o+[P[-1]])
def lathe(prof, seg=36, squash=1.0):
    P = smooth(prof, 3); d = np.linalg.norm(np.diff(P, axis=0), axis=1); keep = np.r_[True, d > 1e-6]; P = P[keep]; d = np.linalg.norm(np.diff(P, axis=0), axis=1); s = np.r_[0, np.cumsum(d)]/d.sum(); a = np.linspace(0, 2*np.pi, seg+1); t = np.gradient(P, axis=0); nr, ny = t[:, 1], -t[:, 0]; l = np.hypot(nr, ny)+1e-9
    V = np.stack([np.outer(P[:, 0], np.cos(a)), np.repeat(P[:, 1:2], seg+1, 1), np.outer(P[:, 0], np.sin(a))*squash], 2).reshape(-1, 3); N = np.stack([np.outer(nr/l, np.cos(a)), np.repeat((ny/l)[:, None], seg+1, 1), np.outer(nr/l, np.sin(a))], 2).reshape(-1, 3); U = np.stack([np.repeat(a[None]/(2*np.pi), len(P), 0), np.repeat(1-s[:, None], seg+1, 1)], 2).reshape(-1, 2)
    i = np.arange(len(P)-1)[:, None]*(seg+1)+np.arange(seg)[None]; i = i.ravel(); F = np.concatenate([np.stack([i, i+seg+1, i+1], 1), np.stack([i+1, i+seg+1, i+seg+2], 1)]); return V, N, U, F
def tube(P, r, seg=8, uv=(.02, .02)):
    P = np.array(P, float); t = np.gradient(P, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True); up = np.array([.01, .02, 1.]); x = np.cross(t, up); x /= np.linalg.norm(x, axis=1, keepdims=True); y = np.cross(x, t); a = np.linspace(0, 2*np.pi, seg+1); N = (x[:, None]*np.cos(a)[None, :, None]+y[:, None]*np.sin(a)[None, :, None]); V = P[:, None]+N*r; i = (np.arange(len(P)-1)[:, None]*(seg+1)+np.arange(seg)).ravel()
    return V.reshape(-1, 3), N.reshape(-1, 3), np.tile(np.array(uv)+0., (len(P)*(seg+1), 1)), np.concatenate([np.stack([i, i+1, i+seg+1], 1), np.stack([i+1, i+seg+2, i+seg+1], 1)])
def join(*L):
    V, N, U, F = [], [], [], []; b = 0
    for v, n, u, f in L: V.append(v); N.append(n); U.append(u); F.append(f+b); b += len(v)
    return map(np.concatenate, (V, N, U, F))
rs = np.random.default_rng(5)
def noise(h, w, s): return (lambda q: (q-q.mean())/(q.std()+1e-9))(gaussian_filter(rs.standard_normal((h, w)).astype(np.float32), s, mode='wrap'))
def scuffed(h, w, base, rough, dirt=.18, foot=True):   # plastic or tin that has lived in the street: dust settled low, rubs, fine scratches
    c = np.ones((h, w, 3), np.float32)*np.array(base, np.float32); y = np.linspace(0, 1, h)[:, None]; c *= (1+.035*noise(h, w, 9))[..., None]; dust = np.clip((y-.62)/.38, 0, 1)**2*foot*.7+np.clip(noise(h, w, 14)-.9, 0, 1)*.5+np.clip(noise(h, w, 2)-1.7, 0, 1)*.7; k = np.clip(dust*dirt*2.4, 0, .75)[..., None]; c = c*(1-k)+np.array([.50, .41, .31], np.float32)*k
    s = np.zeros((h, w), np.float32)
    for _ in range(46): x0, y0, a, l = rs.uniform(0, w), rs.uniform(0, h), rs.uniform(-.5, .5)+rs.choice([0, 1.57]), rs.uniform(6, 60); t = np.arange(l); s[(y0+np.sin(a)*t).astype(int) % h, (x0+np.cos(a)*t).astype(int) % w] = rs.uniform(.3, 1)
    s = gaussian_filter(s, .6); c = c*(1-.25*s[..., None])+.25*s[..., None]*.9; return np.clip(c, 0, 1), np.clip(rough+.25*k[..., 0]+.15*s+.04*noise(h, w, 5), .08, 1)
def turned(kind):
    seg = 36
    if kind == 'bucket':   # the plastic bucket of every bathroom and every building site
        o = [(0, 0), (.105, 0), (.112, .006), (.118, .05), (.119, .052), (.138, .225), (.139, .226), (.146, .228), (.147, .232), (.141, .236), (.148, .262), (.158, .264), (.160, .272), (.156, .276), (.148, .275), (.143, .262), (.112, .018), (.104, .010), (0, .010)]; b = lathe(o, seg)
        a = np.linspace(0, np.pi, 22); h = tube(np.stack([np.cos(a)*.156, .262-np.sin(a)*.125*.35, np.sin(a)*.150], 1), .0026, 7, (.5, .30)); c, r = scuffed(256, 256, (.93, .93, .93), .36); c[72:80] = .55; r[72:80] = .3; return (*join(b, h), c, r, 0.)
    if kind == 'mug':
        b = lathe([(0, 0), (.044, 0), (.047, .004), (.056, .112), (.059, .114), (.059, .118), (.055, .118), (.044, .010), (0, .008)], 24); a = np.linspace(-1.35, 1.35, 10); h = tube(np.stack([.050+np.cos(a)*.046, .062+np.sin(a)*.036, a*0], 1), .0055, 7, (.5, .3)); c, r = scuffed(128, 128, (.93, .93, .93), .34); return (*join(b, h), c, r, 0.)
    if kind == 'water':   # twenty litres, hoops and all
        o = [(0, .012), (.09, .010), (.120, 0), (.131, .012), (.135, .03)]
        for y in (.07, .125, .18, .235, .29): o += [(.135, y-.016), (.128, y-.006), (.128, y+.006), (.135, y+.016)]
        o += [(.135, .33), (.128, .365), (.10, .405), (.055, .432), (.031, .445), (.029, .470), (.034, .472), (.034, .492), (.030, .495), (0, .495)]
        b = lathe(o, 40); h = tube([[.128, .285, 0], [.150, .275, 0], [.158, .235, 0], [.155, .195, 0], [.128, .180, 0]], .011, 8, (.5, .5)); c, r = scuffed(256, 256, (.30, .56, .82), .20, .10); y = np.linspace(0, 1, 256)[:, None, None]; c *= .82+.30*np.clip(1-abs(y-.35)*2, 0, 1); q = slice(0, 26); c[q] = (.93, .94, .95); r[q] = .4; return (*join(b, h), c, r, 0.)
    if kind == 'cone':
        o = [(0, .03), (.12, .03), (.135, .03), (.034, .690), (.030, .700), (.022, .700), (.02, .69), (0, .60)]; b = lathe(o, 30); s = .20; q = []
        P = np.array([[-s, 0, -s], [s, 0, -s], [s, 0, s], [-s, 0, s]]); top = P*[.97, 1, .97]+[0, .032, 0]
        for i in range(4):
            j = (i+1) % 4; v = np.array([P[i], P[j], top[j], top[i]]); n = np.cross(v[1]-v[0], v[3]-v[0]); n = n/np.linalg.norm(n); n = n if n@v.mean(0) > 0 else -n; f = np.array([[0, 1, 2], [0, 2, 3]]); f = f if np.cross(v[1]-v[0], v[2]-v[0])@n > 0 else f[:, ::-1]; q.append((v, np.tile(n, (4, 1)), np.tile([.5, .985], (4, 1)), f))
        q.append((top, np.tile([0, 1., 0], (4, 1)), np.array([[.1, .97], [.9, .97], [.9, .995], [.1, .995]]), np.array([[0, 2, 1], [0, 3, 2]]))); c, r = scuffed(256, 256, (.90, .25, .07), .45, .30); y = np.linspace(0, 1, 256); L_ = lambda a, b_: (y > a) & (y < b_); w = L_(.22, .36) | L_(.50, .64); d, r2 = scuffed(256, 256, (.88, .87, .83), .35, .30); c[w] = d[w]; r[w] = r2[w]; c[y > .955] *= .16/.5; return (*join(b, *q), c, r, 0.)
    if kind == 'coco':   # a green coconut with its top off, straw hole and all
        b = lathe([(0, 0), (.05, .006), (.084, .05), (.092, .105), (.075, .165), (.046, .190), (.046, .191), (.030, .197), (0, .198)], 22); c, r = scuffed(128, 128, (.42, .52, .20), .5, .1, False); y = np.linspace(0, 1, 128)[:, None, None]; c *= .85+.25*np.clip(noise(128, 128, 6)*.5+.5, 0, 1)[..., None]; c = np.where(y < .20, np.array([.86, .80, .62], np.float32)*(1+.05*noise(128, 128, 2)[..., None]), c); c = np.where(y < .045, .75, c); return (*b, c.astype(np.float32), r, 0.)
    b = lathe([(0, .004), (.13, .004), (.134, .006), (.146, .022), (.150, .024), (.151, .026), (.148, .027), (.134, .010), (.128, .007), (0, .007)], 32); c, r = scuffed(128, 128, (.72, .72, .73), .24, .08, False); return (*b, c, r, 1.)
C = np.zeros((PG, PG, 3), np.float32)+.5; N_ = np.zeros((PG, PG, 4), np.float32)+[.5, .5, .6, 0.]; al = np.ones((PG, PG), np.float32)
for n, o in T.items():
    if 'src' in o:
        v, nn, u, f, im = scan(o['src'])
        if o.get('flat'): v, nn = v[:, [0, 2, 1]]*[1, -1, 1], nn[:, [0, 2, 1]]*[1, -1, 1]
        if 'at' in o:
            x, y, w, h = o['at']; r = lambda a: np.asarray(Image.fromarray((np.clip(a, 0, 1)*255).astype(np.uint8)).resize((w, h), Image.LANCZOS)).astype(np.float32)/255; C[y:y+h, x:x+w] = r(im[0]); q = r(im[1]); a = r(im[2]); N_[y:y+h, x:x+w] = np.dstack([q[..., 0], q[..., 1], a[..., 1], a[..., 2]])
    else:
        v, nn, u, f, c, r, met = turned(o['turn']); x, y, w, h = o['at']; g = np.gradient(gaussian_filter(r, 1)); C[y:y+h, x:x+w] = c; N_[y:y+h, x:x+w] = np.dstack([.5-g[1]*.8, .5+g[0]*.8, r, np.full(r.shape, met)])
    lo, hi = v.min(0), v.max(0); v = v-[(lo[0]+hi[0])/2, lo[1], (lo[2]+hi[2])/2]
    if 'at' in o: x, y, w, h = o['at']; e = 1.5; uu = u-np.floor(u.min(0)+1e-4); u = np.stack([(x+e+np.clip(uu[:, 0], 0, 1)*(w-2*e))/PG, (y+e+np.clip(uu[:, 1], 0, 1)*(h-2*e))/PG], 1)
    V = np.zeros((len(v), 12), np.float32); V[:, :3] = v; V[:, 3:6] = nn; V[:, 6:8] = u; V[:, 8] = 1; V.tofile(f'{out}/{n}.v'); f.astype(np.uint32).tofile(f'{out}/{n}.f')
    json.dump(dict(name=n, parts=[dict(f0=0, nf=len(f), alpha=False, tint=0, imp=1., kind='thing')], near=o['near'], mid=max(o['far'], o['near']*3//8), far=o['far'], tiny=max(24, o['far']//3), joints=[[0, 0, 0]], **(dict(scan=1) if o.get('scan') else {}), **(dict(prop=o['prop']) if 'prop' in o else dict(sheet='loose'))), open(f'{out}/{n}.json', 'w')); print(n, np.round(hi-lo, 3).tolist(), len(f))
Image.fromarray((np.dstack([np.clip(C, 0, 1), al])*255).astype(np.uint8), 'RGBA').save(out+'/loose_c.png'); Image.fromarray((np.clip(N_, 0, 1)*255).astype(np.uint8), 'RGBA').save(out+'/loose_n.png')
