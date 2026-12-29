#!/usr/bin/env python3
"""The townspeople's motion: Rocketbox's own captured clips (MIT), made for these very skeletons, plus a few captured by CMU for what they lack.
Writes clips.bin (packed rotations), roots.bin (hips and the ground they cover), clips.json (what is where) and fix.json (what turns the shared stance into each figure's own).
usage: motion.py MOTION_DUMPS ROCKETBOX_DUMPS ROCKETBOX_AVATARS RIG_WORK PEOPLE OUT [fix]      (after motion_dump.py, people.py and mocap.py; 'fix' alone redoes only fix.json)"""
import sys, os, json, math, numpy as np
md, dumps, avatars, work, pdir, out = sys.argv[1:7]; EXTRA = sys.argv[7:]; sys.argv = ['people.py', dumps, avatars, '/tmp', '', '']; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import people as P
B, PA, ix = P.BONES, P.PARENT, P.ix; NB = len(B); THEIRS = {v: k for k, v in P.OURS.items() if v not in ('jaw', 'lids')}; THEIRS.update(jaw='MJaw', lids='LEyeBlinkTop')
def quat(R):   # batched, w last
    m = R.reshape(-1, 3, 3); q = np.empty((len(m), 4)); t = np.stack([m[:, 0, 0], m[:, 1, 1], m[:, 2, 2], m.trace(axis1=1, axis2=2)], 1); k = t.argmax(1)
    for i in range(3):
        s = k == i; j, l = (i+1) % 3, (i+2) % 3; a = m[s]; q[np.ix_(s, [i])] = (1-t[s, 3]+2*a[:, i, i])[:, None]; q[np.ix_(s, [j])] = (a[:, j, i]+a[:, i, j])[:, None]; q[np.ix_(s, [l])] = (a[:, l, i]+a[:, i, l])[:, None]; q[np.ix_(s, [3])] = (a[:, l, j]-a[:, j, l])[:, None]
    s = k == 3; a = m[s]; q[s] = np.stack([a[:, 2, 1]-a[:, 1, 2], a[:, 0, 2]-a[:, 2, 0], a[:, 1, 0]-a[:, 0, 1], 1+t[s, 3]], 1); return (q/np.linalg.norm(q, axis=1, keepdims=True)).reshape(*R.shape[:-2], 4)
def bones(z, key='R'):   # their rotations in our order; the root stays put
    b = list(z['bones']); R = np.tile(np.eye(3), (len(z['R']), NB, 1, 1)).astype(float)
    for i, n in enumerate(B):
        if n in THEIRS and THEIRS[n] in b: R[:, i] = z['R'][:, b.index(THEIRS[n])]
        elif PA[i] >= 0: R[:, i] = R[:, PA[i]]
    return R
bind = lambda n: bones(np.load(f'{md}/{n}.npz'))[0]; T_ = lambda a: np.swapaxes(a, -1, -2)
REF = 'Male_Adult_08'; ref = P.load(REF); A0 = P.rest(ref)[0]; C = np.einsum('bij,bjk->bik', A0, bind(REF)); JR = ref['J']; FPS = 15; HIP = P.rest(ref)[1]; LIFT = P.stand(ref, ref['v'], ref['v'], ref['w'])[0][:, 1].min(); H0 = HIP[ix['pelvis']][1]-LIFT
# ---- every figure's own correction
fix = {}
for name, c in P.CAST.items():
    def corr(av): a = P.load(av); return np.einsum('bij,bkj,blk->bil', C, bind(av), P.rest(a)[0])
    q = corr(c['body'])
    if c.get('head'): h = corr(c['head']); [q.__setitem__(i, h[i]) for i, n in enumerate(B) if n in ('head', 'jaw', 'eye_l', 'eye_r', 'lids')]
    # the trunk as a tube arms stay out of: how wide and deep it is, clothes and all, at seven heights from the thighs to the armpits
    j = json.load(open(f'{pdir}/{name}.json')); V = np.fromfile(f'{pdir}/{name}.v', np.float32).reshape(-1, 12); F = np.fromfile(f'{pdir}/{name}.f', np.uint32).reshape(-1, 3); J = np.array(j['joints']); lo, hi = J[ix['thigh_l']][1]-.16, J[ix['upperarm_l']][1]-.07; trunk = [ix[n] for n in ('pelvis', 'thigh_l', 'thigh_r', 'spine_01', 'spine_02', 'spine_03')]; on = np.isin(V[:, 9].astype(int) & 63, trunk) & (V[:, 10] > .5); F = F[on[F].all(1)]; E = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]); tube = []
    for y in np.linspace(lo, hi, 7):
        a, b = V[E[:, 0], :3], V[E[:, 1], :3]; m = (a[:, 1]-y)*(b[:, 1]-y) < 0; a, b = a[m], b[m]; p = a+(b-a)*((y-a[:, 1])/(b[:, 1]-a[:, 1]))[:, None]
        if len(p) < 8: tube.append(tube[-1] if tube else [y, .16, 0, .11]); tube[-1] = [y, *tube[-1][1:]]; continue
        r = np.percentile(abs(p[:, 0]), 92); c = p[abs(p[:, 0]) < r*.6]; c = c if len(c) > 5 else p; z0, z1 = np.percentile(c[:, 2], 4), np.percentile(c[:, 2], 96); tube.append([y, min(r, .24), (z0+z1)/2, (z1-z0)/2])
        if len(tube) > 1 and (tube[-1][3] < .06 or tube[-1][1] < tube[-2][1]*.62): tube[-1] = [y, *tube[-2][1:]]   # too little cloth here to tell
    fix[name] = dict(q=quat(q).round(6).ravel().tolist(), tube=np.round(tube, 4).ravel().tolist())
