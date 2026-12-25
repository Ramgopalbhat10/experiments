"""Real folds for the townspeople's clothes: refine every garment, simulate it falling while the arms come down, take the pose out again, and bake creases and shadow into its maps."""
import os, sys, subprocess, tempfile, ctypes, math, numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, distance_transform_edt
from scipy.spatial import cKDTree
C = r'''void raster(const float*uv,const float*at,const int*f,int nf,int na,int W,int H,float*o,float*z){for(int t=0;t<nf;t++){const int*q=f+t*3;float x[3],y[3];for(int i=0;i<3;i++){x[i]=uv[q[i]*2]*W-.5f;y[i]=(1-uv[q[i]*2+1])*H-.5f;}
float d=(x[1]-x[0])*(y[2]-y[0])-(x[2]-x[0])*(y[1]-y[0]);if(d>-1e-9f&&d<1e-9f)continue;float a0=x[0],a1=x[0],b0=y[0],b1=y[0];for(int i=1;i<3;i++){if(x[i]<a0)a0=x[i];if(x[i]>a1)a1=x[i];if(y[i]<b0)b0=y[i];if(y[i]>b1)b1=y[i];}
int X0=a0<0?0:(int)a0,X1=a1>W-1?W-1:(int)a1+1,Y0=b0<0?0:(int)b0,Y1=b1>H-1?H-1:(int)b1+1;for(int j=Y0;j<=Y1&&j<H;j++)for(int i=X0;i<=X1&&i<W;i++){float u=((x[1]-i)*(y[2]-j)-(x[2]-i)*(y[1]-j))/d,v=((x[2]-i)*(y[0]-j)-(x[0]-i)*(y[2]-j))/d,w=1-u-v;if(u<-.02f||v<-.02f||w<-.02f)continue;float*p=o+((long)j*W+i)*na;for(int c=0;c<na;c++)p[c]=u*at[q[0]*na+c]+v*at[q[1]*na+c]+w*at[q[2]*na+c];z[(long)j*W+i]=1;}}}'''
def lib():
    p = os.path.join(tempfile.gettempdir(), f'rast{os.getpid()}'); open(p+'.c', 'w').write(C); subprocess.check_call(['cc', '-O3', '-shared', '-fPIC', '-o', p+'.so', p+'.c']); return ctypes.CDLL(p+'.so')
L_ = None
def raster(uv, at, f, W, H, raw=False):   # raw: what was painted and where, without filling the gaps
    global L_; L_ = L_ or lib(); uv = uv.astype(np.float32).copy(); at = at.astype(np.float32).copy(); f = f.astype(np.int32).copy(); o = np.zeros((H, W, at.shape[1]), np.float32); z = np.zeros((H, W), np.float32); P = lambda a: a.ctypes.data_as(ctypes.c_void_p); L_.raster(P(uv), P(at), P(f), len(f), at.shape[1], W, H, P(o), P(z));
    if raw: return o, z > .5
    d = distance_transform_edt(z < .5, return_distances=False, return_indices=True); return o[d[0], d[1]]
def comps(f, n):
    p = np.arange(n)
    while True:
        m = p[f].min(1); q = p.copy(); [np.minimum.at(q, f[:, i], m) for i in range(3)]; q = q[q]
        if (q == p).all(): return p
        p = q
