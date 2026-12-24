#!/usr/bin/env python3
"""Motion capture onto the townspeople's rig: read captured clips, turn them to our rest pose, take out drift, close the loops.
The data used in this project was obtained from mocap.cs.cmu.edu; the database was created with funding from NSF EIA-0196217.
usage: mocap.py GLB_DIR WORK_DIR [sheet.png]    (after folk.py; writes WORK_DIR/clips.json for folk_pack.mjs)"""
import sys, json, struct, glob, math, numpy as np
src, work = sys.argv[1:3]; rig = json.load(open(work+'/rig.json')); ref = json.load(open(work+'/m_shirt.json')); B = rig['bones']; PA = rig['parent']; J = np.array(ref['joints']); NB = len(B); FPS = 15
def qm(a, b): x1, y1, z1, w1 = np.moveaxis(a, -1, 0); x2, y2, z2, w2 = np.moveaxis(b, -1, 0); return np.stack([w1*x2+x1*w2+y1*z2-z1*y2, w1*y2-x1*z2+y1*w2+z1*x2, w1*z2+x1*y2-y1*x2+z1*w2, w1*w2-x1*x2-y1*y2-z1*z2], -1)
def qi(a): return a*np.array([-1, -1, -1, 1.])
def qv(q, v): t = 2*np.cross(q[..., :3], v); return v+q[..., 3:]*t+np.cross(q[..., :3], t)
def qn(q): return q/np.linalg.norm(q, axis=-1, keepdims=True)
def between(a, b): a, b = a/np.linalg.norm(a), b/np.linalg.norm(b); return qn(np.append(np.cross(a, b), 1+a@b))
def yaw(a): return np.array([0, math.sin(a/2), 0, math.cos(a/2)])
class Src:
    def __init__(s, n):
        f = glob.glob(f'{src}/{n}-*.glb')[0]; b = open(f, 'rb').read(); k = struct.unpack('<I', b[12:16])[0]; g = json.loads(b[20:20+k]); bn = b[28+k:]
        def acc(i): a = g['accessors'][i]; v = g['bufferViews'][a['bufferView']]; n_ = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4}[a['type']]; return np.frombuffer(bn, np.float32, a['count']*n_, v.get('byteOffset', 0)+a.get('byteOffset', 0)).reshape(-1, n_).astype(float)
        N = g['nodes']; par = [-1]*len(N); [par.__setitem__(c, i) for i, x in enumerate(N) for c in x.get('children', [])]; name = [x.get('name', '').lower() for x in N]
        T0 = np.array([x.get('translation', [0, 0, 0]) for x in N], float); R0 = np.array([x.get('rotation', [0, 0, 0, 1]) for x in N], float); an = g['animations'][0]; t = None; tr = {}
        for c in an['channels']: q = an['samplers'][c['sampler']]; tr[(c['target']['node'], c['target']['path'])] = (acc(q['input'])[:, 0], acc(q['output']))
        end = max(x[0][-1] for x in tr.values()); s.t = np.arange(0, end, 1/FPS); n_ = len(s.t); order = []
        def walk(i): order.append(i); [walk(c) for c in N[i].get('children', [])]
        [walk(i) for i in range(len(N)) if par[i] < 0]
        def samp(i, p, d):
            if (i, p) not in tr: return np.broadcast_to(d, (n_, len(d)))
            tt, v = tr[(i, p)]; v = v.copy()
            if p == 'rotation':
                for q in range(1, len(v)):
                    if v[q]@v[q-1] < 0: v[q] = -v[q]
            o = np.stack([np.interp(s.t, tt, v[:, c]) for c in range(v.shape[1])], 1); return qn(o) if p == 'rotation' else o
        GR, GT, RR, RT = {}, {}, {}, {}
        for i in order:
            r, tl = samp(i, 'rotation', R0[i]), samp(i, 'translation', T0[i]); p = par[i]
            if p < 0: GR[i], GT[i], RR[i], RT[i] = r, tl, R0[i], T0[i]
            else: GR[i] = qm(GR[p], r); GT[i] = GT[p]+qv(GR[p], tl); RR[i] = qm(RR[p], R0[i]); RT[i] = RT[p]+qv(RR[p], T0[i])
        id_ = {n: i for i, n in enumerate(name)}; s.pos = {n: GT[i] for n, i in id_.items()}; s.D = {}; s.leg = RT[id_['pelvis']][1]-RT[id_['ball_l']][1]
        nxt = dict(pelvis='spine_01', thigh='calf', calf='foot', foot='ball', upperarm='lowerarm', lowerarm='hand', spine_01='spine_02', spine_02='spine_03', spine_03='neck_01', neck_01='head', clavicle='upperarm', hand='middle_01')
        for k, b_ in enumerate(B):
            if b_ not in id_: continue
            i = id_[b_]; d = qm(GR[i], qi(RR[i])); base, sd = (b_[:-2], b_[-2:]) if b_[-2:] in ('_l', '_r') else (b_, '')
            if base in nxt and nxt[base]+sd in id_: a = J[B.index(nxt[base]+sd)]-J[k]; c = RT[id_[nxt[base]+sd]]-RT[i]; d = d if base == 'foot' else qm(d, between(np.array([0, 1., 0]) if base.startswith(('spine', 'neck', 'pelvis')) else a, c))   # their spine is a straight stack, ours is a back
            if b_ == 'head': d = qm(d, np.array([math.sin(-.05), 0, 0, math.cos(.05)]))
            s.D[b_] = d
        s.root = GT[id_['pelvis']]; s.n = n_
