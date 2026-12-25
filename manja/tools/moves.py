#!/usr/bin/env python3
"""The runner's own body in motion: captured clips fitted to our skeleton and written as curves of points, for src/runner.blood.
The data used in this project was obtained from mocap.cs.cmu.edu; the database was created with funding from NSF EIA-0196217.
usage: moves.py GLB_DIR FOLK_WORK [sheet.png] > src/moves.blood

A frame is 45 numbers, in metres and radians, in a frame that travels with the runner (x right, y up, z back):
eye 3 | yaw pitch roll of the head | hips l r | knees l r | ankles l r | toes l r | wrists l r | elbows l r | neck"""
import sys, os, math, numpy as np
args = sys.argv; sheet = args[3] if len(args) > 3 else None; out = sys.stdout; sys.stdout = sys.stderr
sys.argv = args[:3]; exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mocap.py')).read().split('# order matters')[0].replace('FPS = 15', 'FPS = 60'))
I = {b: i for i, b in enumerate(B)}; EYE = np.array([0, .085, .095])      # from the head joint, at rest
def clip(n, t0, t1, keys, loop=False, scale=1.):
    s = Src(n); a, b = int(t0*FPS), min(int(t1*FPS), s.n-1); k = MINE/s.leg*scale; d = (s.root[b]-s.root[a])*[1, 0, 1]; Y = yaw(-math.atan2(d[0], d[2])); L = local(s, 0, s.n, .4); N = s.n
    L[:, 0] = [0, 0, 0, 1]; pi_ = I['pelvis']; L[:, pi_] = qm(np.broadcast_to(Y, (N, 4)), s.D['pelvis']); r = qv(np.broadcast_to(Y, (N, 4)), s.root)*k; G, P = {}, {}
    for q in range(NB):
        p = PA[q]; G[q] = L[:, q] if p < 0 else qm(G[p], L[:, q]); P[q] = J[q]+r*0 if p < 0 else (P[p]+qv(G[p], np.broadcast_to(J[q]-J[p], (N, 3))))
    # the root is where the capture says; sole on the floor when it says floor
    off = r-P[pi_]; feet = np.minimum(P[I['ball_l']][:, 1], P[I['ball_r']][:, 1])+off[:, 1]; off[:, 1] -= np.percentile(feet[a:b], 6)-J[I['ball_l']][1]
    P = {q: P[q]+off for q in P}; h = G[I['head']]; eye = P[I['head']]+qv(h, np.broadcast_to(EYE, (N, 3))); f = qv(h, np.broadcast_to([0, 0, 1.], (N, 3))); u = qv(h, np.broadcast_to([0, 1., 0], (N, 3)))
    # yaw and roll stay small while pitch runs all the way round: unwrap pitch in the vertical plane of travel
    up = u.copy(); pit = np.unwrap(np.arctan2(f[:, 1], f[:, 2])); yw = np.arcsin(np.clip(-f[:, 0], -1, 1)); side = qv(h, np.broadcast_to([-1., 0, 0], (N, 3))); rl = np.arcsin(np.clip(side[:, 1], -1, 1))
    t = np.linspace(a, b, keys+(1 if loop else 0))[:keys]; g = lambda x: np.stack([np.interp(t, np.arange(N), x[:, c]) for c in range(x.shape[1])], 1)
    x0 = (r[a, 0]+r[b, 0])/2; z = r[:, 2]; prog = np.interp(np.arange(N), [a, b], [z[a], z[b]]) if loop else np.convolve(np.pad(z, 24, mode='edge'), np.hanning(49)/np.hanning(49).sum(), 'valid')
    def pt(v): v = v-np.stack([0*z+x0, 0*z, prog], 1); return g(v*[-1, 1, -1])
    cols = [pt(eye), g(np.stack([yw, pit, rl], 1))]+[pt(P[I[j+sd]]) for j in ('thigh', 'calf', 'foot', 'ball', 'hand', 'lowerarm') for sd in ('_l', '_r')]+[pt(P[I['neck_01']])]
    F = np.concatenate(cols, 1); v = np.gradient(z)[a:b]*FPS; print(f'{n} {(b-a)/FPS:.2f}s speed {v.mean():.2f} ({v[:6].mean():.1f} -> {v[-6:].mean():.1f})  eye {F[:, 1].min():.2f}..{F[:, 1].max():.2f}  pitch {np.degrees(F[:, 4].min()):.0f}..{np.degrees(F[:, 4].max()):.0f} roll {np.degrees(F[:, 5].min()):.0f}..{np.degrees(F[:, 5].max()):.0f} yaw {np.degrees(F[:, 3].min()):.0f}..{np.degrees(F[:, 3].max()):.0f}')
    if loop:   # close it: spread the seam over the cycle
        w = np.linspace(0, 1, keys, endpoint=False)[:, None]; z2 = np.concatenate(cols, 1); t = np.array([b]); e = np.concatenate([pt(eye), g(np.stack([yw, pit, rl], 1))]+[pt(P[I[j+sd]]) for j in ('thigh', 'calf', 'foot', 'ball', 'hand', 'lowerarm') for sd in ('_l', '_r')]+[pt(P[I['neck_01']])], 1)[0]; F = F-(e-F[0])*w
    return F, (b-a)/FPS, v.mean()