json.dump(fix, open(out+'/fix.json', 'w'))
if 'fix' in EXTRA: sys.exit()
# ---- the clips
data, roots, meta, words, keys = [], [], [], 0, 0
def put(name, L, root, fps, loop, native, speed=0.):   # L: frames x bones x 4; root: x y z of the hips, then the ground they cover: x z yaw
    global words, keys
    for i in range(1, len(L)): L[i] *= np.where((L[i]*L[i-1]).sum(-1, keepdims=True) < 0, -1, 1)
    q = np.clip(np.round((L+1)*32767.5), 0, 65535).astype(np.uint32); w = np.stack([q[..., 0] | q[..., 1] << 16, q[..., 2] | q[..., 3] << 16], -1).reshape(len(L), -1); data.append(w); roots.append(root.astype('<f4')); n = len(L)
    meta.append(dict(name=name, f=words, r=keys, n=n, dur=round((n if loop else n-1)/fps, 5), loop=int(loop), native=int(native), speed=round(float(speed), 4))); words += w.size; keys += 6*n; print(f'{len(meta)-1:3} {name:26} {meta[-1]["dur"]:6.2f}s {n:4} keys speed {speed:.2f}', flush=True)
SHIFT = dict(m_walk_stroll_01=24, m_walk_fast_01=16, m_walk_slow_02=5, f_walk_stroll_01=2, f_walk_slow_01=2)
def rb(name, cap=17., fps=FPS, turn=0.):
    z = np.load(f'{md}/{name}.npz'); b = list(z['bones']); G = bones(z); pe = z['P'][:, b.index('Pelvis')].astype(float); n = len(G)-1; gait = 'walk' in name or 'run' in name; leg = pe[0, 1] if not gait and 'sit' not in name and 'crouch' not in name else (.905 if name[0] == 'f' and False else None)
    leg = np.load(f"{md}/{name[0]}_idle_neutral_01.npz"); leg = leg['P'][0, list(leg['bones']).index('Pelvis'), 1]; k = H0/leg; start, stop = 'start' in name, 'stop' in name; loop = not (start or stop or turn)
    K = np.einsum('tbij,bkj->tbik', G, C); K[:, 0] = np.eye(3); PR = np.array([p if p >= 0 else 0 for p in PA]); Lm = np.einsum('tbji,tbjk->tbik', K[:, PR], K); Lm[:, 0] = np.eye(3); L = quat(Lm)
    for i in range(1, len(L)): L[i] *= np.where((L[i]*L[i-1]).sum(-1, keepdims=True) < 0, -1, 1)
    p = pe*k; p[:, 1] -= H0; root = np.zeros((n+1, 6)); root[:, :3] = p; sp = 0.
    if gait and loop: sp = (p[-1, 2]-p[0, 2])/(n/30); root[:, 4] = np.arange(n+1)/30*sp; root[:, 2] = p[:, 2]-p[0, 2]-root[:, 4]; root[:, 2] -= root[:-1, 2].mean(); root[:, 0] -= root[:-1, 0].mean()
    elif gait: t = np.linspace(0, 1, n+1); d = p[:, 2]-p[0, 2]; root[:, 4] = d; root[:, 2] = p[0, 2] if start else p[-1, 2]; root[:, 2] = (p[0, 2]*(1-t) if start else p[-1, 2]*t); sp = (d[-1]-d[-4])*10 if start else (d[3]-d[0])*10
    elif turn:   # how far the hips have come round is where the person faces
        f = K[:, ix['pelvis'], :, 2]; a = np.unwrap(np.arctan2(f[:, 0], f[:, 2])); a = a-a[0]; a = a*(math.radians(turn)/a[-1]); from scipy.ndimage import gaussian_filter1d; a = gaussian_filter1d(a, 3, mode='nearest'); a -= a[0]; a *= math.radians(turn)/a[-1]; root[:, 5] = a; c, s = np.cos(-a), np.sin(-a); q = p; root[:, 0] = q[:, 0]*c+q[:, 2]*s; root[:, 2] = -q[:, 0]*s+q[:, 2]*c; g = np.stack([0*a, np.sin(-a/2), 0*a, np.cos(-a/2)], 1); L[:, ix['pelvis']] = qm(g, L[:, ix['pelvis']])
    if name in SHIFT: o = np.roll(np.arange(n), -SHIFT[name]); o = np.append(o, o[0]); L, root = L[o], root[o]   # so that every walk begins on the same foot
    m = n+1
    if loop and n/30 > cap+3:   # a stretch of it that comes back to where it began
        J_ = [b.index(x) for x in ('Head', 'L Hand', 'R Hand', 'L Forearm', 'R Forearm', 'L Foot', 'R Foot')]; X = z['P'][:, J_].astype(float); V = np.gradient(X, axis=0)*30*.2; lo, hi = int((cap-5)*30), int((cap+3)*30); e = ((X[lo:hi]-X[0])**2).sum((1, 2))+((V[lo:hi]-V[0])**2).sum((1, 2)); m = lo+int(e.argmin())+1; w = 18; u = np.linspace(0, 1, w); u = u*u*(3-2*u); e_ = L[0]*np.where((L[m-w:m]*L[0]).sum(-1, keepdims=True) < 0, -1, 1)
        L[m-w:m] = L[m-w:m]*(1-u)[:, None, None]+e_*u[:, None, None]; L[m-w:m] /= np.linalg.norm(L[m-w:m], axis=-1, keepdims=True); root[m-w:m] = root[m-w:m]*(1-u)[:, None]+root[0]*u[:, None]
    D = (m-1)/30; cnt = max(4, round(D*fps)); t = np.arange(cnt)*(D/cnt) if loop else np.linspace(0, D, cnt+1); i = np.minimum((t*30).astype(int), m-2); u = t*30-i; s = np.sign((L[i]*L[i+1]).sum(-1, keepdims=True)); Q = L[i]*(1-u)[:, None, None]+L[i+1]*s*u[:, None, None]; Q /= np.linalg.norm(Q, axis=-1, keepdims=True); r = root[i]*(1-u)[:, None]+root[i+1]*u[:, None]; put(name, Q, r, cnt/D, loop, True, sp)