MINE = J[B.index('pelvis')][1]-J[B.index('ball_l')][1]
CURL = dict(loose=.42, fist=1.25, open=.18)
def local(s, a, b, curl):
    L = np.zeros((b-a, NB, 4)); L[..., 3] = 1; G = {}
    for k, n in enumerate(B):
        p = PA[k]; gp = G[p] if p >= 0 else np.broadcast_to([0, 0, 0, 1.], (b-a, 4)); fing = n.split('_')[0] in ('index', 'middle', 'ring', 'pinky', 'thumb')
        if n in s.D and not fing: G[k] = s.D[n][a:b]; L[:, k] = qm(qi(gp), G[k])
        elif fing:   # hands were not captured: they hang half closed, and never quite still
            i = k; ch = [c for c in range(NB) if PA[c] == k]; d = J[ch[0]]-J[k] if ch else J[k]-J[p]; d = d/np.linalg.norm(d); sd = 1 if n.endswith('_l') else -1; hd = J[B.index('hand'+n[-2:])]; ix_, pk = J[B.index('index_01'+n[-2:])], J[B.index('pinky_01'+n[-2:])]; ac = ix_-pk; ac /= np.linalg.norm(ac); jt = int(n.split('_')[1]); f = ['index', 'middle', 'ring', 'pinky', 'thumb'].index(n.split('_')[0])
            pn = np.cross(J[B.index('middle_01'+n[-2:])]-hd, ac)*sd; ax = np.cross(d, pn); ax /= np.linalg.norm(ax); an = curl*((.55, .85, .6)[jt-1]*(1+.13*f) if f < 4 else (.25, .3, .4)[jt-1])*(1+.12*np.sin(np.arange(a, b)/FPS*(1.1+.3*f)+f)); L[:, k] = np.concatenate([ax*np.sin(an/2)[:, None], np.cos(an/2)[:, None]], 1); G[k] = qm(gp, L[:, k])
        else: G[k] = gp
    return L
