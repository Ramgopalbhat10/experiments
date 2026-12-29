"""The runner's own legs and trunk, seen from the inside: a figure's trousers, shirt and shoes, rounded out for the close camera.
usage: runner_body.py FOLK_WORK [figure]   (after folk.py; writes FOLK_WORK/me.{v,f,json} for folk_pack.mjs)"""
import json, sys, numpy as np
W, src = sys.argv[1], (sys.argv[2:] or ['runner'])[0]
j = json.load(open(f'{W}/{src}.json')); V = np.fromfile(f'{W}/{src}.v', 'f4').reshape(-1, 12); F = np.fromfile(f'{W}/{src}.f', 'u4').reshape(-1, 3).astype(int)


def norm(a): return a/np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)


def mix(a, b):
    """Skin weights half way between two corners: their two strongest bones."""
    ia, ib = a[:, 9].astype(int), b[:, 9].astype(int); out = np.zeros((len(a), 3))
    if (a[:, 10] > 1.5).any() or (b[:, 10] > 1.5).any(): raise SystemExit('skirts are not for this')
    acc = np.zeros((len(a), 64)); r = np.arange(len(a))
    for q, i in ((a, ia), (b, ib)):
        w0, w1 = q[:, 10], q[:, 11]
        for s, w in ((0, w0), (6, w1), (12, 1-w0-w1)): np.add.at(acc, (r, (i >> s) & 63), np.maximum(w, 0))
    o = np.argsort(-acc, 1)[:, :3]; w = np.take_along_axis(acc, o, 1); w /= w.sum(1, keepdims=True)
    return o[:, 0] | (o[:, 1] << 6) | (o[:, 2] << 12), w[:, 0], w[:, 1]


def round_out(v, f, k=.8):
    """One split of every triangle, new points lifted on to the curve the normals describe (Boubekeur's Phong tessellation)."""
    e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1); u, inv = np.unique(e, axis=0, return_inverse=True); inv = inv.reshape(-1)
    a, b = v[u[:, 0]], v[u[:, 1]]; m = (a+b)/2; m[:, 3:6] = norm(m[:, 3:6]); m[:, 6] = np.floor(a[:, 6]) + np.clip(m[:, 6]-np.floor(a[:, 6]), 0, .9999)
    pa = m[:, :3]-((m[:, :3]-a[:, :3])*a[:, 3:6]).sum(1, keepdims=True)*a[:, 3:6]; pb = m[:, :3]-((m[:, :3]-b[:, :3])*b[:, 3:6]).sum(1, keepdims=True)*b[:, 3:6]
    m[:, :3] = m[:, :3]*(1-k)+(pa+pb)/2*k; m[:, 9], m[:, 10], m[:, 11] = mix(a, b); n = len(f); x, y, z = (inv[i*n:(i+1)*n]+len(v) for i in range(3))
    return np.concatenate([v, m]), np.concatenate([np.stack(t, 1) for t in ((f[:, 0], x, z), (x, f[:, 1], y), (z, y, f[:, 2]), (x, y, z))])


def stiff(v):
    """A shoe goes with the foot; only its collar gives with the shin. (Left as skinned, a pointed foot bends the heel like a banana.)"""
    i = v[:, 9].astype(int); acc = np.zeros((len(v), 64)); r = np.arange(len(v)); k = np.clip((v[:, 1]-.085)/.07, 0, 1); k = k*k*(3-2*k)
    for s, w in ((0, v[:, 10]), (6, v[:, 11]), (12, 1-v[:, 10]-v[:, 11])): np.add.at(acc, (r, (i >> s) & 63), np.maximum(w, 0))
    for shin, foot in ((3, 4), (7, 8)): acc[:, foot] += acc[:, shin]*(1-k); acc[:, shin] *= k
    o = np.argsort(-acc, 1)[:, :3]; w = np.take_along_axis(acc, o, 1); w /= w.sum(1, keepdims=True)
    return o[:, 0] | (o[:, 1] << 6) | (o[:, 2] << 12), w[:, 0], w[:, 1]


vs, fs, parts, nv, nf = [], [], [], 0, 0
for p in j['parts']:
    f = F[p['f0']:p['f0']+p['nf']]; y = V[f][:, :, 1]
    if p['kind'] not in ('cloth', 'skin'): continue
    if p['kind'] == 'skin':
        f = f[y.max(1) < .30]
        if len(f) < 50: continue
    legs = p['kind'] == 'cloth' and y.min() < .3 and y.max() > .8; split = 2 if legs else 0   # the trousers
    ids, inv = np.unique(f, return_inverse=True); v, f = V[ids].astype('f8'), inv.reshape(-1, 3)
    if legs:
        # the cloth is stored with creases across texture seams: smooth normals by place before rounding
        key = np.unique(np.round(v[:, :3], 4), axis=0, return_inverse=True)[1].reshape(-1); acc = np.zeros((key.max()+1, 3)); np.add.at(acc, key, v[:, 3:6]); v[:, 3:6] = norm(acc[key])
    if p['kind'] == 'cloth' and y.max() < .3:     # the shoes: rounded by the normals of the place, so that no seam opens, and shaded with their own
        key = np.unique(np.round(v[:, :3], 4), axis=0, return_inverse=True)[1].reshape(-1); acc = np.zeros((key.max()+1, 3)); np.add.at(acc, key, v[:, 3:6]); s = v.copy(); s[:, 3:6] = norm(acc[key]); g = f
        for q in range(2):
            s, g2 = round_out(s, g, .62); v, _ = round_out(v, g, 0); v[:, :3] = s[:, :3]; g = g2
        f = g
        v[:, 9], v[:, 10], v[:, 11] = stiff(v)
    for _ in range(split): v, f = round_out(v, f)
    if legs: v[:, 6] = v[:, 6] % 1+2; p = {**p, 'tint': 2}   # so that the game can say how dark the denim is
    vs.append(v); fs.append(f+nv); parts.append({**p, 'f0': nf, 'nf': len(f), 'imp': 1.0}); nv += len(v); nf += len(f); print(p['kind'], p['tint'], len(v), 'v', len(f), 't')
np.concatenate(vs).astype('f4').tofile(f'{W}/me.v'); np.concatenate(fs).astype('u4').tofile(f'{W}/me.f'); json.dump({**j, 'name': 'me', 'near': 46000, 'far': 2500, 'parts': parts}, open(f'{W}/me.json', 'w'))
