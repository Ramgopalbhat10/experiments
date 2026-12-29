"""Paint for the long flat sides of a bus, on a page of their own: white over blue, seams, rivets, a rub rail, lettering, an advertisement, and what the road throws at it.
usage: livery.py DIR name [preview.jpg]   (the first version is kept beside it)"""
import sys, os, io, json, shutil, numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from scipy.ndimage import gaussian_filter
D = sys.argv[1]+'/'+sys.argv[2]; ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))+'/assets/fonts/'
for e in ('.v', '.f', '.json', '.hid'):
    if not os.path.exists(D+'.plain'+e): shutil.copy(D+e, D+'.plain'+e)
V = np.fromfile(D+'.plain.v', np.float32).reshape(-1, 12); F = np.fromfile(D+'.plain.f', np.uint32).reshape(-1, 3); hid = np.fromfile(D+'.plain.hid', np.uint8); J = json.load(open(D+'.plain.json'))
Z0, Z1, Y0, Y1, PAD = -5.82, 5.82, .30, 3.20, .06; W, Hh = 4096, 1024; WHEELS = (3.27, -2.54)
def font(file, px):
    from fontTools.ttLib import TTFont; f = TTFont(ROOT+file); f.flavor = None; b = io.BytesIO(); f.save(b); b.seek(0); return ImageFont.truetype(b, px)
