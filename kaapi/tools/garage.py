#!/usr/bin/env python3
"""Vehicles made ready for the street: the auto-rickshaw is modelled here, panel by panel; the others come from openly licensed glTF models.
Each is told apart into body, bars, front wheel and back wheels so that they can turn, brought to a sensible number of triangles, unwrapped on two pages
and baked in Cycles: colour with the dirt a street leaves, roughness and metal. Coordinates here are the game's: x to its left, y up, z ahead.
usage (needs Blender's Python): garage.py GLB_DIR WORK_DIR name... [--look OUTPREFIX]"""
import bpy, bmesh, sys, os, math, json, re, numpy as np
from mathutils import Vector, Matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
S, C, PI = np.sin, np.cos, np.pi
ss = lambda a, b, x: (lambda t: t*t*(3-2*t))(np.clip((x-a)/(b-a), 0, 1))
# ---------------------------------------------------------------- materials: colour (sRGB), roughness, metal, how readily dirt shows
MAT = dict(paint=((.93, .66, .07), .24, 0, 1), canvas=((.075, .075, .08), .62, 0, 1), mesh=((.09, .09, .09), .45, .3, .5), rubber=((.055, .054, .052), .82, 0, .42), black=((.05, .05, .052), .38, 0, .8), chrome=((.82, .82, .80), .16, 1, .3), rim=((.55, .55, .53), .42, .7, 1), steel=((.30, .29, .28), .5, .8, 1),
           seat=((.16, .045, .05), .42, 0, .5), lens=((.86, .88, .86), .06, .55, .1), amber=((.95, .42, .04), .12, 0, .2), red=((.62, .03, .03), .12, 0, .2), plate=((.95, .76, .08), .4, 0, .6), ink=((.03, .03, .03), .5, 0, .2), mat=((.11, .10, .09), .88, 0, 1), stripe=((.70, .07, .06), .3, 0, .6), white=((.88, .87, .82), .35, 0, .7), glass=((.03, .035, .035), .04, 0, .15), mirror=((.75, .8, .85), .03, 1, .1), lemon=((.86, .78, .12), .45, 0, 0), chilli=((.12, .36, .06), .35, 0, 0), under=((.06, .058, .055), .85, .1, 1),
           paintw=((.90, .90, .89), .22, 0, .8), tint=((.022, .026, .026), .05, 0, .25), trim=((.045, .045, .047), .55, 0, 1), cloth=((.20, .20, .21), .9, 0, .4), silver=((.55, .56, .57), .28, .6, .8), panel=((.78, .77, .72), .45, 0, 1))
mats = {}
def mat(n):
    if n not in mats: m = bpy.data.materials.new(n); m.use_nodes = True; c, r, k, _ = MAT[n]; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (*[((x+.055)/1.055)**2.4 if x > .04 else x/12.92 for x in c], 1); b.inputs['Roughness'].default_value = r; b.inputs['Metallic'].default_value = k; mats[n] = m
    return mats[n]
OBJ, TEXT = [], []
def add(v, f, m, part=0, smooth=35, solid=0, off=-1, bevel=0, seg=2, uv=None, w=1.):   # uv: metres, one pair a face corner; w: how much of the picture it deserves
    me = bpy.data.meshes.new('p'); v = np.asarray(v, float); me.from_pydata([(x, -z, y) for x, y, z in v], [], [list(map(int, q)) for q in f]); me.update(); o = bpy.data.objects.new('p', me); bpy.context.scene.collection.objects.link(o); [me.materials.append(mat(m)) for _ in range(3)]; o['part'] = part; o['w'] = w; o['mat'] = m; o['uv'] = uv is not None
    if uv is not None: l = me.uv_layers.new(name='UV'); l.data.foreach_set('uv', np.asarray(uv, np.float32).ravel())
    if solid: d = o.modifiers.new('t', 'SOLIDIFY'); d.thickness = solid; d.offset = off; d.material_offset = 1; d.material_offset_rim = 2
    if bevel: d = o.modifiers.new('b', 'BEVEL'); d.width = bevel; d.segments = seg; d.limit_method = 'ANGLE'; d.angle_limit = math.radians(40)
    o['smooth'] = smooth; OBJ.append(o); return o