def qm(a, b): x1, y1, z1, w1 = np.moveaxis(a, -1, 0); x2, y2, z2, w2 = np.moveaxis(b, -1, 0); return np.stack([w1*x2+x1*w2+y1*z2-z1*y2, w1*y2-x1*z2+y1*w2+z1*x2, w1*z2+x1*y2-y1*x2+z1*w2, w1*w2-x1*x2-y1*y2-z1*z2], -1)
# in the order src/folk.blood numbers them: his, then hers
PAIRS = """idle_neutral_01 idle_neutral_02 idle_neutral_03 idle_neutral_05 idle_waiting_01 idle_look_around_01 idle_look_around_02 idle_scratch_head_01/idle_touch_hair_01 idle_touch_face_01 idle_dust_01 idle_nervous_01
gestic_talk_neutral_01 gestic_talk_neutral_02 gestic_talk_relaxed_01 gestic_talk_excited_01 gestic_talk_angry_01 gestic_talk_angry_02 gestic_talk_self_assured_01/gestic_talk_femalestressed_01
gestic_listen_neutral_01 gestic_listen_angry_01/gestic_listen_nervous_01 gestic_listen_accept_03/gestic_listen_accept_01 gestic_laugh_low gestic_shrug_01 gestic_presentation_right_01
cell_phone_talk_01 cell_phone_textmessage take_picture cheer_01 cheer_03 claphands_01/claphands_02 wave_01 drink_idle drink_drinking work_table work_mid trolley_idle newspaper_hand_idle/hold_bag_idle_01
crouch_idle crouch_gestic sit_chair_idle_neutral_01 sit_chair_idle_look_around sit_chair_idle_relaxed_01
walk_neutral walk_stroll_01 walk_fast_01 walk_slow_02/walk_slow_01 run_neutral walk_start walk_stop turn_left_90 turn_right_90 turn_left_180""".split()
if __name__ == '__main__':
    for p in PAIRS:
        a = p.split('/')
        for sex, n in (('m_', a[0]), ('f_', a[-1])): g = 'walk' in n or 'run' in n or 'turn' in n; rb(sex+n, fps=30 if g else FPS, turn=dict(turn_left_90=90, turn_right_90=-90, turn_left_180=180).get(n, 0.))
    CMU = {c['name']: c for c in json.load(open(work+'/clips.json'))}
    for c in (CMU[n] for n in 'kite point bat bowl keeper'.split()):   # what no Rocketbox clip shows, caught by CMU
        k = np.array(c['keys'], float); L = np.zeros((len(k), NB, 4)); L[..., 3] = 1; L[:, :(k.shape[1]-3)//4] = k[:, 3:].reshape(len(k), -1, 4); r = np.zeros((len(k), 6)); r[:, 0] = k[:, 2]; r[:, 1] = k[:, 0]; r[:, 2] = k[:, 1]; put(c['name'], L, r, len(k)/c['dur'] if c['loop'] else (len(k)-1)/c['dur'], c['loop'], False, c['speed'])
    np.concatenate([d.ravel() for d in data]).astype('<u4').tofile(out+'/clips.bin'); np.concatenate([d.ravel() for d in roots]).tofile(out+'/roots.bin'); json.dump(meta, open(out+'/clips.json', 'w')); print(len(meta), 'clips', round(words*4/1e6, 2), 'MB', NB, 'bones')