def feat(s): return np.concatenate([(s.pos[n]-s.root*[1, 0, 1])*w for n, w in (('hand_l', 1), ('hand_r', 1), ('head', 1), ('foot_l', 2), ('foot_r', 2), ('lowerarm_l', 1), ('lowerarm_r', 1))], 1)
def loop(ss, lo, hi, rng, drift=0):
    F = np.concatenate([feat(s)[:min(x.n for x in ss)] for s in ss], 1); n = len(F); V = np.gradient(F, axis=0)*FPS*.25; a0, b0 = [int(x*FPS) for x in rng] if rng else (int(n*.06), int(n*.94)); b0 = min(b0, n-1); best = None
    for i in range(a0, b0-int(lo*FPS), 1 if n < 500 else 2):
        j = np.arange(i+int(lo*FPS), min(i+int(hi*FPS), b0)); 
        if len(j) == 0: continue
        e = ((F[j]-F[i])**2).sum(1)+((V[j]-V[i])**2).sum(1)
        if drift: sp = np.linalg.norm((ss[0].root[j]-ss[0].root[i])*[1, 0, 1], axis=1)/((j-i)/FPS); e = e+np.where(sp < drift, 99, 0)
        else: e = e+sum(((s.root[j]-s.root[i])**2).sum(1)*2 for s in ss)
        q = e.argmin()
        if best is None or e[q] < best[0]: best = (e[q], i, int(j[q]))
    return best or (loop(ss, lo*.6, hi, rng, drift) if lo > .3 else (0, 1, n-1))