def seam(n, lo, hi):
    s = Src(n); f = feat(s); v = np.gradient(f, axis=0)*FPS*.12; best = (9e9,)
    for i in range(2, s.n-int(lo*FPS)-2):
        for j in range(i+int(lo*FPS), min(i+int(hi*FPS), s.n-2)):
            e = ((f[i]-f[j])**2).sum()+((v[i]-v[j])**2).sum(); best = min(best, (e, i, j))
    print(n, 'loop', best); return best[1]/FPS, best[2]/FPS
C = {}
a, b = seam('09_02', .6, .85); C['RUN'] = clip('09_02', a, b, 24, loop=True)
C['ROLL'] = clip('128_11', .30, 1.80, 46); C['LEAP'] = clip('127_25', .33, 1.30, 24); C['DUCK'] = clip('127_29', .35, 1.45, 24)
out.write('/// Written by tools/moves.py from captured motion (mocap.cs.cmu.edu; funded by NSF EIA-0196217). Do not edit.\nnamespace moves\n\npub const W: u32 = 45\n')
for k, (F, d, sp) in C.items():
    out.write(f'pub const {k}_N: u32 = {len(F)}\npub const {k}_T: f32 = {d:.4f}\npub const {k}: [f32; {F.size}] = [\n'); [out.write('    '+', '.join(f'{x:.3f}' for x in r)+',\n') for r in F]; out.write(']\n')
if sheet:
    from PIL import Image, ImageDraw
    H = 190; W = Image.new('RGB', (1900, H*2*len(C)), (245, 245, 245)); D = ImageDraw.Draw(W); SEG = [(6, 12), (12, 18), (18, 24)]
    for c, (k, (F, d, sp)) in enumerate(C.items()):
        for q in range(16):
            f = F[int(q/15*(len(F)-1))]
            for view in (0, 1):
                ox, oy = 60+q*118, (2*c+view+1)*H-16; pr = (lambda p: (ox-p[2]*80, oy-p[1]*80)) if view == 0 else (lambda p: (ox+p[0]*80, oy-p[1]*80))
                for sd, col in ((0, (200, 60, 40)), (3, (40, 70, 190))):
                    ch = [f[6+sd:9+sd], f[12+sd:15+sd], f[18+sd:21+sd], f[24+sd:27+sd]]; [D.line([pr(x), pr(y)], fill=col, width=2) for x, y in zip(ch, ch[1:])]; nk = f[42:45]; ch = [nk, f[36+sd:39+sd], f[30+sd:33+sd]]; [D.line([pr(x), pr(y)], fill=col, width=2) for x, y in zip(ch, ch[1:])]
                m_ = (f[6:9]+f[9:12])/2; D.line([pr(m_), pr(f[42:45])], fill=(0, 0, 0), width=2); e = pr(f[:3]); D.ellipse([e[0]-3, e[1]-3, e[0]+3, e[1]+3], fill=(0, 0, 0))
                if view == 0: D.line([e, (e[0]+30*math.cos(f[4]), e[1]-30*math.sin(f[4]))], fill=(0, 150, 0), width=2)
                D.line([(ox-55, oy), (ox+55, oy)], fill=(180, 180, 180))
        D.text((3, 2*c*H+3), k, fill=(0, 0, 0))
    W.save(sheet)