def grid(P, m, cu=False, cv=False, flip=False, caps=False, **k):   # a net of points [i, j]; closed in i or j if told
    P = np.asarray(P, float); nu, nv = P.shape[:2]; ln = lambda A, c: float(np.linalg.norm((np.roll(A, -1, 0) if c else A[1:])-(A if c else A[:-1]), axis=-1).sum(0).mean()); U = np.arange(nu+1)/max(nu-(not cu), 1)*ln(P, cu); V = np.arange(nv+1)/max(nv-(not cv), 1)*ln(P.transpose(1, 0, 2), cv); F, T = [], []
    for i in range(nu if cu else nu-1):
        for j in range(nv if cv else nv-1):
            q = [(i, j), (i+1, j), (i+1, j+1), (i, j+1)]; q = q[::-1] if flip else q; F.append([(a % nu)*nv+b % nv for a, b in q]); T += [(U[a], V[b]) for a, b in q]
    if caps:
        for i, d in ((0, -1), (nu-1, 1)):
            r = list(range(i*nv, i*nv+nv))[::d]; c = P[i].mean(0); e = P[i, 0]-c; e /= np.linalg.norm(e)+1e-9; g = np.cross(np.cross(e, P[i, nv//4]-c), e); g /= np.linalg.norm(g)+1e-9; F.append(r); T += [((P[i, a-i*nv]-c)@e+40+i, (P[i, a-i*nv]-c)@g+40) for a in r]
    return add(P.reshape(-1, 3), F, m, uv=T, **k)
def surf(fn, nu, nv, m, closed=False, flip=False, **k):
    u, v = np.meshgrid(np.linspace(0, 1, nu+1)[:nu if closed else nu+1], np.linspace(0, 1, nv+1), indexing='ij'); return grid(np.stack(np.broadcast_arrays(*fn(u, v)), -1), m, cu=closed, flip=flip, **k)
def tube(pts, r, m, seg=8, closed=False, flat=1., caps=True, **k):   # a bent pipe through points
    p = np.asarray(pts, float); n = len(p); t = np.gradient(p, axis=0) if not closed else np.roll(p, -1, 0)-np.roll(p, 1, 0); t /= np.linalg.norm(t, axis=1)[:, None]; a = np.array([0, 1., 0]) if abs(t[0][1]) < .9 else np.array([1., 0, 0]); V = []; r = np.broadcast_to(r, n); th = np.arange(seg)/seg*2*PI
    for i in range(n): x = np.cross(a, t[i]); x /= np.linalg.norm(x); a = np.cross(t[i], x); V.append(p[i]+r[i]*(np.outer(C(th), x)+np.outer(S(th), a)*flat))
    return grid(V, m, cu=closed, cv=True, flip=True, caps=caps and not closed, **k)
def curve(pts, n=24):   # Catmull-Rom through a few points
    p = np.asarray(pts, float); q = np.vstack([2*p[0]-p[1], p, 2*p[-1]-p[-2]]); t = np.linspace(0, len(p)-1.0001, n); i = t.astype(int); u = (t-i)[:, None]; a, b, c, d = q[i], q[i+1], q[i+2], q[i+3]; return .5*(2*b+(c-a)*u+(2*a-5*b+4*c-d)*u*u+(3*b-a-3*c+d)*u**3)
def box(c, s, m, bevel=.004, r=None, **k):
    x, y, z = np.array(s)/2; V = np.array([(i*x, j*y, l*z) for i in (-1, 1) for j in (-1, 1) for l in (-1, 1)]); V = V@np.asarray(r).T if r is not None else V; return add(V+np.array(c), [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], m, bevel=min(bevel, min(s)*.45), **k)
def lathe(prof, o, axis, m, seg=32, **k):   # prof: (radius, along)
    ax = np.asarray(axis, float); ax /= np.linalg.norm(ax); a = np.cross(ax, [0, 1, 0]) if abs(ax[1]) < .9 else np.cross(ax, [1, 0, 0]); a /= np.linalg.norm(a); b = np.cross(ax, a); th = np.arange(seg)/seg*2*PI; return grid([np.asarray(o)+ax*h+max(r, 1e-4)*(np.outer(C(th), a)+np.outer(S(th), b)) for r, h in prof], m, cv=True, flip=True, **k)
def text(s, h, o, right, up, m): TEXT.append(dict(s=s, h=h, o=np.asarray(o, float), r=np.asarray(right, float), u=np.asarray(up, float)/np.linalg.norm(up), m=m))   # painted on later
def cut(o, tool):   # saw a shape out of a panel
    d = o.modifiers.new('c', 'BOOLEAN'); d.object = tool; d.operation = 'DIFFERENCE'; d.solver = 'EXACT'; tool['tool'] = 1; OBJ.remove(tool)
def wheel(c, R, w, part, rim='rim', dish=1., steel=True):
    c = np.array(c, float); b = w/2; q = np.array([-1.0, -.985, -.94, -.86, -.74, -.55, -.28, 0, .28, .55, .74, .86, .94, .985, 1.0]); a = np.arange(60)/60*2*PI
    x = b*np.array([-.62, -.90, -1.0, -1.0, -.94, -.80, -.42, 0, .42, .80, .94, 1.0, 1.0, .90, .62]); r = R-np.array([.36, .345, .26, .15, .055, .014, .003, 0, .003, .014, .055, .15, .26, .345, .36])*R
    grid(np.stack([c[0]+np.repeat(x[:, None], 60, 1), c[1]+np.outer(r, C(a)), c[2]+np.outer(r, S(a))], -1), 'rubber', cv=True, flip=True, part=part, smooth=60, w=1.3); r = R*.645
    if not steel: return
    for s in (1, -1): lathe([(r*1.0, .30*w), (r*1.03, .40*w), (r*.97, .43*w), (r*.92, .30*w), (r*.80, .14*w), (r*.62, .10*w*dish), (r*.55, .20*w*dish), (r*.30, .22*w*dish), (r*.28, .36*w*dish), (r*.20, .42*w*dish), (.001, .42*w*dish)], c, (s, 0, 0), rim, seg=32, part=part)
    for s in (1, -1):
        for i in range(4): a = i*PI/2+.4; lathe([(.009, 0), (.009, .012), (.001, .013)], c+[s*.20*w*dish, r*.45*C(a), r*.45*S(a)], (s, 0, 0), 'steel', seg=6, part=part)
# ---------------------------------------------------------------- the auto
def auto():   # green below, yellow above: the way they come in this city
    MAT['paint'] = ((.035, .30, .13), .24, 0, 1); MAT['canvas'] = ((.90, .62, .05), .55, 0, 1)
    # plan of the tub: up the left side, round the back, down the right
    side = np.array([(.505, .66), (.545, .40), (.575, .0), (.600, -.45), (.612, -.80), (.612, -1.08)]); a = np.linspace(0, PI/2, 9)[1:]; back = np.stack([.612-.19+.19*C(a), -1.08-.24*S(a)], 1); left = np.vstack([curve(side, 40), back, [[.2, -1.333], [0, -1.336]]]); plan = np.vstack([left, (left*[-1, 1])[-2::-1]]); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(plan, axis=0), axis=1))]; L /= L[-1]; at = lambda s: (np.interp(s, L, plan[:, 0]), np.interp(s, L, plan[:, 1]))
    top = lambda z: .40+.58*ss(-.24, -.58, z)+.50*ss(.36, .70, z); low = lambda z: .285+.07*ss(-1.0, -1.35, z)
    hw = lambda v: .455+.075*ss(0, .75, v); zc = lambda v: 1.035+.030*S(PI*np.clip(v*1.05, 0, 1))-.115*v**2; A = 1.28
    def outward(s): x0, z0 = at(np.clip(s-.004, 0, 1)); x1, z1 = at(np.clip(s+.004, 0, 1)); dx, dz = x1-x0, z1-z0; l = np.hypot(dx, dz)+1e-9; return -dz/l, dx/l
    def tub(u, v):   # a pressed rib runs round it, and the sheet is a little fuller in the middle; its front ends run out along the edge of the nose
        s = u; x, z = at(s); y0, y1 = low(z), top(z); y = y0+(y1-y0)*v; k = ss(.16, .655, z); yy = np.clip((y-.30)/.705, 0, 1); x = x*(1-k)+np.sign(x)*(hw(yy)-.006)*k; z = z+k*(zc(yy)-.36-.03*yy+.012-.66); nx, nz = outward(s); h = .016*S(np.clip(v, 0, 1)*PI)*(1-k)+.007*np.exp(-((y-.66)/.014)**2); return x+nx*h, y, z+nz*h
    t = surf(tub, 120, 14, 'paint', solid=.010, off=-1, flip=True, bevel=.004)
    for s in (1, -1): cut(t, lathe([(.001, -.2), (.262, -.2), (.262, .2), (.001, .2)], (s*.60, .215, -.98), (1, 0, 0), 'under', seg=48))
    for s in (1, -1):   # rolled lips of the wheel arches, and the dark house behind them
        def lip(u, v, s=s): a = PI*(-.06+1.12*u); r = .262+.016*S(v*PI); return s*(.606+.040*(1-v)*1.0+.004), .215+r*S(a)-.0*v, -.98-r*C(a)
        surf(lip, 36, 6, 'paint', solid=.006, flip=s < 0); surf(lambda u, v, s=s: (s*(.60-.24*v), .215+.266*S(PI*u), -.98-.266*C(PI*u)), 24, 3, 'under', solid=.004, flip=s < 0); lathe([(.266, 0), (.001, 0)], (s*.36, .215, -.98), (s, 0, 0), 'under', seg=36)
    BAND = []   # stripes signwriters add
    for y0, y1, m in ((.735, .752, 'stripe'), (.758, .764, 'white')): BAND.append((y0, y1, m))
    # nose: a curved shield with an arch over the wheel
    def nose(u, v, d=0.): q = u*2-1; yb = .30+.205*(1-np.abs(q)**2.6); y = yb+(1.005-yb)*v; w = hw((y-.30)/.705)*(1+.0*q); a = q*A; x = w*S(a)/S(A); dep = .36+.03*v; z = zc((y-.30)/.705)-dep*(1-C(a))/(1-C(A)); n = np.stack([S(a)*.8, 0*a+.12, C(a)], 0); n = n/np.linalg.norm(n, axis=0); h = d+.010*np.exp(-((np.abs(q)-.42)/.035)**2)*ss(.0, .25, v)*ss(1.0, .75, v); return x+n[0]*h, y+n[1]*h, z+n[2]*h
    surf(nose, 60, 16, 'paint', solid=.010, off=-1, bevel=.003); at_nose = lambda q, y, d=0.: np.array([float(np.squeeze(k)) for k in nose(np.array([[(q+1)/2]]), np.array([[(y-(.30+.205*(1-abs(q)**2.6)))/(1.005-(.30+.205*(1-abs(q)**2.6)))]]), d)])
    surf(lambda u, v: nose(u, .02+.0*v, .004+.012*v), 48, 1, 'black', solid=.012)
    # windscreen in its rubber, header over it
    base = lambda u: nose(u, 1.0*np.ones_like(u)); Hx = lambda u: .515*S((u*2-1)*A)/S(A); Hz = lambda u: .765-.215*(1-C((u*2-1)*A))/(1-C(A)); scr = lambda u, v: (lambda b: (b[0]*(1-v)+Hx(u)*v, 1.012+(1.535-1.012)*v, (b[2]-.004)*(1-v)+Hz(u)*v+.018*S(PI*v)))(base(u))
    surf(lambda u, v: scr(.035+.93*u, .02+.96*v), 24, 6, 'glass'); g = [np.stack([np.squeeze(k) for k in scr(np.r_[np.linspace(.02, .98, 40), np.full(14, .98), np.linspace(.98, .02, 40), np.full(14, .02)], np.r_[np.full(40, .01), np.linspace(.01, .99, 14), np.full(40, .99), np.linspace(.99, .01, 14)])], 1)][0]; tube(g, .015, 'black', seg=8, closed=True); mid = np.stack([np.squeeze(k) for k in scr(np.full(8, .5), np.linspace(0, 1, 8))], 1)
    w0 = np.array([np.squeeze(k) for k in scr(np.array(.60), np.array(.02))])+[0, 0, .02]; tube(curve([w0, w0+[-.07, .17, -.012], w0+[-.16, .31, -.045]], 8), .004, 'black', seg=6); tube(curve([w0+[-.02, .22, -.03], w0+[-.15, .30, -.043], w0+[-.27, .37, -.075]], 8), .006, 'rubber', seg=6); lathe([(.016, 0), (.016, .015), (.001, .02)], w0+[0, 0, -.014], (0, 0, 1), 'black', seg=14)
    # canvas hood over tubular bows: along the roof and down the back
    line = curve([(.835, 1.535), (.70, 1.615), (.35, 1.685), (-.15, 1.705), (-.62, 1.700), (-.98, 1.655), (-1.20, 1.52), (-1.295, 1.32), (-1.325, 1.10), (-1.33, .955)], 90); Lh = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]; Lh /= Lh[-1]; T_ = np.gradient(line, axis=0); T_ /= np.linalg.norm(T_, axis=1)[:, None]; Nh = np.stack([-T_[:, 1], T_[:, 0]], 1); Nh *= -1 if Nh[30, 1] < 0 else 1
    bows = [.03, .27, .47, .64, .80]
    def hood(u, v, d=0.):
        i = lambda a: np.interp(v, Lh, a); z, y, nz, ny = i(line[:, 0]), i(line[:, 1]), i(Nh[:, 0]), i(Nh[:, 1]); q = u*2-1; a = np.abs(q); W = .535+.09*ss(0, .35, v); D = .235+.16*np.exp(-((v-.72)/.10)**2)+.0*v; e = 2/3.4; th = a*PI/2; f, g = S(th)**e, 1-np.maximum(C(th), 0)**e
        sag = -.013*(1-np.max([np.exp(-((v-b)/.020)**2) for b in bows], 0))*(1-g)*(v < .86); wr = .0022*S(v*190+q*9)*S(q*7+v*13)*ss(.2, .8, a); return np.sign(q)*(W+wr)*f, y+ny*(sag+d-D*g), z+nz*(sag+d-D*g)
    surf(hood, 44, 72, 'canvas', solid=.007, off=-1)
    for b in bows[1:]: p = np.stack([np.squeeze(k) for k in hood(np.linspace(.0, 1, 40), np.full(40, b), -.022)], 1); tube(p*[.985, 1, 1], .011, 'black', seg=8)
    for q in (.004, .996): p = np.stack([np.squeeze(k) for k in hood(np.full(70, q), np.linspace(0, 1, 70), 0.)], 1); tube(p, .0075, 'black', seg=6)
    p = np.stack([np.squeeze(k) for k in hood(np.linspace(0, 1, 40), np.full(40, .002), 0.)], 1); tube(p, .010, 'black', seg=8)
    for s in ():  surf(lambda u, v, s=s: hood(s+(u-.5)*.018, v*.97, .0035), 2, 90, 'black')   # sewn seams
    surf(lambda u, v: hood(.29+.42*u, .80+.115*v, .004), 20, 14, 'glass'); q_ = np.r_[np.linspace(.28, .72, 20), np.full(10, .72), np.linspace(.72, .28, 20), np.full(10, .28)]; v_ = np.r_[np.full(20, .795), np.linspace(.795, .92, 10), np.full(20, .92), np.linspace(.92, .795, 10)]; tube(np.stack([np.squeeze(k) for k in hood(q_, v_, .004)], 1), .008, 'black', seg=6, closed=True)
    # the board over the windscreen, posts, rails on the traffic side, rolled-up curtain on the other
    surf(lambda u, v: (.40*(u*2-1), 1.545+.085*v, .845-.10*(u*2-1)**2*1.0-.035*v), 20, 3, 'white', solid=.008, w=2.5); text('ನಮ್ಮ ಆಟೋ', .068, (0, 1.588, .838), (1, 0, 0), (0, .925, -.38), 'stripe:te')
    for s in (1, -1):
        tube(curve([(s*.505, .985, .665), (s*.512, 1.25, .60), (s*.52, 1.50, .545)], 10), .016, 'black'); tube([(s*.566, .40, -.12), (s*.572, .9, -.125), (s*.578, 1.46, -.13)], .013, 'black'); tube([(s*.602, .95, -.93), (s*.600, 1.50, -.94)], .013, 'black'); tube(curve([(s*.52, 1.50, .545), (s*.572, 1.475, .15), (s*.590, 1.470, -.35), (s*.597, 1.465, -.95)], 16), .013, 'black')
        for i in range(6): lathe([(.006, 0), (.006, .004), (.001, .006)], (s*.613, .93, -.72-.06*i), (s, 0, 0), 'steel', seg=8)
    for y in (.62, .80, .98): tube(curve([(-.575, y, -.12), (-.60, y, -.35), (-.606, y, -.62 if y < .9 else -.92)], 10), .010, 'chrome')
    surf(lambda u, v: ((.612+.024*C(u*2*PI*2.2)*(1-.12*u)), 1.415+.024*S(u*2*PI*2.2)*(1-.12*u)-.012*S(v*PI*3)**2, .42-1.25*v), 30, 12, 'canvas', solid=.003)
    for z in (.30, -.12, -.72): tube([(.612+.029*C(a), 1.413+.029*S(a), z) for a in np.linspace(0, 2*PI, 13)[:-1]], .004, 'black', seg=5, closed=True)
    # inside: floor, dash, benches, screen behind the driver
    surf(lambda u, v: ((.545-.10*ss(.30, .64, .64-1.21*v))*(u*2-1), .318+0*u, .64-1.21*v), 4, 14, 'mat'); box((0, .27, -.35), (.70, .09, 1.55), 'under'); box((0, .30, -.95), (.62, .22, .60), 'under', bevel=.03)
    surf(lambda u, v: (lambda n: (n[0]*.93, n[1]-.02, n[2]-.05))(nose(.06+.88*u, .25+.72*v)), 30, 10, 'black', flip=True, solid=.004); box((.0, .955, .685), (.76, .035, .13), 'black', bevel=.012); box((.36, 1.035, .66), (.13, .10, .09), 'black', bevel=.008); box((.36, 1.045, .612), (.095, .035, .006), 'lens', bevel=.002); box((.36, 1.005, .612), (.10, .016, .006), 'stripe', bevel=.002)
    def bench(z0, z1, y, w, h, m, back=None):
        def pad(u, v): q = u*2-1; r = v*2*PI; cz, cy, rz, ry = (z0+z1)/2, y-h/2, abs(z1-z0)/2, h/2; e = .5; a = np.sign(C(r))*np.abs(C(r))**e; b = np.sign(S(r))*np.abs(S(r))**e; k = (1-np.abs(q)**14)**.5; return w*q, cy+ry*b*(.80+.20*k)*(1+.0*q)+(.006*np.cos(q*w/.055*PI)*(b > .4))*k, cz+rz*a*(.94+.06*k)
        surf(pad, 60, 16, m)
    bench(-.06, .33, .690, .40, .105, 'seat'); box((0, .47, .14), (.72, .30, .34), 'black', bevel=.01); bench(-.99, -.52, .655, .555, .12, 'seat'); box((0, .46, -.74), (1.08, .27, .42), 'black', bevel=.01)
    def rest(u, v): q = u*2-1; r = v*2*PI; e = .5; a = np.sign(C(r))*np.abs(C(r))**e; b = np.sign(S(r))*np.abs(S(r))**e; y = .905+.235*b; k = (1-np.abs(q)**14)**.5; return .555*q, y, -1.075-.18*(y-.905)*.9+.05*a*(.8+.2*k)+(.006*np.cos(q*.555/.055*PI)*(a > .4))
    surf(rest, 60, 16, 'seat', flip=True); surf(lambda u, v: (.55*(u*2-1), .33+.62*v, -.115+.0*u), 12, 6, 'paint', solid=.012); tube(curve([(-.55, .955, -.115), (0, .965, -.115), (.55, .955, -.115)], 12), .012, 'black'); [tube([(x, .96, -.115), (x, 1.46, -.128)], .006, 'chrome', seg=6) for x in (-.36, -.18, 0., .18, .36)]
    # lights, plates, engine door, bumper, mirrors
    p = at_nose(0, .800); lathe([(.100, -.02), (.102, .015), (.092, .034), (.084, .036), (.082, .030)], p, (0, .06, 1), 'chrome', seg=44); lathe([(.083, .030), (.060, .042), (.030, .048), (.001, .050)], p, (0, .06, 1), 'lens', seg=36); lathe([(.118, -.03), (.116, .002), (.100, .006)], p, (0, .06, 1), 'paint', seg=44)
    for s in (1, -1): p = at_nose(s*.50, .80); n = np.array([s*.55, .05, .85]); lathe([(.040, -.005), (.040, .012), (.034, .016)], p, n, 'black', seg=24); lathe([(.034, .012), (.030, .030), (.016, .040), (.001, .042)], p, n, 'amber', seg=24)
    p = at_nose(0, .628); r_ = np.array([[1, 0, 0], [0, .995, -.1], [0, .1, .995]]); box(p+[0, 0, .012], (.30, .085, .006), 'plate', bevel=.004, r=r_, w=3.5); text('KA 03 AC 4127', .033, p+[0, .001, .0165], (1, 0, 0), (0, .995, -.1), 'ink')
    for s in (1, -1): box((s*.50, .800, -1.318), (.085, .155, .030), 'black', bevel=.01, r=[[.94, 0, -s*.34], [0, 1, 0], [s*.34, 0, .94]]); box((s*.505, .828, -1.333), (.066, .070, .016), 'red', bevel=.006, r=[[.94, 0, -s*.34], [0, 1, 0], [s*.34, 0, .94]]); box((s*.505, .760, -1.333), (.066, .050, .016), 'amber', bevel=.006, r=[[.94, 0, -s*.34], [0, 1, 0], [s*.34, 0, .94]])
    surf(lambda u, v: ((.37-.0*v)*(u*2-1), .425+.34*v, -1.3565-.006*S(PI*v)), 20, 10, 'paint', solid=.006, off=0, bevel=.003, flip=True)
    for i in range(7):
        for s in (1, -1): box((s*.185, .485+.034*i, -1.367), (.25, .014, .010), 'black', bevel=.004, r=[[1, 0, 0], [0, .8, .6], [0, -.6, .8]])
    for s in (1, -1): lathe([(.012, 0), (.012, .012), (.001, .014)], (s*.33, .735, -1.362), (0, 0, -1), 'chrome', seg=14)
    box((0, .845, -1.362), (.30, .150, .007), 'plate', bevel=.004, w=3.5); text('KA 03 AC', .044, (0, .880, -1.3665), (-1, 0, 0), (0, 1, 0), 'ink'); text('4127', .056, (0, .815, -1.3665), (-1, 0, 0), (0, 1, 0), 'ink'); text('HORN OK PLEASE', .036, (0, .452, -1.360), (-1, 0, 0), (0, 1, 0), 'stripe')
    tube(curve([(.60, .40, -1.10), (.585, .395, -1.30), (.48, .39, -1.405), (0, .39, -1.415), (-.48, .39, -1.405), (-.585, .395, -1.30), (-.60, .40, -1.10)], 48), .018, 'black', seg=12); [box((s*.30, .40, -1.375), (.03, .03, .08), 'black') for s in (1, -1)]
    for s in (1, -1): tube(curve([(s*.50, 1.04, .66), (s*.60, 1.09, .72), (s*.665, 1.15, .73)], 10), .006, 'black', seg=7); lathe([(.056, -.008), (.062, -.006), (.060, .004), (.040, .016), (.001, .020)], (s*.675, 1.19, .73), (0, 0, 1), 'black', seg=30); lathe([(.001, -.006), (.056, -.007)], (s*.675, 1.19, .73), (0, 0, 1), 'mirror', seg=30)
    # what hangs off the bumper keeps the evil eye away
    tube([(.08, .375, -1.425), (.08, .25, -1.425)], .0015, 'ink', seg=4); lathe([(.001, -.024), (.012, -.021), (.020, -.008), (.021, .003), (.014, .017), (.001, .024)], (.08, .335, -1.425), (0, 1, 0), 'lemon', seg=14); [tube(curve([(.08, .312-.011*i, -1.425), (.08+.024*(-1)**i, .306-.011*i, -1.430), (.08+.044*(-1)**i, .292-.011*i, -1.425)], 5), [.0045, .005, .004, .003, .001], 'chilli', seg=6) for i in range(6)]
    # undersides
    for s in (1, -1): tube([(s*.10, .24, -.98), (s*.52, .215, -.98)], .020, 'steel'); tube(curve([(s*.30, .30, -.40), (s*.40, .24, -.70), (s*.46, .215, -.95)], 8), .024, 'under'); box((s*.60, .15, -1.27), (.15, .20, .006), 'rubber', bevel=.002)
    tube(curve([(-.18, .22, -.9), (-.25, .20, -1.2), (-.27, .20, -1.40)], 10), [.02]*6+[.03]*3+[.028], 'steel')
    # the front end that turns: wheel, guard, one-sided fork with its spring, bars
    ax = np.array([0, .205, 1.02]); hd = np.array([0, .66, .845]); wheel(ax, .205, .100, 2)
    def guard(u, v): a = PI*(-.10+1.02*u); q = v*2-1; r = .238+.022*(1-q*q)-.012*np.abs(q)**6; return .072*q, ax[1]+r*S(a)*1.0+.0, ax[2]+r*C(a)
    surf(guard, 44, 12, 'paint', solid=.005, part=1, bevel=.002); surf(lambda u, v: (.066*(v*2-1), .235-.115*u, .775-.022*u), 4, 6, 'rubber', solid=.004, part=1)
    tube(curve([hd+[0, .02, -.01], hd+[0, -.10, .035], hd+[.045, -.20, .075], hd+[.085, -.31, .10]], 14), .026, 'black', part=1); tube(curve([hd+[.085, -.31, .10], hd+[.090, -.40, .13], ax+[.088, 0, 0]], 10), .021, 'black', part=1); tube([ax+[.10, 0, 0], ax+[0, 0, 0]], .013, 'steel', part=1); k = np.linspace(0, 1, 90); tube(np.stack([.115+.022*C(k*2*PI*7), .52-.25*k+0*k, .93+.03*k+.022*S(k*2*PI*7)], 1), .0045, 'steel', seg=6, part=1); tube([(.115, .53, .925), (.115, .26, .965)], .009, 'chrome', part=1)
    tube([hd, (0, 1.0, .665)], .020, 'black', part=1); bar = curve([(-.335, 1.005, .575), (-.20, 1.03, .635), (-.10, 1.02, .665), (0, 1.0, .670), (.10, 1.02, .665), (.20, 1.03, .635), (.335, 1.005, .575)], 40); tube(bar, .0125, 'black', part=1); box((0, 1.025, .665), (.17, .085, .10), 'black', bevel=.022, seg=3, part=1); lathe([(.034, 0), (.034, .006), (.001, .007)], (0, 1.064, .640), (0, .82, -.57), 'lens', seg=26, part=1)
    for s in (1, -1): e = np.array([s*.335, 1.005, .575]); d = np.array([s*.13, -.025, -.06]); d = d/np.linalg.norm(d); tube([e-d*.11, e+d*.005], .0185, 'rubber', seg=14, part=1); lathe([(.024, 0), (.024, .008), (.001, .010)], e+d*.003, d, 'rubber', seg=16, part=1); tube(curve([e-d*.13+[0, -.005, .02], e-d*.10+[0, -.01, .055], e-d*.01+[0, -.012, .060]], 8), .0045, 'chrome', seg=6, part=1); box(e-d*.145, (.045, .04, .045), 'black', bevel=.008, part=1)
    for s in (1, -1): wheel((s*.545, .205, -.98), .205, .100, 3)
    return dict(band=BAND, joints=[[0, 0, 0], hd.tolist(), ax.tolist(), [0, .205, -.98], (np.array([0, .34, -.18])/np.hypot(.34, .18)).tolist()], tyres=[(ax, .205, .05), ((.545, .205, -.98), .205, .05), ((-.545, .205, -.98), .205, .05)], near=34000, mid=11000, far=3000, tiny=650)