CL = []
def emit(names, srcs, lo, hi, rng=None, face=None, walk=False, curl='loose', once=False, seat=False, blend=.5, arms=None, legs=None, upright=0.):
    """One clip per source; several sources share a stage, so what they do to each other still meets."""
    ss = [Src(n) for n in srcs]; e, a, b = (0, int(rng[0]*FPS), int(rng[1]*FPS)) if once else loop(ss, lo, hi, rng, walk); k = MINE/ss[0].leg; mid = np.mean([s.root[a:b].mean(0) for s in ss], 0)*[1, 0, 1]
    if walk: d = ss[0].root[b]-ss[0].root[a]; turn = -math.atan2(d[0], d[2]); sp = math.hypot(d[0], d[2])*k/((b-a)/FPS)
    elif len(ss) > 1: d = ss[1].root[a:b].mean(0)-ss[0].root[a:b].mean(0); turn = -math.atan2(d[0], d[2]); sp = 0
    else:
        f = sum(qv(ss[0].D['pelvis'][a:b], np.array([0, 0, 1.]))); turn = -math.atan2(f[0], f[2]); sp = 0
    Y = yaw(turn)
    for s in ss:   # old, not broken: take part of the stoop out
        if upright:
            for b_ in s.D:
                if b_.startswith(('spine', 'neck', 'head', 'clavicle')) and b_[:4] != 'head' or b_ == 'head':
                    q_ = s.D[b_]; y_ = np.stack([0*q_[:, 0], q_[:, 1], 0*q_[:, 0], q_[:, 3]], 1); y_ = qn(y_+1e-9); y_ = y_*np.where((y_*q_).sum(1) < 0, -1, 1)[:, None]; k_ = upright if b_ != 'head' else upright*.7; s.D[b_] = qn(q_*(1-k_)+y_*k_)
    for nm, s in zip(names, ss):
        for (up, lo_), us in (((arms or (0, 0)), ('upperarm', 'lowerarm')), ((legs or (0, 0)), ('thigh', 'calf'))):   # hold the bars, sit on the seat: capture keeps the body alive, these say where the limbs go
            if not up: continue
            for sd, sg in (('_l', 1), ('_r', -1)):
                for bn_, dr, ch_ in ((us[0], up, us[1]), (us[1], lo_, 'hand' if us[0] == 'upperarm' else 'foot')): a_ = J[B.index(ch_+sd)]-J[B.index(bn_+sd)]; q_ = qm(np.broadcast_to(qi(Y), (s.n, 4)), np.broadcast_to(between(a_, np.array(dr)*[sg, 1, 1]), (s.n, 4))); sway = qm(s.D['spine_03'], qi(np.broadcast_to(qn(s.D['spine_03'].mean(0)), (s.n, 4)))); s.D[bn_+sd] = qn(qm(qn(sway*.25+np.array([0, 0, 0, .75])), q_)) if us[0] == 'upperarm' else q_
                e_ = ('hand' if us[0] == 'upperarm' else 'foot')+sd; s.D[e_] = s.D[us[1]+sd] if us[0] == 'upperarm' else np.broadcast_to(qi(Y), (s.n, 4))
                if us[0] == 'thigh' and 'ball'+sd in s.D: s.D['ball'+sd] = s.D[e_]
        L = local(s, a, b, CURL.get(curl, curl)); L[:, 0] = [0, 0, 0, 1]; pi_ = B.index('pelvis'); g = qm(np.broadcast_to(Y, (b-a, 4)), s.D['pelvis'][a:b]); L[:, pi_] = g; r = qv(np.broadcast_to(Y, (b-a, 4)), (s.root[a:b]-mid))*k; r[:, 1] -= 0
        if walk: r[:, 2] -= np.linspace(0, sp*(b-a)/FPS, b-a, endpoint=False); r -= r.mean(0)*[1, 0, 1]
        y = r[:, 1]+0; low = None
        if not once:   # close the loop: the last half second leans into the first
            m = int(min(blend, (b-a)/FPS*.3)*FPS); L2 = local(s, a-m, a, CURL.get(curl, curl)) if a >= m else None
            if L2 is not None:
                L2[:, 0] = [0, 0, 0, 1]; L2[:, pi_] = qm(np.broadcast_to(Y, (m, 4)), s.D['pelvis'][a-m:a]); r2 = qv(np.broadcast_to(Y, (m, 4)), s.root[a-m:a]-mid)*k
                if walk: r2[:, 2] += sp*np.arange(m, 0, -1)/FPS; r2 += (r[0]-r2[-1])*[1, 0, 1]*0+0; r2[:, [0, 2]] += r[0, [0, 2]]-(2*r2[-1]-r2[-2] if m > 1 else r2[-1])[[0, 2]]
                w = np.linspace(0, 1, m+1)[1:]; w = w*w*(3-2*w); q = L[-m:]; sg = np.sign((q*L2).sum(-1, keepdims=True)); L[-m:] = qn(q*(1-w)[:, None, None]+L2*sg*w[:, None, None]); r[-m:] = r[-m:]*(1-w)[:, None]+r2*w[:, None]
        # feet to the floor
        G = {}; P = {}
        for q in range(NB):
            p = PA[q]; G[q] = L[:, q] if p < 0 else qm(G[p], L[:, q]); P[q] = J[q]+r*0 if p < 0 else P[p]+qv(G[p], np.broadcast_to(J[q]-J[p], (b-a, 3)))
        feet = np.minimum(*[P[B.index(x)][:, 1] for x in ('ball_l', 'ball_r')]); rest = J[B.index('ball_l')][1]; hip = P[pi_][:, 1]
        if seat: dy = -hip; r[:, [0, 2]] *= .35; r[:, 1] = dy+0
        else: base = r[:, 1]-J[pi_][1]; fl = feet+base; r[:, 1] = base+(rest-np.percentile(fl, 8)); lift = np.maximum(rest-.004-(feet+r[:, 1]), 0); r[:, 1] += lift
        CL.append(dict(name=nm, dur=(b-a)/FPS, loop=0 if once else 1, speed=round(sp, 3), keys=[[round(float(z), 4) for z in (r[i, 1], r[i, 2], r[i, 0], *L[i].ravel())] for i in range(b-a)])); print(f'{nm:10} {srcs[names.index(nm)]} {a/FPS:.1f}..{b/FPS:.1f}s err {e:.3f} speed {sp:.2f}', flush=True)
