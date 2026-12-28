#!/usr/bin/env python3
"""What the shops sell, by the shelf: 84 cm of packets, jars, bottles, steel, folded cloth, bangles, kites, strings of sachets. usage: goods.py SHEET.png (goods.html, drawn) OUT"""
import sys, json, math, numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
sheet, out = sys.argv[1:3]; W = .84; rg = np.random.default_rng(4)
class Made:
    def __init__(s): s.V, s.N, s.U, s.F, s.n = [], [], [], [], 0
    def add(s, v, n, u, f): s.V.append(np.asarray(v, float)); s.N.append(np.asarray(n, float)); s.U.append(np.asarray(u, float)); s.F.append(np.asarray(f)+s.n); s.n += len(v)
    def quad(s, p, a, b, cell, n=None, fx=0):   # p corner, a across, b up; picture upright on it
        p, a, b = map(lambda q: np.asarray(q, float), (p, a, b)); n = np.cross(a, b) if n is None else np.asarray(n, float); n = n/np.linalg.norm(n); x0, y0, x1, y1 = cell; s.add([p, p+a, p+a+b, p+b], np.tile(n, (4, 1)), [[x0, y1], [x1, y1], [x1, y0], [x0, y0]], [[0, 1, 2], [0, 2, 3]] if np.cross(a, b)@n > 0 else [[0, 2, 1], [0, 3, 2]])
    def box(s, x, y, z, w, h, d, cell, yaw=0.):   # stands at x, y with its face at z towards +z
        c, q = math.cos(yaw), math.sin(yaw); r = np.array([c, 0, -q]); f = np.array([q, 0, c]); u = np.array([0, 1., 0]); o = np.array([x, y, z]); x0, y0, x1, y1 = cell; e = (x1-x0)*.045
        s.quad(o-r*w/2, r*w, u*h, cell); s.quad(o+r*w/2, -f*d, u*h, (x1-e, y0, x1-e*.4, y1), r); s.quad(o-r*w/2-f*d, f*d, u*h, (x0+e*.4, y0, x0+e, y1), -r); s.quad(o-r*w/2+u*h, r*w, -f*d, (x0, y0+e*.4, x1, y0+e), u)
    def pillow(s, x, y, z, w, h, t, cell, tilt=0., back=False):   # a bag of air: flat seams, fat middle
        m = 5; gx, gy = np.meshgrid(np.linspace(-1, 1, m), np.linspace(0, 1, m)); b = (1-gx**4)*np.sin(np.clip(gy, .06, .94)*math.pi)**.6*t; b[(gy < .05) | (gy > .95)] = 0; crease = .003*np.sin(gx*9+y*50)*(np.abs(gy-.5)*2)**2
        for sg in ((1, -1) if back else (1,)):
            v = np.stack([x+gx*w/2*(1-.05*np.sin(gy*math.pi)), y+gy*h, z+(b*sg+crease)+tilt*(gy-1)*h], -1); dx = np.gradient(v, axis=1); dy = np.gradient(v, axis=0); n = np.cross(dx, dy)*sg; n /= np.linalg.norm(n, axis=-1, keepdims=True)+1e-9; x0, y0, x1, y1 = cell; u = np.stack([x0+(x1-x0)*(gx*sg+1)/2, y1+(y0-y1)*gy], -1); i = (np.arange(m-1)[:, None]*m+np.arange(m-1)).ravel(); f = np.concatenate([np.stack([i, i+1, i+m+1], 1), np.stack([i, i+m+1, i+m], 1)]); s.add(v.reshape(-1, 3), n.reshape(-1, 3), u.reshape(-1, 2), f if sg > 0 else f[:, ::-1])
    def turn(s, x, y, z, prof, seg=14, around=2, ax='y'):   # prof: rows of (radius, height, cell or None to go on with the last), the cell wrapped round between its rows
        a = np.linspace(0, 2*math.pi, seg+1); P = [(r, h) for r, h, *_ in prof]
        for i in range(len(prof)-1):
            c = prof[i][2]; (r0, h0), (r1, h1) = P[i], P[i+1]; l = math.hypot(r1-r0, h1-h0)
            if l < 1e-6: continue
            nr, ny = (h1-h0)/l, -(r1-r0)/l; x0, y0, x1, y1 = c; k = np.abs((a/(2*math.pi)*around) % 2-1); u = x0+(x1-x0)*(.02+.96*k) if around > 1 else x0+(x1-x0)*(.02+.96*a/(2*math.pi)); vv = prof[i][3] if len(prof[i]) > 3 else (0, 1); V = []; N = []; U = []
            for r, h, t in ((r0, h0, vv[0]), (r1, h1, vv[1])): q = np.stack([np.cos(a)*r, np.full(seg+1, h), np.sin(a)*r], 1); m = np.stack([np.cos(a)*nr, np.full(seg+1, ny), np.sin(a)*nr], 1); V.append(q); N.append(m); U.append(np.stack([u, np.full(seg+1, y1+(y0-y1)*(.02+.96*t))], 1))
            V, N, U = map(np.concatenate, (V, N, U)); 
            if ax == 'x': V = V[:, [1, 0, 2]]; N = N[:, [1, 0, 2]]
            j = np.arange(seg); f = np.concatenate([np.stack([j, j+seg+1, j+1], 1), np.stack([j+1, j+seg+1, j+seg+2], 1)]); f = f if ax == 'y' else f[:, ::-1]; s.add(V+[x, y, z], N, U, f)
    def save(s, name, near=0):
        V, N, U, F = np.concatenate(s.V), np.concatenate(s.N), np.concatenate(s.U), np.concatenate(s.F); A = np.zeros((len(V), 12), np.float32); A[:, :3] = V; A[:, 3:6] = N; A[:, 6:8] = np.clip(U, .001, .999); A[:, 8] = 1; A.tofile(f'{out}/{name}.v'); F.astype(np.uint32).tofile(f'{out}/{name}.f'); n = len(F)
        json.dump(dict(name=name, parts=[dict(f0=0, nf=n, alpha=False, tint=0, imp=1., kind='thing')], near=n, mid=n*2//3, far=n//4, tiny=60, joints=[[0, 0, 0]], sheet='goods'), open(f'{out}/{name}.json', 'w')); print(name, len(V), n, np.round(V.min(0), 2), np.round(V.max(0), 2))
def tile(i, x0=0., y0=0., x1=1., y1=1.): c, r = i % 8, i//8; e = .012; return ((c+e+x0*(1-2*e))/8, (r+e+y0*(1-2*e))/8, (c+e+x1*(1-2*e))/8, (r+e+y1*(1-2*e))/8)
def sw(k): c, r = k % 4, k//4; return tile(57, c/4+.05, r/4+.05, c/4+.20, r/4+.20)
STEEL = tile(56); G = Made
for v in range(2):   # packets: each kind has a few faces side by side, stacked as high as they will go
    g = G(); x = -W/2; k = [3, 0, 10, 22, 17, 7, 13, 4, 20][v*4:]+[1, 11, 25, 8, 27, 24, 5, 30]
    while x < W/2-.05:
        i = k.pop(0); w = rg.uniform(.055, .115); h = w*rg.uniform(.75, 1.7); n = rg.integers(1, 4); up = max(1, int(.33/h)); up = rg.integers(max(1, up-1), up+1); d = rg.uniform(.10, .17); bag = i in (10, 17, 25, 22) and w > .08
        for a in range(n):
            if x+w > W/2+.01: break
            for b in range(up if a or up < 2 else max(1, up-rg.integers(0, 2))):
                if bag and b == 0: g.box(x+w/2, 0, .10+rg.uniform(-.006, .006), w*.96, min(h*1.3, .32), d, tile(i), rg.uniform(-.05, .05)); break
                g.box(x+w/2+rg.uniform(-.002, .002), b*h, .10+rg.uniform(-.008, .008), w*.985, h*.99, d, tile(i), rg.uniform(-.04, .04))
            x += w
        x += rg.uniform(.004, .02)
    g.save(f's_pack{v+1}')
for v in range(2):   # jars with coloured lids, sweets and lentils in them
    g = G(); x = -W/2+.062; i = v*4
    while x < W/2-.04:
        r = rg.uniform(.050, .060); h = rg.uniform(.17, .23); c = tile(32+i % 8); lid = sw([0, 1, 2, 3, 0, 9, 2, 1][i % 8]); full = rg.uniform(.72, .98); z = rg.uniform(-.01, .01)
        g.turn(x, 0, z+.03, [(0, .001, c), (r*.93, .001, c, (0, .05)), (r, .012, c, (.05, .9*full)), (r, h*.86, c, (.86, 1)), (r*.80, h*.95, lid), (r*.86, h*.95, lid), (r*.86, h*1.06, lid), (0, h*1.065, lid)], 14); i += 1
        if rg.random() < .8: c2 = tile(32+(i+3) % 8); r2 = r*.82; g.turn(x+.02, 0, -.09, [(r2, 0, c2), (r2, h*1.15, c2, (.9, 1)), (r2*.85, h*1.2, lid), (r2*.85, h*1.32, lid), (0, h*1.33, lid)], 10)
        x += r*2+rg.uniform(.004, .014)
    g.save(f's_jar{v+1}')
g = G(); x = -W/2+.03; i = 0   # bottles: oils, syrups
while x < W/2-.03:
    c = tile(40+[1, 2, 3, 5, 6, 7][(i//3) % 6]); r = [.030, .040, .034][(i//3) % 3]; h = [.21, .27, .24][(i//3) % 3]; cap = sw([8, 0, 11, 4, 2, 5][(i//3) % 6])
    for z in (.06, -.04): g.turn(x+rg.uniform(-.002, .002), 0, z, [(0, .001, c), (r*.96, .001, c, (0, .04)), (r, .01, c, (.04, .92)), (r, h*.66, c, (.92, .93)), (r*.36, h*.84, c, (.93, .94)), (r*.34, h*.90, cap), (r*.46, h*.90, cap), (r*.46, h, cap), (0, h, cap)], 9)
    i += 1; x += r*2+.006
g.save('s_bottle')
g = G()   # attar in cut glass, three deep on little steps
for q in range(3):
    x = -W/2+.02+q*.008; i = q*5
    g.box(0, 0, .11-q*.09, W, .012+q*.055, .09, sw(4))
    while x < W/2-.012: r = [.013, .017, .011][i//2 % 3]; h = [.065, .055, .085][i//2 % 3]; c = tile(40+[0, 7, 3, 1, 4][i//2 % 5]); cap = sw([8, 11, 8][i//2 % 3]); g.turn(x, .012+q*.055, .075-q*.09, [(r, 0, c, (.05, .9)), (r, h*.62, c, (.9, .92)), (r*.4, h*.72, cap), (r*.55, h*.74, cap), (r*.6, h*.9, cap), (0, h, cap)], 6, 1); i += 1; x += r*2+.008
g.save('s_attar')
g = G(); x = -W/2+.03; i = 0   # strings of sachets and small bags hung from the lintel: y = 0 is the string's nail
while x < W/2-.02:
    big = i % 4 == 3; w = .115 if big else .052; h = .15 if big else .074; n = rg.integers(3, 5) if big else rg.integers(7, 12); k = rg.integers(0, 32) if big else 0; s_ = rg.integers(0, 8); c = tile([2, 12, 18, 23][i//4 % 4]) if big else tile(63, (s_ % 4)/4+.004, (s_//4)/2, (s_ % 4+1)/4-.004, (s_//4+1)/2); ph = rg.uniform(0, 6); x += w/2
    for a in range(n): g.pillow(x+.004*math.sin(ph+a*.7), -(a+1)*h*1.01, .01*math.sin(ph*2+a*.5), w, h, .022 if big else .007, c, 0., True)
    x += w/2+rg.uniform(.012, .05); i += 1
g.save('s_string')
g = G(); x = -W/2; i = 0   # steel: tins nested by size, pots, plates on edge
while x < W/2-.06:
    r = [.085, .062, .075][i % 3]; x += r
    if i % 3 == 0:
        y = 0; q = r
        while y < .30 and q > .035: h = q*1.0; g.turn(x, y, 0, [(q*.97, 0, STEEL), (q, .006, STEEL), (q, h*.80, STEEL), (q*1.03, h*.80, STEEL), (q*1.03, h*.97, STEEL), (q*.9, h, STEEL), (0, h, STEEL)], 13); y += h; q *= .86
    elif i % 3 == 1:
        for b in range(5): h = .052; g.turn(x, b*h*.72, 0, [(r*.5, 0, STEEL), (r*.82, .01, STEEL), (r, .045, STEEL), (r*1.06, h, STEEL), (r*.96, h, STEEL), (r*.7, .012, STEEL), (0, .010, STEEL)], 13)
    else: q = r; g.turn(x, 0, 0, [(q*.5, 0, STEEL), (q*.95, .03, STEEL), (q, .08, STEEL), (q*.80, .13, STEEL), (q*.62, .145, STEEL), (q*.78, .165, STEEL), (q*.74, .166, STEEL), (q*.5, .14, STEEL), (0, .10, STEEL)], 14)
    x += r+.008; i += 1
tip = np.array([[1, .2, 0], [-.2, 1, 0], [0, 0, 1]])
for a in range(9): n0 = G(); n0.turn(0, 0, 0, [(.115, .012, STEEL), (.105, .002, STEEL), (0, 0, STEEL)], 14, ax='x'); g.add(np.concatenate(n0.V)@tip+[-.34+a*.085, .115, -.12], np.concatenate(n0.N)@tip/1.02, np.concatenate(n0.U), np.concatenate(n0.F))
g.save('s_steel')
g = G(); x = -W/2+.13; i = 0   # cloth: folded lengths, one on another, the fold to the front
while x < W/2-.08:
    y = 0
    for b in range(rg.integers(6, 9)):
        h = rg.uniform(.026, .044); w = rg.uniform(.235, .262); z = .11+rg.uniform(-.012, .012); c = 48+(i*3+b*5) % 8; m = 6; a = np.linspace(-math.pi/2, math.pi/2, m); xs = np.linspace(-w/2, w/2, 5); sag = lambda t: -.004*(1-(2*t/w)**2)*(b > 0); v = np.array([[x+q+.003*(b % 2), y+h/2+math.sin(t)*h/2*.97+sag(q)+.0015*math.sin(q*40+b), z+math.cos(t)*h*.42] for t in a for q in xs]+[[x+q, y+h*.985+sag(q), z-.2] for q in xs]); n = np.array([[0, math.sin(t), math.cos(t)] for t in a for q in xs]+[[0, 1, 0]]*5); T_ = np.r_[np.linspace(.99, .74, m), .05]; u = np.array([[(lambda c4: c4[0])(tile(c, q/w+.5, 0, 1, 1)), tile(c, 0, t, 1, 1)[1]] for t in T_ for q in xs]); f = []
        for r_ in range(m):
            for q in range(4): p = r_*5+q; f += [(p, p+1, p+6), (p, p+6, p+5)]
        g.add(v, n, u, f)
        for sg in (-1, 1): yy = sg*w/2; g.quad([x+yy, y, z-(0 if sg > 0 else .2)], [0, 0, -.2*sg], [0, h, 0], tile(c, 0, .1, 1, .3), [sg, 0, 0])
        y += h
    x += .28; i += 1
g.save('s_cloth')
g = G()   # bangles on rods, row over row
for q in range(4):
    y = .055+q*.082; x = -W/2+.02; g.turn(-W/2, y, -.05+.018*(3-q), [(.008, 0, sw(6)), (.008, W, sw(6))], 6, ax='x')
    while x < W/2-.05:
        l = min(rg.uniform(.05, .11), W/2-.02-x); a = rg.uniform(0, .4); r = rg.uniform(.031, .036); c = tile(61); m = 14; t = np.linspace(0, 2*math.pi, m+1); V = np.array([[x+h, y+math.sin(q_)*r, -.05+.018*(3-q)+math.cos(q_)*r] for h in (0, l) for q_ in t]); N = np.array([[0, math.sin(q_), math.cos(q_)] for _ in (0, 1) for q_ in t]); U = np.array([[c[0]+(c[2]-c[0])*(a+h*.6/.11), c[1]+(c[3]-c[1])*(q_/6.2832)] for h in (0, 1) for q_ in t]); j = np.arange(m); g.add(V, N, U, np.concatenate([np.stack([j, j+m+1, j+1], 1), np.stack([j+1, j+m+1, j+m+2], 1)]))
        for h, sg in ((0, -1), (l, 1)): g.add([[x+h, y, -.05+.018*(3-q)]]+[[x+h, y+math.sin(q_)*r, -.05+.018*(3-q)+math.cos(q_)*r] for q_ in t], np.tile([sg, 0, 0], (m+2, 1)), np.tile([(sw(5)[0]+sw(5)[2])/2, (sw(5)[1]+sw(5)[3])/2], (m+2, 1)), [((0, k+1, k+2) if sg < 0 else (0, k+2, k+1)) for k in range(m)])
        x += l+.004
g.save('s_bangle')
g = G()   # kites pinned over one another; they hang from y = 0 down
for i in range(11):
    c = tile(58+i % 3); s_ = rg.uniform(.15, .23); x, y = -W/2+.13+(i*.193) % (W-.24), -.20-.125*(i % 4)-rg.uniform(0, .05); a = math.pi/4+rg.uniform(-.12, .12); z = .01+.008*i; r = np.array([math.cos(a), math.sin(a), 0])*s_*1.05; u = np.array([-math.sin(a), math.cos(a), .06])*s_*1.05; o = np.array([x, y, z]); g.quad(o-r-u, 2*r, 2*u, c); b_ = o-r-u; t0 = np.array([0, 1., 0])*.06; g.quad(b_+[-.035, -.055, .002], [.07, 0, 0], [0, .06, 0], tile(58+(i+1) % 3, .7, .7, .95, .95))
g.save('s_kite')
g = G()   # reels of thread for them
x = -W/2+.05; i = 0
while x < W/2-.04:
    for b in range(2+(i % 2)): c = sw([0, 9, 2, 3, 1, 12][(i+b) % 6]); w_ = sw(6); g.turn(x, b*.112, .02, [(0, 0, w_), (.044, 0, w_), (.044, .010, w_), (.032, .012, c), (.040, .03, c), (.041, .08, c), (.032, .098, w_), (.044, .100, w_), (.044, .110, w_), (0, .1105, w_)], 9)
    x += .096; i += 1
g.save('s_reel')
g = G()   # pearls on sloping velvet
for q in range(3): g.quad([-W/2+q*.283, 0, .13], [.27, 0, 0], [0, .27, -.17], tile(62)); g.quad([-W/2+q*.283+.27, 0, .13], [0, 0, -.17], [0, .27, 0], sw(6), [1, 0, 0]) ; g.quad([-W/2+q*.283, 0, .134], [.27, 0, 0], [0, .014, 0], sw(8))
g.save('s_pearl')
for v in range(2):   # what is dropped in a street: sachets and bags walked flat, tea cups, leaves, stubs, caps
    g = G()
    for q in range(34):
        a, d = rg.uniform(0, 6.283), .75*math.sqrt(rg.random()); x, z = math.cos(a)*d*1.3, math.sin(a)*d*.8; yaw = rg.uniform(0, 6.283); c_, s_ = math.cos(yaw), math.sin(yaw); r = np.array([c_, 0, -s_]); f = np.array([s_, 0, c_]); k = q % 9
        if k < 4:   # wrapper: a crumpled sheet
            big = k == 0; w, h = (.13, .16) if big else (.05, .07); t = rg.integers(0, 8); cell = tile([2, 12, 18, 23, 0, 19, 27, 6][t]) if big else tile(63, (t % 4)/4+.004, (t//4)/2, (t % 4+1)/4-.004, (t//4+1)/2); m = 5; gx, gy = np.meshgrid(np.linspace(-.5, .5, m), np.linspace(-.5, .5, m)); y = np.abs(rg.normal(size=(m, m)))*w*.10+.003; p = np.array([x, 0, z])+gx[..., None]*w*r+gy[..., None]*h*f+(rg.normal(size=(m, m, 2))@np.array([[1, 0, 0], [0, 0, 1.]]))*w*.05; p[..., 1] = y; n = np.cross(np.gradient(p, axis=0), np.gradient(p, axis=1)); n /= np.linalg.norm(n, axis=-1, keepdims=True); n *= np.sign(n[..., 1:2]+1e-9); u = np.stack([cell[0]+(cell[2]-cell[0])*(gx+.5), cell[1]+(cell[3]-cell[1])*(gy+.5)], -1); j = (np.arange(m-1)[:, None]*m+np.arange(m-1)).ravel(); F = np.concatenate([np.stack([j, j+m, j+m+1], 1), np.stack([j, j+m+1, j+1], 1)]); P_ = p.reshape(-1, 3); F = F if np.cross(P_[F[0, 1]]-P_[F[0, 0]], P_[F[0, 2]]-P_[F[0, 0]])[1] > 0 else F[:, ::-1]; g.add(P_, n.reshape(-1, 3), u.reshape(-1, 2), F)
        elif k == 4:   # paper cup on its side
            n0 = G(); c = sw(11); n0.turn(0, 0, 0, [(.020, 0, c), (.031, .072, c), (.029, .072, sw(14)), (.018, .004, sw(14)), (0, .004, sw(14))], 9); B = np.array([f, r, [0, 1., 0]]); B = np.array([[0, 0, 1.], r, f]) if False else np.stack([np.array([0, 1., 0]), r, f]); g.add(np.concatenate(n0.V)@B+[x, .026, z], np.concatenate(n0.N)@B, np.concatenate(n0.U), np.concatenate(n0.F)[:, ::-1] if np.linalg.det(B) < 0 else np.concatenate(n0.F))
        elif k < 8:   # a leaf, curled
            w, l = rg.uniform(.022, .036), rg.uniform(.06, .11); c = sw([6, 10, 15, 2, 8][rg.integers(0, 5)]); mid = [(c[0]+c[2])/2, (c[1]+c[3])/2]; P_ = np.array([[x, .004, z]]*6)+np.array([-l/2*f, -l*.1*f+w*r, -l*.1*f-w*r, l*.2*f+w*.8*r, l*.2*f-w*.8*r, l/2*f]); P_[1:5, 1] += rg.uniform(.004, .016); P_[5, 1] += rg.uniform(0, .02); F = np.array([[0, 1, 2], [2, 1, 3], [2, 3, 4], [4, 3, 5]]); F = F if np.cross(P_[1]-P_[0], P_[2]-P_[0])[1] > 0 else F[:, ::-1]; g.add(P_, np.tile([0, 1., 0], (6, 1)), np.tile(mid, (6, 1)), F)
        else: g.turn(x, 0, z, [(.013, 0, sw([0, 3, 7][q % 3])), (.014, .006, sw([0, 3, 7][q % 3])), (0, .007, sw([0, 3, 7][q % 3]))], 8)
    g.save(f's_litter{v+1}')
C = np.asarray(Image.open(sheet).convert('RGB')).astype(np.float32)/255; L = C.mean(2); H = gaussian_filter(L, 1.); gy, gx = np.gradient(H); rough = np.zeros((1024, 1024), np.float32); met = np.zeros_like(rough); k = np.zeros_like(rough)
for i in range(64):
    y, x = i//8*128, i % 8*128; q = (slice(y, y+128), slice(x, x+128)); r = i//8; rough[q] = .40 if r < 4 else .16 if r < 6 else .82 if r == 6 else {56: .24, 57: .42, 58: .75, 59: .75, 60: .75, 61: .22, 62: .55, 63: .24}[i]; met[q] = 1. if i == 56 else 0.; k[q] = .3 if r < 4 else .9 if r == 4 else .5 if r == 6 else .15
rough = np.clip(rough+(gaussian_filter(rg.standard_normal((1024, 1024)), 4)*.5), .1, 1); foil = [gaussian_filter(rg.standard_normal((1024, 1024)), 7) for _ in range(2)]; n = np.dstack([np.clip(.5-gx*k*2+foil[0]*1.1*(rough < .5), 0, 1), np.clip(.5+gy*k*2+foil[1]*1.1*(rough < .5), 0, 1), rough, met])
Image.fromarray((np.dstack([C, np.ones((1024, 1024))])*255).astype(np.uint8), 'RGBA').save(out+'/goods_c.png'); Image.fromarray((n*255).astype(np.uint8), 'RGBA').save(out+'/goods_n.png')