# ---------------------------------------------------------------- other people's models
MODELS = dict(   # which way is ahead in the file (degrees to turn it), length in metres, what to leave out, materials to repaint, tyres
  nano=dict(mirror=1, turn=90, plates=[(-.215, .215, .43, .538, 'z+', ('KA 02 MC 4471',), 'w'), (-.215, .215, .44, .548, 'z-', ('KA 02 MC 4471',), 'w')], badges=[(0, .785, 1.2, 1.7, .065)], long=3.10, keep=100000, mats={'^chrome$': 'chrome', 'carpaint': 'paintw', 'outdoor|plastic_mat$|speaker|cerna|solid_paint|lether': 'trim', 'Glass': 'glass', 'chrome_red|red_glass': 'red', 'orage': 'amber', 'kuze_nova$': 'cloth', 'pneu': 'rubber'}, tyre='pneu', near=44000, mid=22000, far=5200, tiny=700, imp={}),
  bike=dict(turn=0, plates=[(-.107, .107, .616, .755, 'z-', ('KA 53', 'HK 3316'), 'w')], long=1.98, drop='ground', keep=80000, mats={}, pitch=-4.2, hubs=[(0, .29, -.54, .295, .09), (0, .30, .71, .295, .09)], rake=27, dye='blue', pages=1, near=20000, mid=6500, far=1900, tiny=420, imp={}),
  scooter=dict(turn=180, plates=[(-.088, .088, .37, .497, 'z-', ('KA 04', 'JQ 1904'), 'w')], long=1.76, keep=60000, mats={}, hubs=[(0, .21, -.55, .225, .09), (0, .21, .70, .225, .09)], rake=25, saw=(.55, .93, .33), dye='red', pages=1, near=16000, mid=5500, far=1700, tiny=400, imp={}),
  cycle=dict(turn=-90, long=1.80, keep=60000, mats={}, hubs=[(0, .34, -.555, .35, .05), (0, .34, .565, .35, .05)], rake=20, pages=1, near=14000, mid=5000, far=1500, tiny=380, imp={}),
  pulsar=dict(turn=180, long=2.00, keep=60000, mats={'glass': 'tint'}, hubs=[(0, .31, -.65, .32, .10), (0, .31, .71, .32, .10)], rake=25, near=24000, mid=8000, far=2200, tiny=480, imp={}),
  panipuri=dict(turn=-15, long=2.57, keep=110000, mats={}, hubs=[(.526, .335, -.537, .338, .06), (-.526, .335, -.537, .338, .06), (-.005, .335, .985, .338, .06)], slice=.034, rake=20, near=30000, mid=10000, far=2800, tiny=600, imp={}),
  goods=dict(file='tk_hiru', turn=90, plates=[(-.17, .17, .75, .83, 'z+', ('KA 51 D 9035',), 'y'), (-.17, .17, .74, .82, 'z-', ('KA 51 D 9035',), 'y'), (-1.35, -.15, 1.14, 1.27, 'x+', ('KENCHA GOODS CARRIER',), ''), (-1.35, -.15, 1.14, 1.27, 'x-', ('KENCHA GOODS CARRIER',), ''), (-.5, .5, 1.25, 1.42, 'z-', ('SOUND HORN',), '')], long=3.15, keep=90000, drop='^Plane.0(10|25)_0', tyre='009', bars=False, hubs=[(.655, .281, -.735, .284, .11), (-.655, .281, -.735, .284, .11), (.008, .273, 1.303, .276, .115)], mats={'^Material$': 'paintw', '002': 'panel', '003|005|008|011': 'trim', '004': 'mirror', '006|012': 'lens', '007': 'tint', '009': 'rubber', '010': 'rim', 'Cyl': 'steel'}, rake=0, near=28000, mid=9000, far=2400, tiny=560, imp={}),
  wagonr=dict(turn=0, plates=[(-.25, .25, .355, .485, 'z+', ('KA 05 MK 2286',), 'w'), (-.192, .192, .828, .916, 'z-', ('KA 05 MK 2286',), 'w')], long=3.60, keep=90000, drop='^Object_(20|21|23|24|38|40|42|63|64|75|76|87|88|99|100) ', mats={'Material.(015|017|016|001)$|material_0': 'paintw', 'Material.006': 'paintw', 'Material.014': 'tint', 'Material.013': 'rubber', 'Material.(004|012)$': 'rim', 'Material.003': 'mesh', 'Material.00[2789]|Material$': 'trim', 'Material.005': 'white'}, tyre='Material.013', thin={'Material.003'}, w=dict(mesh=2.2), near=44000, mid=22000, far=5200, tiny=700, imp={}, rim=(.20, .20, .21)),
  # what stands in a queue on the ring road; wheels: borrowed from another model where the file has none; clear: windows told by the holes in the picture
  sedan=dict(mirror=1, file='vento', turn=0, long=4.39, lamps=[(1, .90)], lampglass=1, lift=.157, keep=95000, wheels=dict(file='duster', turn=0, long=4.32, at=(.80, .335, 1.33), r=.36, half=.16, R=.305, to=[(.775, 1.346), (-.775, 1.346), (.775, -1.222), (-.775, -1.222)]), hubs=[(.775, .305, 1.346, .32, .15), (-.775, .305, 1.346, .32, .15), (.775, .305, -1.222, .32, .15), (-.775, .305, -1.222, .32, .15)],
    mats={'^body1': 'paintw', '^salon1': 'cloth', '^(black1|plastik1|eng1|priborka|gra1)': 'trim', '^chrome1': 'chrome', '^glass1': 'glass', '^red1': 'red', '^dno': 'under', '^pov_': 'amber', '^faras': 'red', '^(fog1|far_f|lampglass)': 'lens', '^polik': 'mat', 'wheel_rubber': 'rubber', '^metal': 'rim', '^(brakes|black_plastic|chrome)$': 'steel'}, drop='zapas', badges=[(0, .682, 1.7, 2.4, .070), (0, .907, -2.4, -1.6, .062), (.43, .665, -2.4, -1.6, .085), (-.43, .665, -2.4, -1.6, .085)],
    slabs=[(-.25, .25, .485, .60, 1), (-.25, .25, .70, .815, -1)], plates=[(-.25, .25, .485, .60, 'z+', ('KA 03 MX 4182',), 'w'), (-.25, .25, .70, .815, 'z-', ('KA 03 MX 4182',), 'w')], near=40000, mid=18000, far=5000, tiny=700, imp={}),
  swift=dict(mirror=1, file='swift2', turn=0, long=3.86, keep=110000, drop='Philippine|DEFOG', hubs=[(.735, .31, 1.105, .33, .15), (-.735, .31, 1.105, .33, .15), (.735, .31, -1.345, .33, .15), (-.735, .31, -1.345, .33, .15)], rays=16,
    mats={'Pearl_Ablaze': 'paintw', 'PARTS_GLASS': 'glass', 'HEADLIGHT_GLASS': 'drop', 'READ?_?GLASS|RED_REFL|BREAKLIGHT': 'red', 'ORRANGE': 'amber', 'WHITE': 'lens', 'WHEEL_CHROME': 'rim', 'BREAKS': 'steel', 'MIRROR': 'mirror', 'CHROME|LED|HALOGEN': 'chrome', '.': 'trim'}, badges=[(0, .63, 1.5, 2.2, .062), (0, .90, -2.2, -1.4, .06), (.42, .90, -2.2, -1.4, .10), (-.42, .90, -2.2, -1.4, .10)],
    slabs=[(-.25, .25, .42, .53, 1), (-.25, .25, .41, .525, -1)], plates=[(-.25, .25, .42, .53, 'z+', ('KA 51 MH 7306',), 'w'), (-.25, .25, .41, .525, 'z-', ('KA 51 MH 7306',), 'w')], near=40000, mid=18000, far=5000, tiny=700, imp={}),
  logan=dict(mirror=1, turn=0, long=4.25, keep=60000, dye='red', undyed=(.50, -1.85, .60), lamps=[(1, .92), (-1, 1.06)], hubs=[(.74, .305, 1.294, .325, .15), (-.74, .305, 1.294, .325, .15), (.74, .305, -1.311, .325, .15), (-.74, .305, -1.311, .325, .15)], mats={'^glass': 'glass'}, badges=[(0, .66, 1.6, 2.3, .07), (0, .945, -2.3, -1.5, .065)],
    plates=[(-.27, .27, .385, .505, 'z+', ('KA 05 HB 2091',), 'y'), (-.265, .265, .41, .535, 'z-', ('KA 05 HB 2091',), 'y')], near=30000, mid=15000, far=4500, tiny=700, imp={}),
  jazz=dict(mirror=1, turn=180, long=3.90, keep=110000, dye='blue', clear=1, rays=16, hubs=[(.73, .32, 1.124, .335, .15), (-.73, .32, 1.124, .335, .15), (.73, .32, -1.311, .335, .15), (-.73, .32, -1.311, .335, .15)], mats={}, badges=[(0, .64, 1.5, 2.2, .06), (0, 1.02, -2.2, -1.4, .07)],
    plates=[(-.27, .27, .30, .425, 'z+', ('KA 01 MR 5528',), 'w'), (-.17, .17, .79, .92, 'z-', ('KA 01', 'MR 5528'), 'w')], near=40000, mid=18000, far=5000, tiny=700, imp={}),
  suv=dict(mirror=1, file='tucson', turn=0, lamps=[(1, 1.04), (-1, 1.20)], long=4.48, keep=60000, tyre='wheel_rubber', mats={'varnish': 'paintw', 'wheel_rubber': 'rubber', 'glass': 'glass', 'chrome': 'chrome', 'metal_dark': 'steel', 'metal': 'silver', 'sits|interior': 'cloth', 'brakelights': 'red', 'blinkers?_': 'amber', 'back_blink': 'amber', 'lamps|white': 'lens', 'mirror': 'mirror', '.': 'trim'}, badges=[(0, .795, 1.7, 2.5, .10), (0, 1.10, -2.5, -1.6, .13)],
    plates=[(-.26, .26, .365, .49, 'z+', ('KA 53 MG 1177',), 'w'), (-.26, .26, .68, .79, 'z-', ('KA 53 MG 1177',), 'w')], near=30000, mid=15000, far=4500, tiny=700, imp={}),
  suv2=dict(mirror=1, file='duster', turn=0, lamps=[(1, .95), (-1, 1.16)], long=4.32, keep=60000, tyre='wheel_rubber', mats={'varnish': 'paintw', 'wheel_rubber': 'rubber', 'glass': 'glass', 'chrome': 'silver', 'metal_dark': 'steel', 'metal': 'silver', 'sits|interior': 'cloth', 'brakelights': 'red', 'blink': 'amber', 'lamps|white': 'lens', 'mirror': 'mirror', '.': 'trim'}, badges=[(0, .84, 1.7, 2.5, .095), (0, 1.09, -2.5, -1.6, .08)],
    plates=[(-.26, .26, .545, .65, 'z+', ('KA 04 MP 6643',), 'w'), (-.26, .26, .81, .915, 'z-', ('KA 04 MP 6643',), 'w')], near=30000, mid=15000, far=4500, tiny=700, imp={}),
  van=dict(mirror=1, file='sprinter', turn=0, long=5.6, keep=60000, hubs=[(.80, .335, 1.875, .36, .24), (-.80, .335, 1.875, .36, .24), (.86, .335, -1.52, .355, .19), (-.86, .335, -1.52, .355, .19)], mats={'^Vitre': 'glass'}, badges=[(0, .82, 1.6, 3.0, .11), (0, 1.26, -3.2, -2.0, .08), (0, .995, 1.6, 3.0, .04)],
    slabs=[(-.25, .25, .345, .455, 1), (-.25, .25, .59, .705, -1)], plates=[(-.25, .25, .345, .455, 'z+', ('KA 01 AK 8045',), 'y'), (-.25, .25, .59, .705, 'z-', ('KA 01 AK 8045',), 'y'), (-1.9, .6, 1.20, 1.42, 'x+', ('ಕಾವೇರಿ ಟ್ರಾವೆಲ್ಸ್',), 'i'), (-1.9, .6, 1.20, 1.42, 'x-', ('KAVERI TRAVELS',), 'i')], near=32000, mid=15000, far=4500, tiny=700, imp={}),
  bus=dict(file='bus1', turn=0, long=11.6, mirror=1, keep=70000, hubs=[(-.92, .515, 3.27, .54, .24), (1.08, .515, 3.27, .54, .24), (-.92, .515, -2.54, .54, .24), (1.08, .515, -2.54, .54, .24)], mats={'^glass': 'glass'},
    slabs=[(-.86, 1.02, 2.60, 2.95, 1), (-.17, .33, .52, .635, 1), (-.17, .33, .55, .665, -1), (-.74, .90, 2.66, 2.90, -1)], plates=[(-.86, 1.02, 2.60, 2.95, 'z+', ('500-D  ಸಿಲ್ಕ್ ಬೋರ್ಡ್  SILK BOARD',), 'k'), (-.17, .33, .52, .635, 'z+', ('KA 57 F 3390',), 'y'), (-.17, .33, .55, .665, 'z-', ('KA 57 F 3390',), 'y'), (-.74, .90, 2.66, 2.90, 'z-', ('500-D  ಸಿಲ್ಕ್ ಬೋರ್ಡ್',), 'k')], near=36000, mid=16000, far=5000, tiny=800, imp={}),
  lorry=dict(file='tata2515', turn=56, long=8.6, keep=70000, tyre='WHEEL', hubs=[(1.1, .48, 2.916, .52, .42), (-1.1, .48, 2.916, .52, .42), (1.1, .48, -1.062, .52, .62), (-1.1, .48, -1.062, .52, .62), (1.1, .48, -2.359, .52, .62), (-1.1, .48, -2.359, .52, .62)], mats={}, badges=[(0, 1.60, 3.6, 4.6, .11)],
    plates=[(-.22, .20, .60, .80, 'z+', ('KA 07', 'A 2264'), 'y')], near=32000, mid=15000, far=5000, tiny=800, imp={}),
  digger=dict(file='jcb', turn=0, long=7.7, blot=[(.0, .45, 1.7, 3.2, -3.1, -1.7), (.25, .75, 1.1, 1.75, .6, 1.9)], keep=90000, hubs=[(.95, .53, 1.39, .56, .30), (-.95, .53, 1.39, .56, .30), (.95, .72, -.86, .76, .34), (-.95, .72, -.86, .76, .34)], mats={}, near=40000, mid=16000, far=5000, tiny=800, imp={}),
)
def both(L, glass, rays=7, cut=()):   # the game draws only the front of a face: turn round what shows its back, double what shows both
    from mathutils.bvhtree import BVHTree; from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components; v, f = L['v'], L['f']
    if cut:   # small raised makers' badges come off
        _, wv = np.unique(np.round(v*2e4), axis=0, return_inverse=True); wv = wv.reshape(-1); g_ = wv[f]; n_ = wv.max()+1; cp = connected_components(coo_matrix((np.ones(len(f)*2), (np.r_[g_[:, 0], g_[:, 1]], np.r_[g_[:, 1], g_[:, 2]])), shape=(n_, n_)))[1][g_[:, 0]]; gone = np.zeros(len(f), bool)
        for x, y, z0, z1, r in cut: in_ = ((np.hypot(v[f][..., 0]-x, v[f][..., 1]-y) < r) & (v[f][..., 2] > z0) & (v[f][..., 2] < z1)).all(1); full = np.bincount(cp, in_)/np.maximum(np.bincount(cp), 1); gone |= full[cp] > .999
        print('   badges off', int(gone.sum()))
        for k in L:
            if k != 'v': L[k] = L[k][~gone]
        f = L['f']
    ok = np.flatnonzero(L['m'] != glass); T = BVHTree.FromPolygons(v.tolist(), f[ok].tolist()); P = v[f]; n = np.cross(P[:, 1]-P[:, 0], P[:, 2]-P[:, 0]); n /= np.linalg.norm(n, axis=1)[:, None]+1e-12; c = P.mean(1); r = np.random.default_rng(1); D = r.normal(size=(rays, 3)); D /= np.linalg.norm(D, axis=1)[:, None]; D[:, 1] = np.abs(D[:, 1])*.8-.12; see = np.zeros((len(f), 2))
    for i in ok:
        a = c[i]; m = n[i]
        for d in D:
            for e in (d, -d*[1, -1, 1]):
                s_ = 0 if e@m > .08 else 1 if e@m < -.08 else -1
                if s_ >= 0 and T.ray_cast(Vector(a+m*(.0015 if s_ == 0 else -.0015)), Vector(e), 6.)[0] is None: see[i, s_] += 1
    back = see[:, 1] > 0; front = see[:, 0] > 0; turn = back & ~front; two = back & front
    # whole sheets are turned, never one triangle out of the middle of a good one: those get a second side instead
    _, wv = np.unique(np.round(v*2e4), axis=0, return_inverse=True); g_ = wv.reshape(-1)[f].astype(np.int64); nv = g_.max()+1; e_ = np.concatenate([g_[:, [0, 1]], g_[:, [1, 2]], g_[:, [2, 0]]]); fi = np.tile(np.arange(len(f)), 3); ka, kb = e_[:, 0]*nv+e_[:, 1], e_[:, 1]*nv+e_[:, 0]; o_ = np.argsort(ka); q_ = np.searchsorted(ka[o_], kb); q_ = np.minimum(q_, len(ka)-1); hit = ka[o_][q_] == kb; cp = connected_components(coo_matrix((np.ones(hit.sum()), (fi[hit], fi[o_][q_][hit])), shape=(len(f), len(f))), directed=False)[1]
    ar = np.linalg.norm(np.cross(P[:, 1]-P[:, 0], P[:, 2]-P[:, 0]), axis=1); seen = back | front; share = np.bincount(cp, ar*turn)/np.maximum(np.bincount(cp, ar*seen), 1e-12); whole = share[cp] > .5; two = two | (turn & ~whole) | (whole & front & ~back); turn = whole; print('   wrong way round', int(turn.sum()), 'seen from both sides', int(two.sum())); L['f'][turn] = L['f'][turn][:, ::-1]
    for k in ('n', 'uv', 'src'): L[k][turn] = L[k][turn][:, ::-1]*(-1 if k == 'n' else 1)
    out = {k: (np.concatenate([a, a[two][:, ::-1]*(-1 if k == 'n' else 1)]) if k in ('f', 'n', 'uv', 'src') else np.concatenate([a, a[two]])) for k, a in L.items() if k != 'v'}; out['v'] = v; return out