KA, LA, LM = 'baloo-tamma-2-kannada-800-normal.woff2', 'anek-latin-latin-700-normal.woff2', 'anek-latin-latin-500-normal.woff2'
def side(s, seed):
    """what is seen of the side at x = s: colour, height (m), roughness, all with x running the way it is read"""
    R = np.random.default_rng(seed); X = lambda z: (Z1-z if s > 0 else z-Z0)/(Z1-Z0)*W; Y = lambda y: (Y1-y)/(Y1-Y0)*Hh; m = W/(Z1-Z0); my = Hh/(Y1-Y0)
    zz = Z1-(np.arange(W)+.5)/m if s > 0 else Z0+(np.arange(W)+.5)/m; yy = Y1-(np.arange(Hh)+.5)/my; zz, yy = np.meshgrid(zz, yy)
    blue, white, light, gold = [np.array(c)/255. for c in ((24, 74, 132), (214, 216, 210), (72, 138, 186), (214, 160, 52))]
    # white above, blue below; towards the tail the blue climbs in a wave, and the nose stays blue
    edge = 1.50+1.9/(1+np.exp((zz+4.35)/.32))+1.9/(1+np.exp(-(zz-4.95)/.10)); k = lambda d: np.clip(d*my+.5, 0, 1)[..., None]
    c = white*(1-k(edge-yy))+blue*k(edge-yy); b = k(edge+.10-yy)*(1-k(edge+.035-yy)); c = c*(1-b)+light*b; b = k(edge+.15-yy)*(1-k(edge+.125-yy)); c = c*(1-b)+gold*b
    im = Image.fromarray((np.clip(c, 0, 1)*255).astype(np.uint8)); d = ImageDraw.Draw(im)
    def words(t, z, y, h, col, file=LA, anchor='lm'):
        d.text((X(z), Y(y)), t, font=font(file, int(h*my*1.3)), fill=col, anchor=anchor)
    def line(z, d_): return z-d_ if s > 0 else z+d_                                   # further along in the direction of reading
    # an advertisement between the axles, pasted on vinyl a little crooked at one end; as long as the door leaves room for
    im0, d0 = im, d; im = Image.new('RGB', (W, Hh)); d = ImageDraw.Draw(im); a = 2.66 if s > 0 else -1.55; b_ = line(a, 3.75); lo, hi = .72, 1.36; q = [(X(a), Y(hi)), (X(b_), Y(hi-.012)), (X(b_), Y(lo-.008)), (X(a), Y(lo))]; d.polygon(q, fill=(236, 224, 196)); x0 = X(a)
    d.polygon([(x0, Y(hi)), (x0+1.02*m, Y(hi)), (x0+.86*m, Y(lo)), (x0, Y(lo))], fill=(92, 40, 24))
    cx = x0+.44*m                                                                       # a steel tumbler in its bowl, and the steam off it
    for r_, y_, h_, col in ((.17, .80, .10, (168, 172, 176)), (.112, .86, .30, (196, 200, 204))): d.polygon([(cx-r_*m, Y(y_+h_)), (cx+r_*m, Y(y_+h_)), (cx+r_*.78*m, Y(y_)), (cx-r_*.78*m, Y(y_))], fill=col)
    d.ellipse((cx-.118*m, Y(1.185), cx+.118*m, Y(1.135)), fill=(222, 196, 160)); d.rectangle((cx+.035*m, Y(1.13), cx+.055*m, Y(.88)), fill=(232, 236, 240)); d.rectangle((cx-.085*m, Y(1.13), cx-.055*m, Y(.88)), fill=(138, 142, 148))
    for u in (-.05, .02, .08): d.line([(cx+(u+.018*np.sin(t*6+u*40))*m, Y(1.20+.13*t)) for t in np.linspace(0, 1, 12)], fill=(214, 182, 160), width=4)
    d.text((x0+1.12*m, Y(1.175)), 'ಕಾಪಿ ಕಟ್ಟೆ', font=font(KA, int(.30*my)), fill=(128, 34, 22), anchor='lm'); d.text((x0+2.42*m, Y(1.20)), 'KAAPI KATTE', font=font(LA, int(.205*my)), fill=(64, 30, 20), anchor='lm')
    d.text((x0+1.14*m, Y(.865)), 'ಮಳೆ ಬಂದರೂ ಬಿಸಿ', font=font(KA, int(.150*my)), fill=(64, 30, 20), anchor='lm'); d.text((x0+2.42*m, Y(.89)), 'hot, whatever the traffic', font=font(LM, int(.115*my)), fill=(96, 60, 44), anchor='lm')
    x1 = X(b_); t_ = int(Y(hi)); u_ = int(Y(lo-.008)); ad = im.crop((int(x0), t_, int(x1), u_)); im, d = im0, d0; im.paste(ad.resize((int((3.36 if s > 0 else 3.75)*m), ad.size[1]), 3), (int(x0), t_))
    words('ನಮ್ಮ ಸಾರಿಗೆ', 4.15 if s > 0 else -3.75, 2.93, .150, (24, 74, 132), KA); words('NAMMA SARIGE', 2.75 if s > 0 else -2.35, 2.935, .105, (24, 74, 132)); words('KA 57 F 3390', -4.35 if s > 0 else 4.74, .98, .085, (226, 228, 224)); words('500-D', 5.62 if s > 0 else -5.55, 2.93, .13, (240, 236, 220))
    c = np.asarray(im).astype(float)/255; h = np.zeros((Hh, W)); ro = np.full((Hh, W), .30)
    # sheet over frame: seams every four feet, each panel drum-tight in its own way, a row of rivets down either side of a seam and along the sill
    def seam(x=None, y=None, w=.004, deep=.0022, lo_=Y0, hi_=1.60):
        nonlocal h, c
        t = np.exp(-(((zz-x) if x is not None else (yy-y))/w)**2)*((yy > lo_)&(yy < hi_)); h -= t*deep; c *= (1-.45*t)[..., None]
    S = np.arange(-5.4, 5.6, 1.22)
    for x in S: seam(x=x)
    seam(x=S[2], lo_=2.62, hi_=3.1); seam(x=S[6], lo_=2.62, hi_=3.1); seam(y=.62); seam(y=2.72, lo_=2.6, hi_=2.8)
    pan = np.zeros((Hh, W))
    for i, x in enumerate(S): t = np.clip((zz-x)/1.22, 0, 1); pan += ((zz >= x)&(zz < x+1.22))*np.sin(np.pi*t)*np.sin(np.pi*np.clip((yy-.62)/.88, 0, 1))*R.uniform(-.0045, .0055)
    n = gaussian_filter(R.normal(size=(Hh, W)), (60, 90)); h += pan+.0009*n/n.std()
    rv = np.zeros((Hh, W), np.float32)
    def rivet(z, y): i, j = int(Y(y)), int(X(z)); rv[max(i-2, 0):i+3, max(j-2, 0):j+3] = 1 if 0 <= i < Hh and 0 <= j < W else 0
    for x in S:
        for o in (-.022, .022): [rivet(x+o, y) for y in np.arange(.66, 1.44, .075)]
    for z in np.arange(Z0+.05, Z1, .085): rivet(z, .592); rivet(z, 2.752)
    rv = gaussian_filter(rv, 1.1); rv /= max(rv.max(), 1e-6); h += rv*.0016; c *= (1-.10*rv)[..., None]
    rail = np.exp(-(((yy-1.545)/.026)**6)); h += .010*rail; c = c*(1-rail[..., None])+np.array([.50, .51, .52])*rail[..., None]; ro = ro*(1-rail)+.42*rail     # the aluminium strip other people's mirrors meet
    for z, y, w, t_, lou in ((-4.35 if s > 0 else 4.3, .98, .62, .50, 0), (2.46 if s < 0 else -1.92, .86, .40, .42, 1), (4.35 if s > 0 else -3.75, .80, .34, .30, 0)):                 # flaps: battery, fuel, tools
        if lou == 0 and abs(z+4.35) < .01 and s > 0: z = -3.75; y = .84; w = .5; t_ = .36
        r_ = np.maximum(np.abs(zz-z)-w/2, np.abs(yy-y)-t_/2); g = np.exp(-(r_/.005)**2); h -= .003*g; c *= (1-.62*g)[..., None]
        if lou: q_ = (r_ < -.05)*(.5+.5*np.sin((yy-y)*2*np.pi/.045)); h += q_*.004; c *= (1-.35*(1-q_)*(r_ < -.05))[..., None]
        else: g = np.exp(-(np.hypot(zz-z, yy-y-t_*.36)/.022)**4); c = c*(1-g[..., None])+.24*g[..., None]; ro = ro*(1-g)+.35*g
    # road: brown thrown up behind the wheels, a tide line of it all along, rain that has washed runs through, and scrapes
    f = lambda a_, b_: (lambda q: q/q.std())(gaussian_filter(R.normal(size=(Hh, W)), (a_, b_))); spray = np.zeros((Hh, W))
    for w_ in WHEELS: u = w_-zz; spray += np.clip(1-np.abs(u-.75)/1.25, 0, 1)*np.clip((1.45-yy)/.9, 0, 1)
    dirt = np.clip(np.clip((1.08-yy)/.72, 0, 1)**1.5*.50+spray*.38+.10*f(10, 14)*np.clip((1.7-yy)/1.2, 0, 1)+.05, 0, .88)*(1+.16*f(1.2, 1.2)); runs = np.clip(f(110, 2.2)*.5+.1, 0, 1)*np.clip((2.9-yy)/2.0, .12, 1); dirt = np.clip(dirt*(1-.45*runs), 0, .9)
    grime = np.clip(runs*.20+np.clip(f(70, 1.6)-1.1, 0, 1)*.25, 0, .4)*np.clip((3.1-yy)/.8, 0, 1); col = np.array([.36, .30, .235]); c = c*(1-dirt[..., None])+col*dirt[..., None]; c = c*(1-.55*grime[..., None])+np.array([.20, .19, .17])*.55*grime[..., None]; ro = ro+(.85-ro)*np.clip(dirt*1.25+grime*.5, 0, 1)
    sc = Image.new('L', (W, Hh)); ds = ImageDraw.Draw(sc)
    for _ in range(34): x, y, l = R.uniform(0, W), Y(R.uniform(.55, 1.52)), R.uniform(.08, .9)*m; ds.line([(x, y), (x+l, y+R.normal(0, 7))], fill=int(R.uniform(70, 220)), width=int(R.choice([1, 1, 2, 3])))
    sc = np.asarray(sc.filter(ImageFilter.GaussianBlur(.8))).astype(float)/255*(R.uniform(size=(Hh, W)) > .2); h -= .0008*sc; c = c*(1-.65*sc[..., None])+np.array([.62, .61, .58])*.65*sc[..., None]
    gx = np.gradient(h, 1/m, axis=1); gy = np.gradient(h, 1/my, axis=0); return np.clip(c, 0, 1), np.stack([-gx, gy], -1), np.clip(ro, .05, 1)