# order matters: src/folk.blood names clips by number
emit(['stand'], ['137_28'], 5, 12); emit(['walk'], ['07_01'], .8, 1.4, walk=.8); emit(['run'], ['16_35'], .5, .95, walk=.8); emit(['kite'], ['13_27'], 4, 9); emit(['point'], ['14_24'], 3, 8)
emit(['argue', 'protest'], ['18_10', '19_10'], 5, 12, curl='open'); emit(['grapple', 'restrain'], ['18_03', '19_03'], 2.5, 7, curl='fist')
emit(['bat'], ['124_07'], 0, 0, rng=(1.35, 4.2), once=True, curl='fist'); emit(['bowl'], ['124_01'], 0, 0, rng=(1.6, 5.3), once=True); emit(['keeper'], ['77_01'], 4, 9)
emit(['ride'], ['82_05' if 0 else '140_06'], 2, 7, seat=True, curl='fist', arms=[(.30, -.42, .86), (-.10, -.30, .95)], legs=[(.24, -.22, .95), (.02, -.95, -.30)]); emit(['pillion'], ['77_01'], 4, 9, seat=True, arms=[(.18, -.95, .30), (-.12, -.45, .88)], legs=[(.20, -.30, .93), (.02, -.93, -.36)]); emit(['drive'], ['140_06'], 3, 8, seat=True, curl='fist', arms=[(.22, -.62, .75), (-.08, -.02, 1.)], legs=[(.16, -.16, .97), (.02, -.95, .20)]); emit(['sit'], ['13_04'], 3, 8, seat=True)
emit(['push'], ['35_01'], .8, 1.4, walk=.8, curl='fist', arms=[(.16, -.55, .80), (.02, -.10, 1.)]); emit(['phone'], ['79_36'], 3, 8, curl='fist'); emit(['folded'], ['40_10'], 5, 11); emit(['flinch'], ['142_16'], 0, 0, rng=(0, 2.4), once=True, curl='open')
emit(['argue2', 'protest2'], ['18_11', '19_11'], 5, 12, curl='open'); emit(['tug', 'tugged'], ['18_05', '19_05'], 2.5, 7, curl='fist'); emit(['talk', 'listen'], ['18_08', '19_08'], 6, 13, curl='open')
emit(['wait_lady'], ['137_23'], 5, 11); emit(['wait_old'], ['137_32'], 5, 11, upright=.68); emit(['wait_teen'], ['137_19'], 4, 10); emit(['look'], ['141_20'], 5, 11)
emit(['walk_lady'], ['137_24'], .9, 1.5, walk=.8); emit(['walk_old'], ['12_01'], .9, 1.5, walk=.6); emit(['walk_teen'], ['16_15'], .8, 1.5, walk=.8); emit(['walk_big'], ['17_08'], .9, 1.6, walk=.6)
json.dump(CL, open(work+'/clips.json', 'w')); print(len(CL), sum(len(c['keys']) for c in CL), 'keys')
if len(sys.argv) > 3:
    from PIL import Image, ImageDraw
    H = 150; W = Image.new('RGB', (12*110+70, H*len(CL)), (245, 245, 245)); D = ImageDraw.Draw(W)
    for ci, c in enumerate(CL):
        D.text((2, ci*H+60), c['name'], fill=(0, 0, 0)); K = c['keys']
        for q in range(12):
            k = K[int(q/12*len(K))]; L = np.array(k[3:]).reshape(NB, 4); G, P = {}, {}
            for i in range(NB):
                p = PA[i]; G[i] = L[i] if p < 0 else qm(G[p], L[i]); P[i] = J[i]+[k[2], k[0], k[1]] if p < 0 else P[p]+qv(G[p], J[i]-J[p])
            a = -.6; pr = lambda v: (70+q*110+55+(v[0]*math.cos(a)+v[2]*math.sin(a))*62, ci*H+H-10-v[1]*70)
            for i in range(NB):
                if PA[i] >= 0 and not (B[i].startswith(('thigh', 'clav', 'spine_01', 'pelvis')) and PA[i] == 0): D.line([pr(P[PA[i]]), pr(P[i])], fill=(200, 60, 40) if B[i].endswith('_l') else (40, 70, 190) if B[i].endswith('_r') else (0, 0, 0), width=2)
    W.save(sys.argv[3])