def gather(o):   # the meshes in the scene by material, welded where the file had cut them up
    by = {}
    for x in [x for x in bpy.context.scene.objects if x.type == 'MESH']:
        if o.get('drop') and re.search(o['drop'], x.name+' '+x.data.name+' '+' '.join(m.name for m in x.data.materials if m)): continue
        me = x.data.copy(); me.transform(x.matrix_world); me.update()
        for i, m in enumerate(me.materials): by.setdefault(m.name if m else '-', []).append((me, i, m))
    for x in list(bpy.context.scene.objects): bpy.data.objects.remove(x)
    G = []
    for m, L in by.items():
        V, F, U, b = [], [], [], 0
        for me, i, _ in L:
            me.calc_loop_triangles(); n = len(me.loop_triangles); g = lambda c, a, k, t=np.float32: (lambda y: (c.foreach_get(a, y), y.reshape(-1, k) if k > 1 else y)[1])(np.zeros(len(c)*k, t)); v = g(me.vertices, 'co', 3); mi = g(me.loop_triangles, 'material_index', 1, np.int32); f = g(me.loop_triangles, 'vertices', 3, np.int32)[mi == i]; l = g(me.loop_triangles, 'loops', 3, np.int32)[mi == i]; uv = g(me.uv_layers[0].data, 'uv', 2)[l] if me.uv_layers else np.zeros((len(f), 3, 2)); V.append(v); F.append(f+b); U.append(uv); b += len(v)
        V, F, U = map(np.concatenate, (V, F, U)); size = np.ptp(V, axis=0).max(); q, inv = np.unique(np.round(V/size*2e5).astype(np.int64), axis=0, return_inverse=True); W = np.zeros((len(q), 3)); W[inv.reshape(-1)] = V; F = inv.reshape(-1)[F]; ok = (F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2]); _, one = np.unique(np.sort(F, 1), axis=0, return_index=True); ok &= np.isin(np.arange(len(F)), one); G.append(dict(m=m, mat=L[0][2], v=W, f=F[ok], uv=U[ok]))
    return G