P0 = V[F].astype(np.float64); pg = ((P0[:, :, 6].mean(1)-16)//8).astype(int); c = P0[:, :, :3].mean(1); g = np.cross(P0[:, 1, :3]-P0[:, 0, :3], P0[:, 2, :3]-P0[:, 0, :3]); g /= np.linalg.norm(g, axis=1, keepdims=True)+1e-12
T = np.asarray(Image.open(D+'_c0.png').convert('RGB')).astype(int); R0 = T.shape[0]; q = T[(P0[:, :, 7].mean(1)*R0).astype(int).clip(0, R0-1), ((P0[:, :, 6].mean(1) % 1)*R0).astype(int).clip(0, R0-1)]
pick = (q[:, 2] > q[:, 0]+60)&(pg == 0)&(np.abs(c[:, 0]) > 1.02)&(np.abs(g[:, 0]) > .6)&(g[:, 0]*c[:, 0] > 0)
page = J['pages']; assert page == 2; N = 1024; HALF = -Z0+PAD; newV, newF, newH = [V], [], []; nv = len(V)
def uv(P, s, back):                                                                   # the four halves lie one above another
    z, y = P[:, 2], P[:, 1]; a = (-z if s > 0 else z)                                 # along, the way it reads
    u = (a+HALF)/(HALF+PAD) if back == 0 else (a+PAD)/(HALF+PAD); row = (0 if s > 0 else 2)+back; Q = P.copy(); Q[:, 6] = 16+32+np.clip(u, .0005, .9995); Q[:, 7] = (row+.012+.976*np.clip((Y1-y)/(Y1-Y0), 0, 1))/4; return Q
parts = []; out = 0
for p in J['parts']:
    f = np.arange(p['f0'], p['f0']+p['nf']); keep = f[~pick[f]]; fs, hs = [F[keep]], [hid[keep]]
    for i in f[pick[f]]:
        P = V[F[i]].astype(np.float64); s = 1 if c[i, 0] > 0 else -1
        for back in (0, 1):                                                          # cut at the middle of the bus
            e = (P[:, 2] if s > 0 else -P[:, 2])*(1 if back == 0 else -1); poly = []
            for a in range(3):
                b = (a+1) % 3
                if e[a] >= 0: poly.append(P[a])
                if (e[a] > 0) != (e[b] > 0) and e[a] != e[b]: t = e[a]/(e[a]-e[b]); poly.append(P[a]*(1-t)+P[b]*t)
            if len(poly) < 3: continue
            Q = uv(np.array(poly), s, back); newV.append(Q.astype(np.float32)); k = len(Q); tri = np.array([[nv, nv+a, nv+a+1] for a in range(1, k-1)]); nv += k; fs.append(tri); hs.append(np.full(len(tri), hid[i])); out += len(tri)
    fs, hs = np.vstack(fs), np.concatenate(hs); p = dict(p, f0=sum(len(x) for x in newF), nf=len(fs)); parts.append(p); newF.append(fs); newH.append(hs)
J['parts'] = parts; J['pages'] = page+1
np.vstack(newV).astype(np.float32).tofile(D+'.v'); np.vstack(newF).astype(np.uint32).tofile(D+'.f'); np.concatenate(newH).astype(np.uint8).tofile(D+'.hid'); json.dump(J, open(D+'.json', 'w'))
A = np.zeros((N, N, 4)); B = np.zeros((N, N, 4)); A[..., 3] = 1; B[..., :2] = .5; full = []
for s in (1, -1):
    c, nx, ro = side(s, 5 if s > 0 else 9); full.append(c); nrm = nx/np.sqrt(1+(nx**2).sum(-1, keepdims=True))
    for back in (0, 1):
        u = (np.arange(N)+.5)/N; a = u*(HALF+PAD)-(HALF if back == 0 else PAD); X_ = np.clip((a-Z0)/(Z1-Z0)*W, 0, W-1); v = (np.arange(256)+.5)/256; Y_ = np.clip((v-.012)/.976*Hh, 0, Hh-1); row = (0 if s > 0 else 2)+back
        def take(M):                                                                  # box over the texels each new one covers
            M = gaussian_filter(M, (Hh/256*.36, W/(N*2)*.36)+(0,)*(M.ndim-2)); x0, y0 = X_.astype(int), Y_.astype(int); return M[np.ix_(y0, x0)]
        r = slice(row*256, row*256+256); A[r, :, :3] = take(c); n_ = take(nrm); B[r, :, 0] = .5+.5*n_[..., 0]; B[r, :, 1] = .5+.5*n_[..., 1]; B[r, :, 2] = take(ro)
Image.fromarray((np.clip(A, 0, 1)*255+.5).astype(np.uint8), 'RGBA').save(f'{D}_c{page}.png'); Image.fromarray((np.clip(B, 0, 1)*255+.5).astype(np.uint8), 'RGBA').save(f'{D}_n{page}.png'); print(sys.argv[2], int(pick.sum()), 'panels repainted, now', out)
if len(sys.argv) > 3: Image.fromarray((np.vstack(full)*255).astype(np.uint8)).resize((1920, 960), 3).save(sys.argv[3], quality=92)
