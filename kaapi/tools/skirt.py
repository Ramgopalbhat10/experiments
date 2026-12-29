#!/usr/bin/env python3
"""Mark cloth that hangs from the hips, so the game drapes it over both legs instead of weighting it to them. usage: skirt.py FOLK_WORK
A marked vertex carries 2 + (how much of it is skirt) where its first weight was; below the hips src/folk.blood works out the rest."""
import sys, json, numpy as np
HANGS = dict(m_kurta=(2,), m_old=(0, 2), w_sari=(0, 2), w_sari2=(0, 2), w_kameez=(2, 3), w_kameez2=(2, 3), w_abaya=(0,), g_frock=(2,))
UNDER = dict(m_kurta=(0, 1), w_kameez=(0, 1), w_kameez2=(0, 1), g_frock=(0, 1))   # trousers beneath a long hem
def mark(work, name, bones):
    if name not in HANGS: return
    j = json.load(open(f'{work}/{name}.json')); V = np.fromfile(f'{work}/{name}.v', np.float32).reshape(-1, 12); F = np.fromfile(f'{work}/{name}.f', np.uint32).reshape(-1, 3); py = j['joints'][bones.index('pelvis')][1]
    legs = np.array([b.startswith(('thigh', 'calf', 'foot', 'ball')) for b in bones]+[False]*64); arms = np.array([b.startswith(('upperarm', 'lowerarm', 'hand')) for b in bones]+[False]*64); done = 0
    for k in HANGS[name]:
        p = j['parts'][k]; q = np.unique(F[p['f0']:p['f0']+p['nf']]); q = q[V[q, 10] < 1.5]; v = V[q]; t = np.clip((py+.10-v[:, 1])/(.14 if k == HANGS[name][0] else .42), 0, 1); t = t*t*(3-2*t)*(1 if k == HANGS[name][0] else .8)
        i = v[:, 9].astype(int); B = np.stack([i & 63, (i >> 6) & 63, (i >> 12) & 63], 1); w = np.stack([v[:, 10], v[:, 11], 1-v[:, 10]-v[:, 11]], 1); w = np.where(legs[B], 0, w)
        t = np.where((arms[B]*w).max(1) > .05, 0, t); o = np.argsort(-w, 1)[:, :2]; b = np.take_along_axis(B, o, 1); u = np.take_along_axis(w, o, 1); s = u.sum(1); b[s < 1e-4] = bones.index('pelvis'); a = np.where(s < 1e-4, 1, u[:, 0]/np.maximum(s, 1e-4)); m = t > .002
        v[m, 9] = (b[:, 0]+b[:, 1]*64)[m]; v[m, 10] = 2+t[m]; v[m, 11] = a[m]; V[q] = v; done += int(m.sum())
    if name in UNDER and V[:, 10].max() > 1.5:   # draw them in where the hem covers them
        p = j['parts'][HANGS[name][0]]; hem = np.percentile(V[np.unique(F[p['f0']:p['f0']+p['nf']]), 1], 1)
        for k in UNDER[name]:
            p = j['parts'][k]; q = np.unique(F[p['f0']:p['f0']+p['nf']]); v = V[q]; sd = 'l' if v[:, 0].mean() > 0 else 'r'; a, b = (np.array(j['joints'][bones.index(n+sd)]) for n in ('calf_', 'foot_')); h = np.array(j['joints'][bones.index('thigh_'+sd)])
            y = v[:, 1]; c = np.where((y > a[1])[:, None], a+(h-a)*((y-a[1])/(h[1]-a[1]))[:, None], a+(b-a)*((a[1]-y)/(a[1]-b[1]))[:, None]); g = np.clip((y-hem+.015)/.07, 0, 1); d = v[:, [0, 2]]-c[:, [0, 2]]; l = np.linalg.norm(d, axis=1); lim = np.where(l > .058, .058+(l-.058)*.25, l); v[:, [0, 2]] = c[:, [0, 2]]+d*(1+g*(lim/np.maximum(l, 1e-6)-1))[:, None]; V[q] = v
    V.tofile(f'{work}/{name}.v'); print(name, 'skirt', done)
def pose(P, N, id_, w0, w1, J, G, O, names):
    """The same drape in numpy, for previews: rotations G and origins O a bone, columns first."""
    ix = names.index; at = lambda b, p: (p-J[b])@G[b].T+O[b]; di = lambda b, n: n@G[b].T; sm = lambda a, b, x: (lambda t: t*t*(3-2*t))(np.clip((x-a)/(b-a), 0, 1)); y = P[:, 1]; pe = ix('pelvis'); L = []
    for s in 'lr':
        h, k, a = ix('thigh_'+s), ix('calf_'+s), ix('foot_'+s); X = np.where((y > J[k][1])[:, None], J[h]+(J[k]-J[h])*((J[h][1]-y)/(J[h][1]-J[k][1]))[:, None], J[k]+(J[a]-J[k])*((J[k][1]-y)/(J[k][1]-J[a][1]))[:, None]); b = .72*sm(J[k][1]+.07, J[k][1]-.07, y)[:, None]; f = lambda p, d: d(h, p)*(1-b)+d(k, p)*b; L.append((f(P, at), f(N, di), f(X, at), X))
    fw = G[pe][:, 2]; dl = ((L[0][2]-L[1][2])@fw); zn = np.clip((P[:, 2]-(L[0][3][:, 2]+L[1][3][:, 2])/2)/.13, -1, 1); wl = sm(-.5, .5, P[:, 0]/.22+1.5*np.clip(dl/.10, -1, 1)*zn)[:, None]; hy = J[ix('thigh_l')][1]; dn = sm(hy+.04, hy-.22, y)[:, None]; t = (w0-2)[:, None]; b0, b1 = id_ & 63, (id_ >> 6) & 63
    up = lambda p, tr: np.einsum('nij,nj->ni', G[b0], p-(J[b0] if tr else 0))*w1[:, None]+np.einsum('nij,nj->ni', G[b1], p-(J[b1] if tr else 0))*(1-w1)[:, None]+((O[b0]*w1[:, None]+O[b1]*(1-w1)[:, None]) if tr else 0)
    mix = lambda k, base, u: u*(1-t)+(base*(1-dn)+(L[0][k]*wl+L[1][k]*(1-wl))*dn)*t
    return mix(0, at(pe, P), up(P, True)), mix(1, di(pe, N), up(N, False))
if __name__ == '__main__':
    r = json.load(open(sys.argv[1]+'/rig.json'))
    for n in r['figures']: mark(sys.argv[1], n, r['bones'])