def square(G, turn, long):   # turned to look ahead, middle on the ground, true length
    A = np.concatenate([g['v'][np.unique(g['f'])] for g in G]); a = math.radians(turn); R = np.array([[C(a), -S(a), 0], [S(a), C(a), 0], [0, 0, 1]]); AR = A@R.T; lo, hi = np.quantile(AR, .0005, axis=0), np.quantile(AR, .9995, axis=0); k = long/(hi-lo)[1]; c = np.array([(lo[0]+hi[0])/2, (lo[1]+hi[1])/2, lo[2]])
    for g in G: g['v'] = (g['v']@R.T-c)*k
def borrowed(w, glbs):   # one wheel off another model, put on at every corner
    bpy.ops.import_scene.gltf(filepath=f"{glbs}/{w['file']}.glb"); bpy.context.view_layer.update(); G = gather({}); square(G, w['turn'], w['long']); x, y, z = w['at']; out = []
    for g in G:
        P = g['v'][g['f']]; ok = ((np.hypot(P[..., 2]-y, -P[..., 1]-z) < w['r']) & (np.abs(P[..., 0]-x) < w['half'])).all(1)
        if ok.sum(): out.append(dict(g, f=g['f'][ok], uv=g['uv'][ok]))
    q = np.concatenate([g['v'][np.unique(g['f'])] for g in out if 'rubber' in g['m']]); lo, hi = q.min(0), q.max(0); c = (lo+hi)/2; k = w['R']/((hi-lo)[2]/2); print('   wheel', np.round(c, 3), 'r', round((hi-lo)[2]/2, 3), [(g['m'], len(g['f'])) for g in out])
    for g in out:
        ids, inv = np.unique(g['f'], return_inverse=True); v = (g['v'][ids]-c)*k; f = inv.reshape(-1, 3); V, F, U = [], [], []
        for i, (X_, Z_) in enumerate(w['to']):
            s_ = 1 if X_ > 0 else -1; u = v*[s_, s_, 1]; V.append(u+[X_, -Z_, w['R']]); F.append(f+i*len(v)); U.append(g['uv'])
        g['v'], g['f'], g['uv'] = map(np.concatenate, (V, F, U)); g['m'] = g['m'].replace('.', '_')
    return out
