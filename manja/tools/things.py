#!/usr/bin/env python3
"""Street things from openly licensed glTF models: filtered, scaled, turned to face +z, atlased. usage: things.py MPFB2_DIR MH_ASSETS_DIR GLB_DIR WORK_DIR [only]"""
import sys, os, json, io, math, struct, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from folk import *
GL = sys.argv[3]
def glb(path):
    b = open(path, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; g = json.loads(b[20:20+n]); bin_ = b[20+n+8:]
    def acc(i):
        a = g['accessors'][i]; bv = g['bufferViews'][a['bufferView']]; T = {5126: '<f4', 5125: '<u4', 5123: '<u2', 5121: 'u1', 5122: '<i2', 5120: 'i1'}[a['componentType']]; k = dict(SCALAR=1, VEC2=2, VEC3=3, VEC4=4)[a['type']]; sz = np.dtype(T).itemsize*k; st = bv.get('byteStride') or sz; o = bv.get('byteOffset', 0)+a.get('byteOffset', 0)
        r = np.frombuffer(bin_, np.uint8, st*(a['count']-1)+sz, o); ix_ = (np.arange(a['count'])[:, None]*st+np.arange(sz)).ravel(); r = r[ix_].view(T).reshape(-1, k); return r/float(np.iinfo(T).max) if a.get('normalized') else r
    im = {}
    def image(t):
        i = g['textures'][t['index']]['source']
        if i not in im: bv = g['bufferViews'][g['images'][i]['bufferView']]; im[i] = np.asarray(Image.open(io.BytesIO(bin_[bv.get('byteOffset', 0):bv.get('byteOffset', 0)+bv['byteLength']])).convert('RGBA')).astype(np.float32)/255
        return im[i]
    prims = []
    def visit(i, M):
        n = g['nodes'][i]
        if 'matrix' in n: L = np.array(n['matrix'], float).reshape(4, 4).T
        else:
            x, y, z, w = n.get('rotation', [0, 0, 0, 1]); R = np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])*np.array(n.get('scale', [1, 1, 1])); L = np.eye(4); L[:3, :3] = R; L[:3, 3] = n.get('translation', [0, 0, 0])
        M = M@L
        if 'mesh' in n:
            for p in g['meshes'][n['mesh']]['primitives']:
                if p.get('mode', 4) != 4: continue
                a = p['attributes']; v = acc(a['POSITION'])@M[:3, :3].T+M[:3, 3]; q = norm(acc(a['NORMAL'])@np.linalg.inv(M[:3, :3])) if 'NORMAL' in a else None; f = acc(p['indices']).reshape(-1, 3).astype(int) if 'indices' in p else np.arange(len(v)).reshape(-1, 3); f = f[:, ::-1] if np.linalg.det(M[:3, :3]) < 0 else f
                prims.append(dict(name=n.get('name', '')+'|'+g['meshes'][n['mesh']].get('name', ''), v=v, n=q, uv=(acc(a['TEXCOORD_0']) if 'TEXCOORD_0' in a else np.zeros((len(v), 2)))*[1, -1]+[0, 1], f=f, m=p.get('material')))
        for c in n.get('children', []): visit(c, M)
    for r in g['scenes'][g.get('scene', 0)]['nodes']: visit(r, np.eye(4))
    mats = []
    for m in g.get('materials', []):
        pb = m.get('pbrMetallicRoughness', {}); sg = m.get('extensions', {}).get('KHR_materials_pbrSpecularGlossiness'); fac = pb.get('baseColorFactor', [1, 1, 1, 1]); tx = pb.get('baseColorTexture'); mr = pb.get('metallicRoughnessTexture'); met, ro = pb.get('metallicFactor', 1.), pb.get('roughnessFactor', 1.)
        if sg: fac = sg.get('diffuseFactor', [1, 1, 1, 1]); tx = sg.get('diffuseTexture'); mr = None; met = 0.; ro = 1-sg.get('glossinessFactor', .4)*.6
        c = image(tx).copy() if tx else np.ones((4, 4, 4), np.float32); c[..., :3] = srgb(np.clip(lin(c[..., :3])*np.array(fac[:3], np.float32), 0, 1)); c[..., 3] *= fac[3]
        r = None
        if mr: t = image(mr); r = np.dstack([np.clip(t[..., 1]*ro, .05, 1), np.clip(t[..., 2]*met, 0, 1)]).astype(np.float32)
        nt = m.get('normalTexture'); mats.append(dict(name=m.get('name', ''), c=c, r=r, rough=ro, met=met, n=image(nt) if nt else None, a=m.get('alphaMode', 'OPAQUE')))
    return prims, mats