def run(F, parts, body, bodyf, bodyw, J, order_col, mats, python, tag):
    """parts: Parts with .drape = dict(pin=(verts, J)->0..1, below=[part], grow, bend, mass). mats(k): bone -> 4x4 at k of the way to arms-down, columns as in w."""
    sub, smooth, vnorm, norm, compact = F; steps = 7; M = [mats(i/(steps-1)) for i in range(steps)]; pose = lambda v, w, m: np.einsum('vb,bij,vj->vi', w, m[:, :3, :3], v)+w@m[:, :3, 3]
    todo = [p for p in parts if getattr(p, 'drape', None)]
    if not todo: return
    io = dict(steps=steps, n=len(todo), body=np.stack([pose(body, bodyw, m) for m in M]).astype(np.float32), bodyf=bodyf); S = []
    for i, p in enumerate(todo):
        o = p.drape; half = o.get('twin'); v, f, uv, w, sh = p.v, p.f, p.uv, p.w, p.shade
        if half: k = len(v)//2; v, uv, w, sh = v[:k], uv[:k], w[:k], sh[:k]; f = f[:len(f)//2]
        el = lambda: np.median(np.linalg.norm(v[f[:, 0]]-v[f[:, 1]], axis=1))
        while el() > o.get('edge', .0125) and len(f) < 60000: f, v, uv, w, sh = sub(f, v, uv, w, sh)
        w = w/w.sum(1, keepdims=True); _, a, inv = np.unique(np.round(v, 5), axis=0, return_index=True, return_inverse=True); inv = inv.reshape(-1); wv, ww, wf = v[a], w[a], inv[f]; ok = (wf[:, 0] != wf[:, 1]) & (wf[:, 1] != wf[:, 2]) & (wf[:, 2] != wf[:, 0]); lab = comps(wf[ok], len(wv)); cnt = np.bincount(lab, minlength=len(wv)); big = cnt[lab] > .08*len(wv)
        bi = np.where(big)[0]; re = np.full(len(wv), -1); re[bi] = np.arange(len(bi)); sf = wf[ok]; sf = re[sf[big[sf].all(1)]]; pv, pw = wv[bi], ww[bi]; S.append(dict(p=p, f=f, uv=uv, w=w, sh=sh, inv=inv, wv=wv, ww=ww, bi=bi, sf=sf, half=half, wf=wf[ok]))
        io[f'v{i}'] = np.stack([pose(pv, pw, m) for m in M]).astype(np.float32); io[f'f{i}'] = sf; io[f'pin{i}'] = np.clip(o['pin'](pv), 0, 1); io[f'below{i}'] = np.array([todo.index(b) for b in o.get('below', []) if b in todo], int)
        for k, z in (('grow', .05), ('bend', .4), ('mass', .25), ('self', 0)): io[f'{k}{i}'] = o.get(k, z)
    t = os.path.join(tempfile.gettempdir(), f'drape_{tag}'); np.savez(t+'_in.npz', **io); r = subprocess.run([python, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'drape_sim.py'), t+'_in.npz', t+'_out.npz'], capture_output=True, text=True); assert r.returncode == 0, r.stdout[-800:]+r.stderr[-1500:]; R = np.load(t+'_out.npz'); m = M[-1]; done = []
    for i, s in enumerate(S):
        q = R[f'v{i}'].astype(float); start = io[f'v{i}'][-1]; bad = ~np.isfinite(q).all(1) | (np.linalg.norm(q-start, axis=1) > s['p'].drape.get('limit', .16)); q[bad] = start[bad]
        # keep clear of what is worn beneath, now that it has moved too
        for zf, zv in [(bodyf, io['body'][-1])]+[done[k] for k in io[f'below{i}'] if k < len(done)]:
            zn = vnorm(zv, zf); kd = cKDTree(zv)
            for _ in range(2): _, nn = kd.query(q); dep = ((q-zv[nn])*zn[nn]).sum(1); near = np.linalg.norm(q-zv[nn], axis=1) < .035; q = q+zn[nn]*(np.clip(.006-dep, 0, .03)*near)[:, None]
        done.append((s['sf'], q)); s['q'], s['start'], s['bad'] = q, start, bad
    for i, s in reversed(list(enumerate(S))):   # and whatever is worn beneath tucks itself inside
        zf, zv = done[i]; zn = vnorm(zv, zf); e = np.sort(np.concatenate([zf[:, [0, 1]], zf[:, [1, 2]], zf[:, [2, 0]]]), 1); u, c = np.unique(e, axis=0, return_counts=True); rim = np.zeros(len(zv), bool); rim[u[c == 1].ravel()] = True; kd = cKDTree(zv)
        for k in io[f'below{i}']:
            q = S[k]['q']
            for _ in range(3): dd, nn = kd.query(q); out = ((q-zv[nn])*zn[nn]).sum(1); mv = np.clip(out+.007, 0, .06)*(dd < .075)*~rim[nn]; q = q-zn[nn]*mv[:, None]
            S[k]['q'] = q; done[k] = (S[k]['sf'], q)
    for i, s in enumerate(S):
        q, start, bad = s['q'], s['start'], s['bad']; Mi = np.linalg.inv(np.einsum('vb,bij->vij', s['ww'][s['bi']], m)); un = np.einsum('vij,vj->vi', Mi[:, :3, :3], q)+Mi[:, :3, 3]
        un = np.where((np.abs(un-s['wv'][s['bi']]).max(1) > s['p'].drape.get('limit', .16)+.06)[:, None], s['wv'][s['bi']], un); wv = s['wv'].copy(); wv[s['bi']] = un; rest = np.setdiff1d(np.arange(len(wv)), s['bi'])
        if len(rest): dd, nn = cKDTree(s['wv'][s['bi']]).query(s['wv'][rest], 5); wv[rest] += (un-s['wv'][s['bi']])[nn].mean(1)
        wf = s['wf']; geo = smooth(wv, wf, 3, .4); base = smooth(wv, wf, 16, .5); nh = vnorm(wv, wf); nb = vnorm(base, wf); wide = smooth(wv, wf, 30, .5)
        cav = ((wv-base)*nb).sum(1); cav2 = ((wv-wide)*nb).sum(1); shade = np.clip(1+np.clip(cav/.0045, -1, .5)*.24+np.clip(cav2/.014, -1, .4)*.26, .45, 1.14)
        p, f, uv, inv = s['p'], s['f'], s['uv'], s['inv']; P0 = base[inv]; e1, e2 = P0[f[:, 1]]-P0[f[:, 0]], P0[f[:, 2]]-P0[f[:, 0]]; d1, d2 = uv[f[:, 1]]-uv[f[:, 0]], uv[f[:, 2]]-uv[f[:, 0]]; det = d1[:, 0]*d2[:, 1]-d2[:, 0]*d1[:, 1]; det = np.where(np.abs(det) < 1e-12, 1e-12, det)[:, None]
        T, B = np.zeros_like(P0), np.zeros_like(P0); tt, bb = (e1*d2[:, 1:]-e2*d1[:, 1:])/det, (e2*d1[:, :1]-e1*d2[:, :1])/det; tt, bb = norm(tt), norm(bb)
        for k in range(3): np.add.at(T, f[:, k], tt); np.add.at(B, f[:, k], bb)
        N0, N1 = nb[inv], nh[inv]; T = norm(T-N0*(T*N0).sum(1, keepdims=True)); B = norm(B-N0*(B*N0).sum(1, keepdims=True)); z = np.maximum((N1*N0).sum(1), .25); at = np.stack([(N1*T).sum(1)/z, (N1*B).sum(1)/z, shade[inv]], 1); at[:, :2] = np.clip(at[:, :2], -1.6, 1.6)
        W, H = 1400, 1400*p.tex.shape[0]//p.tex.shape[1]
        if H > 2600: W, H = W*2600//H, 2600
        im = raster(uv % 1.00001 if uv.max() < 1.001 and uv.min() > -.001 else uv-np.floor(uv.min(0)), at, f, W, H); nx, ny = im[..., 0], im[..., 1]
        if p.nrm is not None: g = np.dstack([np.asarray(Image.fromarray(p.nrm[..., c].astype(np.float32)).resize((W, H), Image.BILINEAR)) for c in range(3)])*2-1; nx, ny = nx+g[..., 0]/np.maximum(g[..., 2], .3)*.6, ny+g[..., 1]/np.maximum(g[..., 2], .3)*.6
        l = np.sqrt(nx*nx+ny*ny+1); p.nrm = np.dstack([nx/l*.5+.5, ny/l*.5+.5, 1/l*.5+.5]).astype(np.float32); cv = np.asarray(Image.fromarray(im[..., 2]).resize(p.tex.shape[1::-1], Image.BILINEAR)); p.tex = p.tex.copy(); p.tex[..., :3] = np.clip(p.tex[..., :3]*(cv**.75)[..., None], 0, 1); p.bump = min(p.bump, .5)
        v = geo[inv]; sh = np.ones(len(v)); w = s['w']; n0 = N0
        if s['half']: k = len(v); v = np.concatenate([v, v-n0*.003]); n0 = np.concatenate([n0, -n0]); f = np.concatenate([f, f[:, ::-1]+k]); uv, w, sh = np.tile(uv, (2, 1)), np.tile(w, (2, 1)), np.tile(sh, 2)
        p.v, p.f, p.uv, p.w, p.shade, p.n0 = v, f, uv, w, sh, n0; print(f'  {tag} {p.drape["name"]} {len(s["sf"])} tris, moved {np.linalg.norm(q-start, axis=1).mean()*1000:.0f} mm, stray {int(bad.sum())}', flush=True)