def load(name, o, glbs):   # one glTF model, thinned, in the game's axes, its wheels told apart
    bpy.ops.import_scene.gltf(filepath=f"{glbs}/{o.get('file', name)}.glb"); bpy.context.view_layer.update(); G = gather(o)
    A = np.concatenate([g['v'][np.unique(g['f'])] for g in G]); lo, hi = np.quantile(A, .0005, axis=0), np.quantile(A, .9995, axis=0); a = math.radians(o['turn']); R = np.array([[C(a), -S(a), 0], [S(a), C(a), 0], [0, 0, 1]]); AR = A@R.T; lo, hi = np.quantile(AR, .0005, axis=0), np.quantile(AR, .9995, axis=0); k = o['long']/(hi-lo)[1]; pt = math.radians(o.get('pitch', 0)); R = np.array([[1, 0, 0], [0, C(pt), S(pt)], [0, -S(pt), C(pt)]])@R if pt else R; B_ = np.quantile(A@R.T, .0005, axis=0), np.quantile(A@R.T, .9995, axis=0); lo, hi = B_ if pt else (lo, hi); c = np.array([(lo[0]+hi[0])/2, (lo[1]+hi[1])/2, lo[2]]); area = lambda v, f: np.linalg.norm(np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]]), axis=1).sum()/2
    for g in G: g['v'] = (g['v']@R.T-c)*k+[0, 0, o.get('lift', 0.)]
    if o.get('mirror'):   # built for the other side of the road
        for g in G: g['v'] = g['v']*[-1, 1, 1]; g['f'] = g['f'][:, ::-1]; g['uv'] = g['uv'][:, ::-1]
    if 'wheels' in o: G += borrowed(o['wheels'], glbs)
    if 'clear' in o:
        for g in list(G):   # what the picture leaves open is window
            im = next(n.image for n in g['mat'].node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and n.image.colorspace_settings.name == 'sRGB'); W_, H_ = im.size; px = np.zeros(W_*H_*4, np.float32); im.pixels.foreach_get(px); A_ = px.reshape(H_, W_, 4)[..., 3]; u_ = g['uv'].mean(1); hole = A_[(u_[:, 1] % 1*(H_-1)).astype(int), (u_[:, 0] % 1*(W_-1)).astype(int)] < .7; print('   clear', int(hole.sum()))
            if hole.any(): G.append(dict(g, m='clear', f=g['f'][hole], uv=g['uv'][hole])); g['f'], g['uv'] = g['f'][~hole], g['uv'][~hole]; o['mats'] = {'^clear$': 'glass', **o['mats']}
    for x0, x1, y0, y1, s_ in o.get('slabs', ()):   # a plate or a board where the file has none
        A_ = np.concatenate([g['v'][np.unique(g['f'])] for g in G]); near = (A_[:, 0] > x0) & (A_[:, 0] < x1) & (A_[:, 2] > y0) & (A_[:, 2] < y1); z_ = -s_*((-s_*A_[near][:, 1]).max()+.004) if near.any() else -s_*o['long']/2; th = .010*s_; q = np.array([(x, z_+d, y) for d in (0, th) for y in (y0, y1) for x in (x0, x1)], float); F = np.array([(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1), (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3)]); F = F[:, ::-1] if s_ < 0 else F; G.append(dict(m='slab', mat=None, v=q, f=F, uv=np.zeros((12, 3, 2)))); o['mats'] = {'^slab': 'white', **o['mats']}; o.setdefault('w', {}).setdefault('white', 2.5)
    for g in G: g['to'] = next((t for r, t in o['mats'].items() if re.search(r, g['m'])), None)
    G = [g for g in G if g['to'] != 'drop']
    for g in list(G) if 'lamps' in o else ():   # the clear covers of the lamps come off: what lies behind them is the lamp
        if g['to'] != 'glass': continue
        q = g['v'][g['f']].mean(1); gone = np.zeros(len(q), bool)
        for s_, y_ in o['lamps']: gone |= (-q[:, 1]*s_ > .36*o['long']) & (q[:, 2] < y_)
        if o.get('lampglass') and gone.any(): G.append(dict(g, m='lampglass', to='lens', f=g['f'][gone], uv=g['uv'][gone]))
        print('   lamp covers off', int(gone.sum())); g['f'], g['uv'] = g['f'][~gone], g['uv'][~gone]
    for g in G: g['w'] = math.sqrt(area(g['v'], g['f'])*len(g['f']))*(.6 if o.get('tyre') and re.search(o['tyre'], g['m']) else .02 if g['m'] in o.get('thin', {}) else 1)
    tot = sum(g['w'] for g in G); objs = []
    for g in G:
        if g['m'] in o.get('thin', {}):   # a net too fine to model at this size: one sheet behind its frame, the holes painted
            from scipy.ndimage import binary_closing, binary_dilation, distance_transform_edt, gaussian_filter; c_ = .014; q = g['v'][g['f']].mean(1); lo_ = q[:, [0, 2]].min(0)-3*c_; ij = ((q[:, [0, 2]]-lo_)/c_).astype(int); sh = tuple(ij.max(0)+4); n_ = np.zeros(sh); d_ = np.zeros(sh); np.add.at(n_, tuple(ij.T), 1); np.add.at(d_, tuple(ij.T), q[:, 1]); d_ /= np.maximum(n_, 1); i_ = distance_transform_edt(n_ == 0, return_distances=False, return_indices=True); d_ = gaussian_filter(d_[i_[0], i_[1]], 1.)+.006; cell = np.argwhere(binary_dilation(binary_closing(n_ > 0, iterations=2), iterations=1)); cn = np.array([(0, 0), (1, 0), (1, 1), (0, 1)]); at = cell[:, None]+cn; u_, iv = np.unique(at.reshape(-1, 2), axis=0, return_inverse=True); dd = d_[np.minimum(u_[:, 0], sh[0]-1), np.minimum(u_[:, 1], sh[1]-1)]; g['v'] = np.stack([lo_[0]+u_[:, 0]*c_, dd, lo_[1]+u_[:, 1]*c_], 1); iv = iv.reshape(-1, 4); g['f'] = np.concatenate([iv[:, [0, 1, 2]], iv[:, [0, 2, 3]]]); g['uv'] = np.zeros((len(g['f']), 3, 2)); g['w'] = 1e9
        want = max(60, o['keep']*g['w']/tot); me = bpy.data.meshes.new(g['m']); me.from_pydata(g['v'].tolist(), [], g['f'].tolist()); me.update(); u = me.uv_layers.new(name='SRC'); u.data.foreach_set('uv', g['uv'].astype(np.float32).ravel()); x = bpy.data.objects.new(g['m'], me); bpy.context.scene.collection.objects.link(x); to = next((t for r, t in o['mats'].items() if re.search(r, g['m'])), None); x['src'] = to or 'T:'+g['m']
        if not to: MAT.setdefault('T:'+g['m'], ((.5, .5, .5), .5, 0, .5)); mats['T:'+g['m']] = g['mat']; (MN.append('T:'+g['m']) if 'T:'+g['m'] not in MN else 0)
        if len(g['f']) > want: d = x.modifiers.new('d', 'DECIMATE'); d.ratio = want/len(g['f'])
        objs.append(x)
    dg = bpy.context.evaluated_depsgraph_get(); X = []
    for x in objs:
        me = bpy.data.meshes.new_from_object(x.evaluated_get(dg))
        if not len(me.polygons): continue
        y = bpy.data.objects.new('u', me); bpy.context.scene.collection.objects.link(y); bpy.ops.object.select_all(action='DESELECT'); y.select_set(True); bpy.context.view_layer.objects.active = y; u = me.uv_layers.new(name='UV'); me.uv_layers.active = u; bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.); bpy.ops.object.mode_set(mode='OBJECT')
        me = y.data; me.set_sharp_from_angle(angle=math.radians(38)); g = lambda c, a, k_, t=np.float32: (lambda y_: (c.foreach_get(a, y_), y_.reshape(-1, k_) if k_ > 1 else y_)[1])(np.zeros(len(c)*k_, t)); v = g(me.vertices, 'co', 3).astype(float); f = g(me.loops, 'vertex_index', 1, np.int32).reshape(-1, 3); N = g(me.corner_normals, 'vector', 3).reshape(-1, 3, 3).astype(float); ax = lambda a_: np.stack([a_[..., 0], a_[..., 2], -a_[..., 1]], -1); uv = g(me.uv_layers['UV'].data, 'uv', 2).reshape(-1, 3, 2).astype(float); src = g(me.uv_layers['SRC'].data, 'uv', 2).reshape(-1, 3, 2).astype(float); v, N = ax(v), ax(N); isl = islands(f, uv)   # every patch back to its true size
        n = isl.max()+1; a3 = np.bincount(isl, np.linalg.norm(np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]]), axis=1), n); e1, e2 = uv[:, 1]-uv[:, 0], uv[:, 2]-uv[:, 0]; a2 = np.bincount(isl, np.abs(e1[:, 0]*e2[:, 1]-e1[:, 1]*e2[:, 0]), n); uv *= np.sqrt(a3/np.maximum(a2, 1e-12))[isl][:, None, None]; keep = a3[isl] > 1e-9
        X.append(dict(v=v, f=f[keep], n=N[keep], uv=uv[keep], src=src[keep], w=np.full(keep.sum(), o.get('w', {}).get(x['src'], 1.)), m=np.full(keep.sum(), MN.index(x['src'])), part=np.zeros(keep.sum(), int), tyre=np.full(keep.sum(), bool(o.get('tyre') and re.search(o['tyre'], x['src'] if x['src'].startswith('T:') else x.name))))); print('  ', x.name, '->', x['src'], len(x.data.polygons), '->', keep.sum(), flush=True)
    b = np.cumsum([0]+[len(x['v']) for x in X]); L = {k_: np.concatenate([x[k_]+(b[i] if k_ == 'f' else 0) for i, x in enumerate(X)]) for k_ in X[0]}; L['step'] = np.repeat(np.arange(len(X)), [len(x['f']) for x in X]); L = both(L, glass=MN.index('glass'), rays=o.get('rays', 7), cut=o.get('badges', ())); L['tyre'] = L['tyre'].astype(bool); step = L.pop('step'); L['uv'] = L['uv']+np.stack([step*0., step*400.], -1)[:, None]
    # wheels: whatever lies wholly within a tyre turns with it
    hubs = []; two = False
    if 'hubs' in o:
        hubs = [(np.array(h[:3], float), h[3], h[4], 1 if h[2] > 0 else -1, 0) for h in o['hubs']]; two = sum(h[3] > 0 for h in hubs) == 1
    else:
        T_ = L['v'][np.unique(L['f'][L['tyre']])]; two = np.ptp(T_[:, 0]) < .5; hubs = []; zm = (T_[:, 2].min()+T_[:, 2].max())/2
        for sz in (1, -1):
            for sx in ((0,) if two or np.ptp(T_[(T_[:, 2]-zm)*sz > 0][:, 0]) < .4 else (1, -1)): t = T_[(T_[:, 2]*1.-zm)*sz > 0]; t = t[t[:, 0]*sx > 0] if sx else t; a_, b_ = np.quantile(t, .001, axis=0), np.quantile(t, .999, axis=0); hubs.append(((a_+b_)/2, (b_-a_)[1]/2, (b_-a_)[0]/2, sz, sx))
    from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
    _, wv = np.unique(np.round(L['v']*5e3).astype(np.int64), axis=0, return_inverse=True); wf = wv.reshape(-1)[L['f']]; n = wv.max()+1; comp = connected_components(coo_matrix((np.ones(len(wf)*2), (np.r_[wf[:, 0], wf[:, 0]], np.r_[wf[:, 1], wf[:, 2]])), (n, n)), directed=False)[1][wf[:, 0]]; P = L['v'][L['f']]
    for c_, r_, h_, sz, sx in hubs:
        ins = ((np.hypot(P[..., 1]-c_[1], P[..., 2]-c_[2]) < r_*1.02) & (np.abs(P[..., 0]-c_[0]) < h_*1.25)).all(1); fr = np.bincount(comp, ins)/np.maximum(np.bincount(comp), 1); L['part'][fr[comp] > .97] = 3 if sz < 0 else 2 if sx == 0 else 4 if sx > 0 else 5
    for c_, r_, h_, sz, sx in hubs if 'slice' in o else []:   # wheels that were modelled in one piece with their axles
        L['part'][((np.hypot(P[..., 1]-c_[1], P[..., 2]-c_[2]) < r_) & (np.abs(P[..., 0]-c_[0]) < o['slice'])).all(1)] = 3 if sz < 0 else 2
    for i, h in enumerate(hubs if 'hubs' in o else []):   # the true middle of what turned out to be the wheel
        q = L['v'][np.unique(L['f'][(L['part'] == (3 if h[3] < 0 else 2)) & (np.abs(P[:, 0, 0]-h[0][0]) < .35)])]; hubs[i] = (((q.min(0)+q.max(0))/2, np.ptp(q[:, 1])/2)+h[2:]) if len(q) else h
    print('   hubs', [(np.round(h[0], 3).tolist(), round(h[1], 3), round(h[2], 3)) for h in hubs], 'parts', np.bincount(L['part']).tolist(), 'height', round(L['v'][:, 1].max(), 2), 'width', round(np.ptp(L['v'][:, 0]), 2)); fw = [h for h in hubs if h[3] > 0]; rw = [h for h in hubs if h[3] < 0]; z3 = [0, 0, 0]; info = {k_: o[k_] for k_ in ('near', 'mid', 'far', 'tiny', 'imp')}
    if 'rake' in o:   # what turns with the bars: all that lies ahead of the steering line
        a_ = fw[0][0]; h0, h1 = [np.array([0, y_, a_[2]-.06-(y_-a_[1])*math.tan(math.radians(o['rake']))]) for y_ in (.95, .65)]; d = (h0-h1)/np.linalg.norm(h0-h1); ahead = (P[..., 2]-(h1[2]+(P[..., 1]-h1[1])*d[2]/d[1])) > -.06; cen = np.bincount(comp, ahead.mean(1))/np.maximum(np.bincount(comp), 1); L['part'][(cen[comp] > .93) & (L['part'] == 0) & o.get('bars', True)] = 1
        if 'saw' in o:   # one skin from end to end: saw it at the headset and under the leg shield
            c_ = P.mean(1); on = (ahead.mean(1) > .5) & (c_[:, 1] < o['saw'][0]) | (c_[:, 1] > o['saw'][1]) & (c_[:, 2] > .05); L['part'][on] = 1; w_ = fw[0]; L['part'][on & (np.hypot(c_[:, 1]-w_[0][1], c_[:, 2]-w_[0][2]) < w_[1]*1.03) & (np.abs(c_[:, 0]) < .075) & (c_[:, 1] < o['saw'][2])] = 2
        info['joints'] = [z3, h0.tolist(), fw[0][0].tolist(), rw[0][0].tolist(), d.tolist()]
    else: info['joints'] = [z3, z3, z3, [0, float(rw[0][0][1]), float(rw[0][0][2])], z3, fw[0][0].tolist(), fw[-1][0].tolist()]
    info['plates'] = o.get('plates'); info.update({'farz+': L['v'][:, 2].max(), 'farz-': -L['v'][:, 2].min(), 'farx+': L['v'][:, 0].max(), 'farx-': -L['v'][:, 0].min()}); info['pages'] = o.get('pages', 2); info['dye'] = o.get('dye'); info['keep'] = o.get('undyed'); info['blot'] = o.get('blot', []); info['tyres'] = [(h[0], h[1], h[2]) for h in hubs] if o['mats'] and 'rubber' in o['mats'].values() else []; L.pop('tyre'); return L, info
# ---------------------------------------------------------------- put together, unwrapped, baked
MN = list(MAT)
def loops(o, dg):   # one object as triangles with split normals and flat patches measured in metres
    e = o.evaluated_get(dg); me = bpy.data.meshes.new_from_object(e); me.transform(o.matrix_world); bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.triangulate(bm, faces=bm.faces[:], ngon_method='EAR_CLIP')
    if all(e_.is_manifold for e_ in bm.edges): bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(me); bm.free(); me.set_sharp_from_angle(angle=math.radians(o['smooth'])); n = len(me.polygons)
    g = lambda c, a, k, t=np.float32: (lambda x: (c.foreach_get(a, x), x.reshape(-1, k) if k > 1 else x)[1])(np.zeros(len(c)*k, t)); v = g(me.vertices, 'co', 3).astype(float); f = g(me.loops, 'vertex_index', 1, np.int32).reshape(-1, 3); N = g(me.corner_normals, 'vector', 3).reshape(-1, 3, 3); slot = g(me.polygons, 'material_index', 1, np.int32)
    ax = lambda a: np.stack([a[..., 0], a[..., 2], -a[..., 1]], -1); v, N = ax(v), ax(N).astype(float); uv = g(me.uv_layers[0].data, 'uv', 2).reshape(-1, 3, 2).astype(float).copy() if o['uv'] and me.uv_layers else np.zeros((n, 3, 2)); bpy.data.meshes.remove(me)
    fn = np.cross(v[f[:, 1]]-v[f[:, 0]], v[f[:, 2]]-v[f[:, 0]]); ar = np.linalg.norm(fn, axis=1)/2; box = (slot == 2) | (not o['uv']); a3 = np.abs(fn).argmax(1); side = a3*2+(np.take_along_axis(fn, a3[:, None], 1)[:, 0] > 0); P = v[f]
    for q in range(3): k = box & (a3 == q); uv[k] = P[k][:, :, [(1, 2), (0, 2), (0, 1)][q]]
    uv[box] += np.stack([200.+side[box]*20, slot[box]*40.], -1)[:, None]; k = (slot == 1) & ~box; uv[k] += [100., 0]; keep = ar > 1e-10
    return dict(v=v, f=f[keep], n=N[keep], uv=uv[keep], w=np.where(slot[keep] == 0, 1., .55)*o['w'], m=np.full(keep.sum(), MN.index(o['mat'])), part=np.full(keep.sum(), o['part']))
def islands(f, uv):   # triangles that hang together in the flat picture
    from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
    key = np.concatenate([f.reshape(-1, 1).astype(np.int64), np.round(uv.reshape(-1, 2)*2e4).astype(np.int64)], 1); _, c = np.unique(key, axis=0, return_inverse=True); c = c.reshape(-1, 3); n = c.max()+1; g = coo_matrix((np.ones(len(c)*2), (np.r_[c[:, 0], c[:, 0]], np.r_[c[:, 1], c[:, 2]])), (n, n)); return connected_components(g, directed=False)[1][c[:, 0]]