T = dict(   # file, drop / keep patterns, length along an axis in metres, turn about y (degrees), triangles near and far
  bike=dict(drop='ground', size=('z', 1.98), near=11000, far=1300, dull=1.),
  scooter=dict(size=('z', 1.76), near=9000, far=1100, rough=.45),
  auto=dict(size=('z', 2.66), turn=180, near=7600, far=1300, tall=1.13),
  ambassador=dict(size=('x', 4.35), turn=-90, near=9000, far=1200),
  zebu=dict(drop='Object_5', size=('y', 1.52), near=7000, far=900, cow=True),
  cycle=dict(size=('x', 1.80), turn=90, near=7500, far=900),
  fruit=dict(size=('y', 2.05), near=4800, far=900),
  foodcart=dict(keep='checker', size=('y', 2.05), near=7000, far=1000),
  epole=dict(size=('y', 8.2), near=3400, far=500),
  charpai=dict(size=('x', 1.85), near=3200, far=260),
  postbox=dict(size=('y', 1.45), near=1300, far=250),
  sack=dict(size=('y', .78), near=700, far=120), sack2=dict(size=('y', .74), near=700, far=120),
  trash=dict(size=('z', 2.6), near=5200, far=700, rough=.8),
  tarp=dict(size=('x', .95), near=900, far=140, rough=.45),
  tank=dict(size=('y', 1.55), near=1500, far=300),
  barricade=dict(size=('x', 2.0), near=1500, far=400),
  bat=dict(size=('z', .86), near=300, far=60),
  palm=dict(file='palm2', size=('y', 9.6), near=9500, far=1700, leaf=.45),
  banyan=dict(size=('y', 10.5), near=15000, far=3000, leaf=.45),
  sand=dict(size=('x', 2.6), near=2600, far=300, rough=.95, tall=.92), rubble=dict(size=('x', 2.0), near=16000, far=600, rough=.9),
)
def thing(name, o):
    prims, mats = glb(f"{GL}/{o.get('file', name)}.glb"); al = lambda p: p['name']+' '+(mats[p['m']]['name'] if p['m'] is not None else '')
    prims = [p for p in prims if not (o.get('drop') and re.search(o['drop'], al(p))) and not (o.get('keep') and not re.search(o['keep'], al(p)))]
    if o.get('cow'):   # the scan lies on its side: stand it up by the ground patch it came with
        g_ = [p for p in glb(f'{GL}/{name}.glb')[0] if 'Object_5' in p['name'] or len(p['f']) < 60][0]; n = norm(np.cross(g_['v'][g_['f'][:, 1]]-g_['v'][g_['f'][:, 0]], g_['v'][g_['f'][:, 2]]-g_['v'][g_['f'][:, 0]]).sum(0)); A = np.concatenate([p['v'] for p in prims]); n = n if (A.mean(0)-g_['v'].mean(0))@n > 0 else -n; R = aim(n, UP)
        for p in prims: p['v'] = p['v']@R.T; p['n'] = p['n']@R.T
        A = np.concatenate([p['v'] for p in prims]); c = A-A.mean(0); w_, u_ = np.linalg.eigh(np.cov(c[:, [0, 2]].T)); d = u_[:, 1]; a = math.atan2(d[0], d[1]); R = rot(UP, -a)
        for p in prims: p['v'] = p['v']@R.T; p['n'] = p['n']@R.T
        A = np.concatenate([p['v'] for p in prims]); cut = A[:, 1].min()+np.ptp(A[:, 1])*.052   # and saw it off its base
        for p in prims: p['f'], p['v'], p['n'], p['uv'] = compact(p['f'][p['v'][p['f']][:, :, 1].min(1) > cut], p['v'], p['n'], p['uv'])
    if o.get('cow'):   # what is left of the grass between the hooves
        A = np.concatenate([p['v'] for p in prims]); y0, H = A[:, 1].min(), np.ptp(A[:, 1])/1.52; leg = A[(A[:, 1] > y0+.13*H) & (A[:, 1] < y0+.17*H)][:, [0, 2]]; C = leg[[leg[:, 0].argmin(), leg[:, 0].argmax(), leg[:, 1].argmin(), leg[:, 1].argmax()]]
        for _ in range(12): k_ = np.linalg.norm(leg[:, None]-C[None], axis=2).argmin(1); C = np.array([leg[k_ == i].mean(0) if (k_ == i).any() else C[i] for i in range(4)])
        print('hooves', np.round((C-C.mean(0))/H, 2).tolist())
        for p in prims: m_ = p['v'][p['f']].mean(1); far_ = np.linalg.norm(m_[:, None][:, :, [0, 2]]-C[None], axis=2).min(1); p['f'], p['v'], p['n'], p['uv'] = compact(p['f'][~((m_[:, 1] < y0+.11*H) & (far_ > .075*H))], p['v'], p['n'], p['uv'])
    if name in ('rubble', 'sand'):   # the scans come on a disc of somebody else's ground: keep the heap and a ragged skirt
        A = np.concatenate([p['v'] for p in prims]); lo_, hi_ = A.min(0), A.max(0); c_ = (lo_+hi_)/2; R_ = (hi_-lo_)[[0, 2]].max()/2; H_ = hi_[1]-lo_[1]; edge = .66 if name == 'rubble' else .84
        for p in prims:
            m_ = p['v'][p['f']].mean(1); r_ = np.hypot(m_[:, 0]-c_[0], m_[:, 2]-c_[2])/R_; an_ = np.arctan2(m_[:, 2]-c_[2], m_[:, 0]-c_[0]); rag = edge+.07*np.sin(an_*5+1)+.05*np.sin(an_*11)+.03*np.sin(an_*23+2)
            q_ = p['v']; rv = np.hypot(q_[:, 0]-c_[0], q_[:, 2]-c_[2])/R_; av = np.arctan2(q_[:, 2]-c_[2], q_[:, 0]-c_[0]); rg = edge+.07*np.sin(av*5+1)+.05*np.sin(av*11)+.03*np.sin(av*23+2); q_[:, 1] -= np.clip((rv-rg*.72)/(rg*.28), 0, 1)**2*H_*.14   # its rim goes under the road
            p['f'], p['v'], p['n'], p['uv'] = compact(p['f'][r_ < rag], q_, p['n'], p['uv'])
    a = math.radians(o.get('turn', 0)); R = rot(UP, a) if a else np.eye(3)
    for p in prims: p['v'] = p['v']@R.T; p['n'] = p['n']@R.T if p['n'] is not None else vnorm(p['v'], p['f'])
    A = np.concatenate([p['v'] for p in prims]); lo, hi = A.min(0), A.max(0); ax_, sz = o['size']; axn = 'xyz'.index(ax_); ext = (hi-lo) if not a else (hi-lo); k = sz/ext[axn if not a or abs(o.get('turn', 0)) == 180 else (2-axn if axn != 1 else 1)]; c = np.array([(lo[0]+hi[0])/2, lo[1], (lo[2]+hi[2])/2]); parts = []; by = {}
    for p in prims: by.setdefault(p['m'], []).append(p)
    for m, L in by.items():
        b = 0; V, N_, U, F = [], [], [], []
        for p in L: V.append((p['v']-c)*k*[1, o.get('tall', 1), 1]); N_.append(p['n']); U.append(p['uv']); F.append(p['f']+b); b += len(p['v'])
        V, N_, U, F = map(np.concatenate, (V, N_, U, F)); M = mats[m] if m is not None else dict(c=np.ones((4, 4, 4), np.float32)*.6, r=None, rough=.6, met=0, n=None, a='OPAQUE', name='')
        isa = bool(M['a'] != 'OPAQUE' and (M['c'][..., 3] < .5).mean() > .02 or o.get('leaf') and re.search('leaf|leaves|branch|vine|Tree_[234]|cap', M['name'], re.I))
        sp = np.ptp(U, axis=0); U = U/np.maximum(sp/3, 1); t = M['c'] if min(M['c'].shape[:2]) >= 8 else np.tile(M['c'], (8, 8, 1))[:32, :32]; f = F
        P = Part(V, f, U, np.eye(NB)[np.zeros(len(V), int)], t, 300, 'leaf' if isa and o.get('leaf') else 'thing', alpha=isa, nrm=M['n'], rough=o.get('rough', M['rough']), sss=M['met'] if M['r'] is None else 0, bump=.25 if M['n'] is None else 0); P.n0 = N_; P.rtex = M['r'] if 'rough' not in o else None
        P.whole = True if M['name'] or True else False; ar = np.linalg.norm(np.cross(V[f[:, 1]]-V[f[:, 0]], V[f[:, 2]]-V[f[:, 0]]), axis=1).sum()/2; ub = np.ptp(U, axis=0); P.whole = float(np.clip(math.sqrt(ar)*420, 24, 900)); P.uvspan = [float(x) for x in ub]; P.imp = 1.; parts.append(P)
    if len(parts) == 1: parts[0].whole = 1010
    print(name, 'size', np.round((hi-lo)*k, 2), [(mats[m]['name'][:14] if m is not None else None, len(P.f), int(P.whole), np.round(P.uvspan, 1).tolist(), P.alpha) for (m, _), P in zip(by.items(), parts)], flush=True)
    atlas(parts, name, dict(near=o['near'], far=o['far'], **(dict(scan=1) if name in ('rubble', 'sand') else {}), joints=[[0, 0, 0]]*NB), density=1.0 if len(parts) == 1 else 1.6)
if __name__ == '__main__':
    only = sys.argv[5:] or list(T)
    def one(n):
        import traceback
        try: thing(n, T[n])
        except Exception: traceback.print_exc(); print('FAILED', n)
    from multiprocessing import get_context
    with get_context('fork').Pool(4) as p: p.map(one, only, 1)
    json.dump(list(T), open(work+'/things.json', 'w'))