def lay_out(f, uv, w, pages, res, pad=5):   # every patch turned to its smallest box, the boxes stacked on the pages as large as they will go
    isl = islands(f, uv); n = isl.max()+1; o = np.argsort(isl, kind='stable'); cutp = np.searchsorted(isl[o], np.arange(n+1)); size = np.zeros((n, 2)); out = uv.copy()
    for i in range(n):
        t = o[cutp[i]:cutp[i+1]]; p = uv[t].reshape(-1, 2)*np.sqrt(w[t[0]]) if w[t[0]] < 1 else uv[t].reshape(-1, 2)*w[t[0]]; best = None
        for a in ([0.] if len(t) > 400 else np.arange(0, 90, 7.5)): c, s_ = math.cos(math.radians(a)), math.sin(math.radians(a)); q = p@np.array([[c, -s_], [s_, c]]); e = np.ptp(q, axis=0); best = (e[0]*e[1]+1e-4*a*e.max(), q, e) if best is None or e[0]*e[1] < best[0]-1e-9 else best
        q, e = best[1:]; q = q-q.min(0); q, e = (np.stack([q[:, 1], e[0]-q[:, 0]], 1), e[::-1]) if e[1] > e[0] else (q, e); out[t] = q.reshape(-1, 3, 2); size[i] = e
    order = np.argsort(-size[:, 1], kind='stable')
    def fit(k):
        S_ = [[(0, 0, res)] for _ in range(pages)]; pos = {}; b = np.ceil(size*k).astype(int)+pad*2
        for i in order:
            w_, h_ = b[i]
            if w_ > res: return None
            for pg in range(pages):
                sky = S_[pg]; best = None
                for a in range(len(sky)):
                    x = sky[a][0]
                    if x+w_ > res: break
                    y0, rem, j = 0, w_, a
                    while rem > 0 and j < len(sky): y0 = max(y0, sky[j][1]); rem -= sky[j][2]; j += 1
                    if y0+h_ <= res and (best is None or y0+h_ < best[0]): best = (y0+h_, x, y0)
                if best: break
            if not best: return None
            tp, x, y0 = best; ns = []
            for sx, sy, sw in sky:
                if sx+sw <= x or sx >= x+w_: ns.append((sx, sy, sw)); continue
                if sx < x: ns.append((sx, sy, x-sx))
                if sx+sw > x+w_: ns.append((x+w_, sy, sx+sw-x-w_))
            ns.append((x, tp, w_)); S_[pg] = sorted(ns); pos[i] = (pg, x+pad, y0+pad)
        return pos
    lo, hi = 20., 4000.
    for _ in range(9):
        k = math.sqrt(lo*hi); lo, hi = (k, hi) if fit(k) else (lo, k)
    pos = fit(lo); P = np.array([pos[i] for i in range(n)]); print('  ', n, 'patches at', round(lo), 'dots a metre'); return (out*lo+P[isl][:, None, 1:])/res, P[isl, 0], lo
def node_bake(objs, passes, res, spp=1):   # objs: one a page; passes: name -> emission node builder
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = spp; sc.cycles.use_denoising = False; sc.render.bake.margin = 6; sc.render.bake.use_clear = True; sc.render.threads_mode = 'FIXED'; sc.render.threads = int(os.environ.get('TH', 4)); out = {}
    for name, how in passes.items():
        for pg, o in enumerate(objs):
            r = res//2 if name == 'ao' else res; im = bpy.data.images.new(f'{name}{pg}', r, r, alpha=True, float_buffer=True, is_data=True); im.colorspace_settings.name = 'Non-Color'; sc.cycles.samples = 40 if name == 'ao' else spp; sc.render.bake.margin = 3 if name == 'ao' else 6
            for m in o.data.materials:
                nt = m.node_tree; t = nt.nodes.get('BAKE') or nt.nodes.new('ShaderNodeTexImage'); t.name = 'BAKE'; t.image = im; nt.nodes.active = t; how(m)
            bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o; bpy.ops.object.bake(type='AO' if name == 'ao' else 'EMIT'); a = np.zeros(r*r*4, np.float32); im.pixels.foreach_get(a); out.setdefault(name, []).append(a.reshape(r, r, 4)[::-1]); bpy.data.images.remove(im)
    return out
def emit(what):
    def f(m):
        nt = m.node_tree; e = nt.nodes.get('EM') or nt.nodes.new('ShaderNodeEmission'); e.name = 'EM'; out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'); s_ = what(m, nt)
        for l in list(e.inputs[0].links): nt.links.remove(l)
        if hasattr(s_, 'links'): nt.links.new(s_, e.inputs[0])
        else: e.inputs[0].default_value = s_
        nt.links.new(e.outputs[0], out.inputs[0])
    return f
def geo(k): return emit(lambda m, nt: (nt.nodes.get('GEO') or (lambda g: (setattr(g, 'name', 'GEO'), g)[1])(nt.nodes.new('ShaderNodeNewGeometry'))).outputs[k])
def noise(P, f, seed=0):   # value noise in space, a few octaves
    r = np.random.default_rng(seed); T = r.random((32, 32, 32)).astype(np.float32); s_ = np.zeros(P.shape[:-1], np.float32); a = 1.; t = 0
    for o_ in range(4): from scipy.ndimage import map_coordinates; s_ += a*map_coordinates(T, np.moveaxis(P*f*2**o_, -1, 0), order=1, mode='grid-wrap'); t += a; a *= .5
    return s_/t
def font(px, te=False):
    from fontTools.ttLib import TTFont; import io; from PIL import ImageFont; d = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))+'/assets/fonts/'; f = TTFont(d+('noto-sans-kannada-kannada-600-normal.woff2' if te else 'rajdhani-latin-600-normal.woff2')); f.flavor = None; b = io.BytesIO(); f.save(b); b.seek(0); return ImageFont.truetype(b, px)
def letter(im, dm, t, box, px, ink):   # a line in the middle of its box, each script in its own type, as large as it will go
    runs = re.findall(r'[\u0c80-\u0cff\u200c\u200d]+(?: +(?=[\u0c80-\u0cff])[\u0c80-\u0cff\u200c\u200d]+)*|[^\u0c80-\u0cff]+', t)
    for px in (px, None):
        if px is None: px = int(px0*min(1., (box[2]-box[0])*.92/wide))
        F_ = [font(int(px*(.72 if ord(r[0]) > 3000 else .95)), ord(r[0]) > 3000) for r in runs]; W_ = [f.getlength(r) for f, r in zip(F_, runs)]; wide = sum(W_); px0 = px
    x = (box[0]+box[2]-wide)/2; y = (box[1]+box[3])/2
    for f, r, w_ in zip(F_, runs, W_): b = f.getbbox(r.strip() or 'E'); q = (x, y-(b[1]+b[3])/2); im.text(q, r, font=f, fill=ink); dm.text(q, r, font=f, fill=255); x += w_
lin = lambda c: np.where(c <= .04045, c/12.92, ((np.maximum(c, 0)+.055)/1.055)**2.4); srgb = lambda c: np.where(c <= .0031308, c*12.92, 1.055*np.maximum(c, 1e-9)**(1/2.4)-.055)
def write(name, work, L, info, bakes, uv, page, res, k):   # dirt, wear, lettering; then the files folk_pack.mjs and ptex.py want
    from PIL import Image, ImageDraw; from scipy.ndimage import gaussian_filter, zoom; dust = np.array([.46, .385, .29]); grime = np.array([.075, .066, .055]); G = info.get('ground', 0.)
    for pg in range(len(bakes['pos'])):
        q = bakes['pos'][pg]; P = np.stack([q[..., 0], q[..., 2], -q[..., 1]], -1); q = bakes['nrm'][pg]; N = np.stack([q[..., 0], q[..., 2], -q[..., 1]], -1); on = bakes['pos'][pg][..., 3] > .5; ao = np.clip(zoom(bakes['ao'][pg][..., 0], 2, order=1), 0, 1); c = lin(bakes['col'][pg][..., :3]) if info.get('srgb') else bakes['col'][pg][..., :3].astype(float).copy(); ro, me, idn = (bakes['rmi'][pg][..., i].copy() for i in range(3)); mi = np.round(idn*255).astype(int); is_ = lambda *n: np.isin(mi, [MN.index(x) for x in n if x in MN]); y = P[..., 1]-G; paint = is_('paint', 'paintw'); take = np.array([MAT[x][3] for x in MN]+[0.]*(256-len(MN)))[np.clip(mi, 0, 255)]
        for y0, y1, m in info.get('band', []): h = (ss(y0-.0015, y0+.0015, P[..., 1])*ss(y1+.0015, y1-.0015, P[..., 1])*paint*(np.abs(N[..., 1]) < .5)*(P[..., 2] < -.52))[..., None]; c = c*(1-h)+lin(np.array(MAT[m][0]))*h; paint = paint & (h[..., 0] < .1)
        for t in TEXT:   # signwriting: whatever lies in the plane of the words takes them
            d = P-t['o']; r_ = t['r']/np.linalg.norm(t['r']); nn = np.cross(r_, t['u']); x_, y_, z_ = d@r_, d@t['u'], d@nn; col, _, scr = t['m'].partition(':'); px = 160; fn = font(px, scr == 'te'); b = fn.getbbox(t['s']); wd = (b[2]-b[0])/(b[3]-b[1])*t['h']; near = (np.abs(x_) < wd*.52) & (np.abs(y_) < t['h']*.55) & (np.abs(z_) < (.06 if scr else .012)) & (N@nn > .5) & ~is_('canvas')
            if not near.any(): continue
            t['done'] = 1
            im = Image.new('L', (b[2]-b[0]+20, b[3]-b[1]+20)); ImageDraw.Draw(im).text((10-b[0], 10-b[1]), t['s'], font=fn, fill=255); A = gaussian_filter(np.asarray(im).astype(float)/255, 1.5); sc_ = (b[3]-b[1])/t['h']; iy = np.clip(A.shape[0]/2-y_[near]*sc_, 0, A.shape[0]-1).astype(int); ix_ = np.clip(A.shape[1]/2+x_[near]*sc_, 0, A.shape[1]-1).astype(int); a = A[iy, ix_][:, None]; c[near] = c[near]*(1-a)+lin(np.array(MAT[col][0]))*a
        if info.get('dye'):   # paint that can be had in any colour: found by its hue, its shade kept
            g_ = srgb(np.clip(c, 0, 1)); mx = g_.max(-1); d_ = g_[..., 2]-g_[..., 0] if info['dye'] == 'blue' else g_[..., 0]-np.maximum(g_[..., 1], g_[..., 2]); hue = np.clip((d_-.10)/.12, 0, 1); hue = hue*~((np.abs(P[..., 0]) > info['keep'][0]) & (P[..., 2] < info['keep'][1]) & (y > info['keep'][2])) if info.get('keep') else hue; c = c*(1-hue[..., None])+lin(np.clip(mx*1.1, 0, 1))[..., None]*hue[..., None]; paint = paint | (hue > .5)
        for x0, x1, y0, y1, z0, z1 in info.get('blot', []):   # a maker's name painted out in the colour round it
            g_ = srgb(np.clip(c, 0, 1)); box = on & (np.abs(P[..., 0]) >= x0) & (np.abs(P[..., 0]) < x1) & (y > y0) & (y < y1) & (P[..., 2] > z0) & (P[..., 2] < z1) & (np.abs(N[..., 0]) > .8); body = box & (g_[..., 0]-g_[..., 2] > .28) & (g_[..., 0] > .5); odd = box & ~body
            if body.any(): k_ = gaussian_filter(odd.astype(float), 3)[..., None]*box[..., None]; k_ = np.clip(k_*2.5, 0, 1); c = c*(1-k_)+np.median(c[body], axis=0)*k_
        for x0, x1, y0, y1, sd, words, bg in info.get('plates') or []:   # number plates and signwriting, seen square on from in front, behind or a side
            ax_ = 'xz'.index(sd[0])*2; sg = 1 if sd[1] == '+' else -1; h_ = P[..., 2-ax_]; near = (h_ > x0) & (h_ < x1) & (y > y0) & (y < y1) & (N[..., ax_]*sg > .35) & (P[..., ax_]*sg > info['far'+sd]*.70)
            if not near.any(): print('   plate fell nowhere:', words, pg); continue
            W_, H_ = int((x1-x0)*1500), int((y1-y0)*1500); im = Image.new('RGB', (W_, H_), {'w': (236, 236, 230), 'y': (238, 182, 20), 'k': (22, 22, 22)}.get(bg, (0, 0, 0))); dr = ImageDraw.Draw(im); own = bg in 'wyk' and bg; m_ = Image.new('L', (W_, H_), 255 if own else 0); dm = ImageDraw.Draw(m_); ink = {'w': (20, 20, 20), 'y': (20, 20, 20), 'k': (255, 150, 20), 'i': (24, 52, 120)}.get(bg, (168, 30, 24))
            for i, t in enumerate(words):
                hh = H_/len(words); letter(dr, dm, t, (0, hh*i, W_, hh*(i+1)), hh*(.95 if bg != 'i' else 1.), ink)
            if own and bg != 'k': dr.rectangle((3, 3, W_-4, H_-4), outline=(20, 20, 20), width=4)
            u_ = (h_[near]-x0)/(x1-x0); u_ = u_ if sg*(1 if ax_ == 2 else -1) > 0 else 1-u_; iy, ix_ = np.clip(((1-(y[near]-y0)/(y1-y0))*H_).astype(int), 0, H_-1), np.clip((u_*W_).astype(int), 0, W_-1); s_ = 1500/k*.5; A = gaussian_filter(np.asarray(m_).astype(float)/255, s_)[iy, ix_][:, None]; I_ = np.dstack([gaussian_filter(np.asarray(im)[..., q_].astype(float)/255, s_) for q_ in range(3)])[iy, ix_]; I_ = I_ if own else np.array(ink)/255.; c[near] = c[near]*(1-A)+lin(I_*1.)*A
            if own: paint[near] = False; me[near] = 0; ro[near] = .5
        if is_('mesh').any(): q_ = np.stack([P[..., 0]/.020, (y/.0125)], -1); q_[..., 0] += .5*(np.floor(q_[..., 1]) % 2); f_ = np.abs((q_ % 1)-.5); hole = ss(.46, .34, f_[..., 0]+f_[..., 1]*.45)*is_('mesh'); c = c*(1-hole[..., None])+.006*hole[..., None]; me = me*(1-hole)
        n1, n2, n3 = noise(P, 1.7, 1), noise(P, 9., 2), noise(P*[1, .12, 1], 14., 3); up = np.clip(N[..., 1], 0, 1); H = np.zeros(P.shape[:2])
        c *= (1+.10*(n1-.5)+.05*(n2-.5))[..., None]
        # sun and washing fade the paint on top; dust lies on what faces up and where hands and rain do not reach
        lie = np.clip(up*1.2-.25, 0, 1)*(.30+.6*ss(.40, .62, n1))*.27+ss(.95, .30, ao)*.20*(.5+n2); splash = ss(.62, .16, y+.25*(n1-.5)+.10*(n2-.5))*(.35+.55*ss(.38, .62, n2)); run = ss(.56, .72, n3)*ss(.2, 1., 1-np.abs(N[..., 1]))*.20; d1 = np.clip(lie+splash*.6, 0, .85)*take*info.get('dirt', 1.); d2 = np.clip(run+ss(.5, .12, ao)*.55, 0, .8)*take*info.get('dirt', 1.)
        c = c*(1-d1[..., None]*.8)+dust*d1[..., None]*.8; c = c*(1-d2[..., None]*.7)+grime*d2[..., None]*.7; ro = ro+(.85-ro)*np.clip(d1*1.15+d2*.7, 0, 1); me = me*(1-np.clip(d1*1.2, 0, 1))
        if is_('chrome', 'steel', 'rim', 'under').any(): rs = is_('steel', 'rim', 'under')*ss(.55, .70, n2*.6+n1*.4)*.7+is_('chrome')*ss(.66, .74, n2)*.6; c = c*(1-rs[..., None])+np.array([.17, .062, .024])*(.6+.8*n2)[..., None]*rs[..., None]; ro = ro+(.88-ro)*rs; me = me*(1-rs)
        for axl, R, half in info.get('tyres', []):   # tread: shoulder blocks, three grooves
            t = is_('rubber') & (np.abs(np.hypot(P[..., 1]-axl[1], P[..., 2]-axl[2])-R*.93) < R*.09) & (np.abs(P[..., 0]-axl[0]) < half*1.2); a = np.arctan2(P[..., 1]-axl[1], P[..., 2]-axl[2]); x = (P[..., 0]-axl[0])/half; k_ = round(2*PI*R/.026); gr = (np.abs(((a*k_/2/PI+x*.55+(x > 0)*.5) % 1)-.5) < .16)*(np.abs(x) > .30)*(np.abs(x) < .93)+(np.abs(np.abs(x)-.28) < .045)+(np.abs(x) < .03); gr = np.clip(gr, 0, 1)*t*ss(R*.86, R*.93, np.hypot(P[..., 1]-axl[1], P[..., 2]-axl[2])); H -= gaussian_filter(gr.astype(float), 1.0)*.004; c *= (1-.72*gaussian_filter(gr.astype(float), .8))[..., None]
        if 'height' in info: H += info['height'](P, N, is_, n1, n2)
        c *= (1-.80*(1-ss(.0, .92, ao)))[..., None]; gl = is_('glass')
        gy, gx = np.gradient(H*k); nx, ny = np.clip(-gx, -1.2, 1.2), np.clip(-gy, -1.2, 1.2); l_ = np.sqrt(nx*nx+ny*ny+1); al = np.where(gl, .25, np.where(paint, 1-.4*np.clip(1-d1-d2, 0, 1), 1.)); fr = lambda a: a.reshape(res//2, 2, res//2, 2, -1).mean((1, 3)).squeeze()
        C_ = np.dstack([srgb(fr(np.where(on[..., None], np.clip(c, 0, 1), .1))), fr(al)]); N_ = np.dstack([fr(nx/l_)*.5+.5, .5-fr(ny/l_)*.5, fr(ro), fr(me)]); Image.fromarray((np.clip(C_, 0, 1)*255+.5).astype(np.uint8), 'RGBA').save(f'{work}/{name}_c{pg}.png'); Image.fromarray((np.clip(N_, 0, 1)*255+.5).astype(np.uint8), 'RGBA').save(f'{work}/{name}_n{pg}.png')
    for t in TEXT:
        if 'done' not in t: print('   lettering fell nowhere:', t['s'])
    gl = L['m'] == MN.index('glass'); g = L['part']+10*gl; o = np.argsort(g, kind='stable'); tri = o; corner = np.concatenate([L['v'][L['f']], L['n'], np.stack([uv[..., 0]+8*page[:, None]+16, uv[..., 1]], -1)], -1)[o]; pid = np.repeat(L['part'][o][:, None], 3, 1)[..., None]; full = np.concatenate([corner, np.ones(corner.shape[:2]+(1,)), pid, np.ones(corner.shape[:2]+(1,)), np.zeros(corner.shape[:2]+(1,))], -1).reshape(-1, 12).astype(np.float32); key = np.round(full[:, :8]*[2e4]*3+[0]*0, 0) if False else np.concatenate([np.round(full[:, :3]*2e4), np.round(full[:, 3:6]*200), np.round(full[:, 6:8]*4e4), full[:, 9:10]], 1).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); T3 = inv.reshape(-1, 3); ok = (T3[:, 0] != T3[:, 1]) & (T3[:, 1] != T3[:, 2]) & (T3[:, 0] != T3[:, 2]); T3 = T3[ok]; gs = g[o][ok]; full[first].tofile(f'{work}/{name}.v'); T3.astype(np.uint32).tofile(f'{work}/{name}.f'); parts = []
    for x in np.unique(gs): n = int((gs == x).sum()); parts.append(dict(f0=int((gs < x).sum()), nf=n, alpha=bool(x >= 10), tint=0, imp=1. if x >= 10 else info.get('imp', {}).get(int(x), 1.), kind='thing'))
    json.dump(dict(name=name, pages=len(bakes['pos']), parts=parts, joints=info['joints'], garage=1, **{k_: info[k_] for k_ in ('near', 'mid', 'far', 'tiny')}), open(f'{work}/{name}.json', 'w')); print(name, 'corners', len(first), 'triangles', len(T3), [(p_['nf'], p_['alpha']) for p_ in parts])
def scene(L, uv, page, pages):   # the same mesh, one object a page, for Cycles to look at
    objs = []; ids = np.unique(L['m'])
    for pg in range(pages):
        k = page == pg; f = L['f'][k]; me = bpy.data.meshes.new('b'); v = L['v'][f]; h_ = np.cross(v[:, 1]-v[:, 0], v[:, 2]-v[:, 0]); h_ /= np.linalg.norm(h_, axis=1)[:, None]+1e-12; v = (v+h_[:, None]*.0015).reshape(-1, 3); f = np.arange(len(v)).reshape(-1, 3)   # a hair off its own back, or panels with two sides shade each other black
        me.vertices.add(len(v)); me.vertices.foreach_set('co', np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1).astype(np.float32).ravel()); me.loops.add(len(f)*3); me.loops.foreach_set('vertex_index', f.ravel().astype(np.int32)); me.polygons.add(len(f)); me.polygons.foreach_set('loop_start', np.arange(0, len(f)*3, 3, dtype=np.int32)); u = me.uv_layers.new(name='B'); t = uv[k].reshape(-1, 2).copy(); t[:, 1] = 1-t[:, 1]; u.data.foreach_set('uv', t.astype(np.float32).ravel())
        if 'src' in L: q = me.uv_layers.new(name='SRC'); q.data.foreach_set('uv', L['src'][k].astype(np.float32).ravel()); q.active_render = True; me.uv_layers.active = me.uv_layers['B']
        for i in ids: me.materials.append(mat(MN[i]))
        me.polygons.foreach_set('material_index', np.searchsorted(ids, L['m'][k]).astype(np.int32)); me.update(); n = L['n'][k].reshape(-1, 3); me.normals_split_custom_set(np.stack([n[:, 0], -n[:, 2], n[:, 1]], 1).tolist()); o = bpy.data.objects.new('b', me); bpy.context.scene.collection.objects.link(o); objs.append(o)
    return objs
if __name__ == '__main__':
    import time; t0 = time.time(); bpy.ops.wm.read_factory_settings(use_empty=True); glbs, work, name = sys.argv[1:4]; os.makedirs(work, exist_ok=True)
    if name in MODELS: L, info = load(name, MODELS[name], glbs); uvs = L['uv']
    else:
        info = dict(auto=auto)[name](); dg = bpy.context.evaluated_depsgraph_get(); X = [loops(o, dg) for o in OBJ]; b = np.cumsum([0]+[len(x['v']) for x in X]); L = {k: np.concatenate([x[k]+(b[i] if k == 'f' else 0) for i, x in enumerate(X)]) for k in X[0]}; step = np.repeat(np.arange(len(X)), [len(x['f']) for x in X]); uvs = L['uv']+np.stack([step*0., step*400.], -1)[:, None]
    print('triangles', len(L['f']), round(time.time()-t0, 1), 's')
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    pages, res = info.get('pages', 2), 2048; uv, page, k = lay_out(L['f'], uvs, L['w'], pages, res); print('laid out', round(time.time()-t0, 1), 's'); objs = scene(L, uv, page, pages); me = bpy.data.meshes.new('g'); me.from_pydata([(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)], [], [(0, 1, 2, 3)]); bpy.context.scene.collection.objects.link(bpy.data.objects.new('g', me)); w_ = bpy.data.worlds.new('w'); bpy.context.scene.world = w_; w_.light_settings.distance = 1.2; base = {}
    for q, m in mats.items():   # where each surface gets its colour, roughness and metal from: a number or a picture
        b = next((x for x in m.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'), None)
        if not b: base[m.name] = [q, next(x for x in m.node_tree.nodes if x.type == 'TEX_IMAGE' and x.image and x.image.colorspace_settings.name == 'sRGB').outputs[0], .45, 0.]; continue
        base[m.name] = [q]+[(b.inputs[i].links[0].from_socket if b.inputs[i].links else (tuple(b.inputs[i].default_value) if i == 'Base Color' else b.inputs[i].default_value)) for i in ('Base Color', 'Roughness', 'Metallic')]
    def rmi(m, nt):
        n, _, r, k_ = base[m.name]; c = nt.nodes.get('RMI') or nt.nodes.new('ShaderNodeCombineColor'); c.name = 'RMI'
        for j, v in enumerate((r, k_, MN.index(n)/255)): (nt.links.new(v, c.inputs[j]) if hasattr(v, 'links') else setattr(c.inputs[j], 'default_value', v))
        return c.outputs[0]
    B = node_bake(objs, dict(pos=geo('Position'), nrm=geo('Normal'), col=emit(lambda m, nt: base[m.name][1]), rmi=emit(rmi), ao=lambda m: None), res); print('baked', round(time.time()-t0, 1), 's'); write(name, work, L, info, B, uv, page, res, k); print('done', round(time.time()-t0, 1), 's')
