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
MAT = dict(paint=((.93, .66, .07), .24, 0, 1), canvas=((.075, .075, .08), .62, 0, 1), rubber=((.055, .054, .052), .82, 0, 1), black=((.05, .05, .052), .38, 0, .8), chrome=((.82, .82, .80), .16, 1, .3), rim=((.55, .55, .53), .42, .7, 1), steel=((.30, .29, .28), .5, .8, 1),
           seat=((.16, .045, .05), .42, 0, .5), lens=((.86, .88, .86), .06, .55, .1), amber=((.95, .42, .04), .12, 0, .2), red=((.62, .03, .03), .12, 0, .2), plate=((.95, .76, .08), .4, 0, .6), ink=((.03, .03, .03), .5, 0, .2), mat=((.11, .10, .09), .88, 0, 1), stripe=((.70, .07, .06), .3, 0, .6), white=((.88, .87, .82), .35, 0, .7), glass=((.03, .035, .035), .04, 0, .15), mirror=((.75, .8, .85), .03, 1, .1), lemon=((.86, .78, .12), .45, 0, 0), chilli=((.12, .36, .06), .35, 0, 0), under=((.06, .058, .055), .85, .1, 1))
mats = {}
def mat(n):
    if n not in mats: m = bpy.data.materials.new(n); m.use_nodes = True; c, r, k, _ = MAT[n]; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (*[((x+.055)/1.055)**2.4 if x > .04 else x/12.92 for x in c], 1); b.inputs['Roughness'].default_value = r; b.inputs['Metallic'].default_value = k; mats[n] = m
    return mats[n]
OBJ = []
def add(v, f, m, part=0, smooth=35, solid=0, off=-1, bevel=0, seg=2, sub=0, mirror=False):
    me = bpy.data.meshes.new('p'); v = np.asarray(v, float); me.from_pydata([(x, -z, y) for x, y, z in v], [], [list(map(int, q)) for q in f]); me.update(); o = bpy.data.objects.new('p', me); bpy.context.scene.collection.objects.link(o); me.materials.append(mat(m)); o['part'] = part
    if sub: d = o.modifiers.new('s', 'SUBSURF'); d.levels = d.render_levels = sub
    if solid: d = o.modifiers.new('t', 'SOLIDIFY'); d.thickness = solid; d.offset = off
    if bevel: d = o.modifiers.new('b', 'BEVEL'); d.width = bevel; d.segments = seg; d.limit_method = 'ANGLE'; d.angle_limit = math.radians(40)
    if mirror: d = o.modifiers.new('m', 'MIRROR')
    o['smooth'] = smooth; OBJ.append(o); return o
def surf(fn, nu, nv, m, closed=False, flip=False, **k):
    u, v = np.meshgrid(np.linspace(0, 1, nu+1)[:nu if closed else nu+1], np.linspace(0, 1, nv+1), indexing='ij'); P = np.stack(np.broadcast_arrays(*fn(u, v)), -1).reshape(-1, 3); n = nv+1; F = []
    for i in range(nu):
        for j in range(nv): a = i*n+j; b = ((i+1) % nu if closed else i+1)*n+j; F.append((a, a+1, b+1, b) if flip else (a, b, b+1, a+1))
    return add(P, F, m, **k)
def tube(pts, r, m, seg=10, closed=False, flat=1., caps=True, **k):   # a bent pipe through points, smoothed
    p = np.asarray(pts, float); n = len(p); t = np.gradient(p, axis=0) if not closed else np.roll(p, -1, 0)-np.roll(p, 1, 0); t /= np.linalg.norm(t, axis=1)[:, None]; a = np.array([0, 1., 0]) if abs(t[0][1]) < .9 else np.array([1., 0, 0]); V = []; r = np.broadcast_to(r, n)
    for i in range(n): x = np.cross(a, t[i]); x /= np.linalg.norm(x); a = np.cross(t[i], x); th = np.arange(seg)/seg*2*PI; V.append(p[i]+r[i]*(np.outer(C(th), x)+np.outer(S(th), a)*flat))
    F = [(i*seg+j, i*seg+(j+1) % seg, ((i+1) % n)*seg+(j+1) % seg, ((i+1) % n)*seg+j) for i in range(n if closed else n-1) for j in range(seg)]
    if not closed and caps: F += [tuple(range(seg))[::-1], tuple(range((n-1)*seg, n*seg))]
    return add(np.concatenate(V), F, m, **k)
def curve(pts, n=24):   # Catmull-Rom through a few points
    p = np.asarray(pts, float); q = np.vstack([2*p[0]-p[1], p, 2*p[-1]-p[-2]]); t = np.linspace(0, len(p)-1.0001, n); i = t.astype(int); u = (t-i)[:, None]; a, b, c, d = q[i], q[i+1], q[i+2], q[i+3]; return .5*(2*b+(c-a)*u+(2*a-5*b+4*c-d)*u*u+(3*b-a-3*c+d)*u**3)
def box(c, s, m, bevel=.004, r=None, **k):
    x, y, z = np.array(s)/2; V = np.array([(i*x, j*y, l*z) for i in (-1, 1) for j in (-1, 1) for l in (-1, 1)]); V = V@np.asarray(r).T if r is not None else V; return add(V+np.array(c), [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], m, bevel=min(bevel, min(s)*.45), **k)
def lathe(prof, o, axis, m, seg=40, **k):   # prof: (radius, along)
    ax = np.asarray(axis, float); ax /= np.linalg.norm(ax); a = np.cross(ax, [0, 1, 0]) if abs(ax[1]) < .9 else np.cross(ax, [1, 0, 0]); a /= np.linalg.norm(a); b = np.cross(ax, a); th = np.arange(seg)/seg*2*PI; V = []; n = len(prof)
    for r, h in prof: V.append(np.asarray(o)+ax*h+max(r, 1e-4)*(np.outer(C(th), a)+np.outer(S(th), b)))
    return add(np.concatenate(V), [(i*seg+j, i*seg+(j+1) % seg, (i+1)*seg+(j+1) % seg, (i+1)*seg+j) for i in range(n-1) for j in range(seg)], m, **k)
def text(s, h, o, right, up, m, depth=.002):
    c = bpy.data.curves.new('t', 'FONT'); c.body = s; c.size = h; c.align_x = 'CENTER'; c.align_y = 'CENTER'; c.extrude = depth; c.resolution_u = 2; t = bpy.data.objects.new('t', c); bpy.context.scene.collection.objects.link(t); bpy.context.view_layer.update(); me = bpy.data.meshes.new_from_object(t.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(t)
    v = np.array([tuple(x.co) for x in me.vertices]); r, u = np.asarray(right, float), np.asarray(up, float); P = np.asarray(o)+np.outer(v[:, 0], r)+np.outer(v[:, 1], u)+np.outer(v[:, 2], np.cross(r, u)); add(P, [tuple(p.vertices) for p in me.polygons], m)
def cut(o, tool):   # saw a shape out of a panel
    d = o.modifiers.new('c', 'BOOLEAN'); d.object = tool; d.operation = 'DIFFERENCE'; d.solver = 'EXACT'; tool['tool'] = 1; OBJ.remove(tool)
def wheel(c, R, w, part, rim='rim', knobs=36, dish=1.):
    c = np.array(c, float); b = w/2
    def tyre(u, v):   # tread blocks between grooves, a rounded shoulder, writing-smooth walls
        a = v*2*PI; q = u*2-1; s = np.sign(q)*np.abs(q); x = b*np.where(np.abs(q) < .55, q/.55*.78, np.sign(q)*(.78+.22*S((np.abs(q)-.55)/.45*PI*.72)/S(PI*.36*1.0+PI*.14))); r = np.where(np.abs(q) < .55, R-.007*(q/.55)**2, R-.007-(R*.36)*((np.abs(q)-.55)/.45)**1.5); g = (np.abs(((a*knobs/2/PI+np.where(q > 0, .5, 0)) % 1)-.5) > .36)*(np.abs(q) > .12)*(np.abs(q) < .62)+(np.abs(np.abs(q)-.12) < .04)
        r = r-.006*g; return c[0]+np.clip(x, -b, b), c[1]+r*C(a), c[2]+r*S(a)
    surf(tyre, 30, knobs*5, 'rubber', part=part, smooth=50); r = R*.645
    for s in (1, -1): lathe([(r*1.0, .30*w), (r*1.03, .40*w), (r*.97, .43*w), (r*.92, .30*w), (r*.80, .14*w), (r*.62, .10*w*dish), (r*.55, .20*w*dish), (r*.30, .22*w*dish), (r*.28, .36*w*dish), (r*.20, .42*w*dish), (.001, .42*w*dish)], c, (s, 0, 0), rim, seg=36, part=part)
    for s in (1, -1):
        for i in range(4): a = i*PI/2+.4; lathe([(.009, 0), (.009, .012), (.001, .013)], c+[s*.20*w*dish, r*.45*C(a), r*.45*S(a)], (s, 0, 0), 'steel', seg=6, part=part)
# ---------------------------------------------------------------- the auto
def auto():
    # plan of the tub: up the left side, round the back, down the right
    side = np.array([(.505, .66), (.545, .40), (.575, .0), (.600, -.45), (.612, -.80), (.612, -1.08)]); a = np.linspace(0, PI/2, 9)[1:]; back = np.stack([.612-.19+.19*C(a), -1.08-.24*S(a)], 1); left = np.vstack([curve(side, 40), back, [[.2, -1.333], [0, -1.336]]]); plan = np.vstack([left, (left*[-1, 1])[-2::-1]]); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(plan, axis=0), axis=1))]; L /= L[-1]; at = lambda s: (np.interp(s, L, plan[:, 0]), np.interp(s, L, plan[:, 1]))
    top = lambda z: .40+.58*ss(-.24, -.58, z)+.50*ss(.36, .70, z); low = lambda z: .285+.07*ss(-1.0, -1.35, z)
    def outward(s): x0, z0 = at(np.clip(s-.004, 0, 1)); x1, z1 = at(np.clip(s+.004, 0, 1)); dx, dz = x1-x0, z1-z0; l = np.hypot(dx, dz)+1e-9; return -dz/l, dx/l
    def tub(u, v):   # a pressed rib runs round it, and the sheet is a little fuller in the middle
        s = u; x, z = at(s); y0, y1 = low(z), top(z); y = y0+(y1-y0)*v; nx, nz = outward(s); h = .016*S(np.clip(v, 0, 1)*PI)+.007*np.exp(-((y-.66)/.014)**2)-.012*ss(.06, 0, v)*0; return x+nx*h, y, z+nz*h
    t = surf(tub, 190, 34, 'paint', solid=.010, off=-1, flip=True, bevel=.004)
    for s in (1, -1): cut(t, lathe([(.001, -.2), (.262, -.2), (.262, .2), (.001, .2)], (s*.60, .215, -.98), (1, 0, 0), 'under', seg=48))
    for s in (1, -1):   # rolled lips of the wheel arches, and the dark house behind them
        def lip(u, v, s=s): a = PI*(-.06+1.12*u); r = .262+.016*S(v*PI); return s*(.606+.040*(1-v)*1.0+.004), .215+r*S(a)-.0*v, -.98-r*C(a)
        surf(lip, 36, 6, 'paint', solid=.006, flip=s < 0); surf(lambda u, v, s=s: (s*(.60-.24*v), .215+.266*S(PI*u), -.98-.266*C(PI*u)), 24, 3, 'under', flip=s < 0); lathe([(.266, 0), (.001, 0)], (s*.36, .215, -.98), (s, 0, 0), 'under', seg=36)
    # stripes signwriters add
    for y0, y1, m in ((.735, .752, 'stripe'), (.758, .764, 'white')): surf(lambda u, v, y0=y0, y1=y1: (lambda s: (lambda x, z, n: (x+n[0]*.0195, y0+(y1-y0)*v+0*x, z+n[1]*.0195))(*at(s), outward(s)))(.300+.400*u), 90, 1, m, flip=True)
    # nose: a curved shield with an arch over the wheel
    hw = lambda v: .36+.17*ss(0, .75, v); zc = lambda v: 1.035+.030*S(PI*np.clip(v*1.05, 0, 1))-.115*v**2; A = 1.28
    def nose(u, v, d=0.): q = u*2-1; yb = .30+.205*(1-np.abs(q)**2.6); y = yb+(1.005-yb)*v; w = hw((y-.30)/.705)*(1+.0*q); a = q*A; x = w*S(a)/S(A); dep = .36+.03*v; z = zc((y-.30)/.705)-dep*(1-C(a))/(1-C(A)); n = np.stack([S(a)*.8, 0*a+.12, C(a)], 0); n = n/np.linalg.norm(n, axis=0); h = d+.010*np.exp(-((np.abs(q)-.42)/.035)**2)*ss(.0, .25, v)*ss(1.0, .75, v); return x+n[0]*h, y+n[1]*h, z+n[2]*h
    surf(nose, 72, 34, 'paint', solid=.010, off=-1, bevel=.003); at_nose = lambda q, y, d=0.: np.array([float(np.squeeze(k)) for k in nose(np.array([[(q+1)/2]]), np.array([[(y-(.30+.205*(1-abs(q)**2.6)))/(1.005-(.30+.205*(1-abs(q)**2.6)))]]), d)])
    surf(lambda u, v: nose(u, .02+.0*v, .004+.012*v), 60, 2, 'black', solid=.012)
    # windscreen in its rubber, header over it
    base = lambda u: nose(u, 1.0*np.ones_like(u)); Hx = lambda u: .515*S((u*2-1)*A)/S(A); Hz = lambda u: .765-.215*(1-C((u*2-1)*A))/(1-C(A)); scr = lambda u, v: (lambda b: (b[0]*(1-v)+Hx(u)*v, 1.012+(1.535-1.012)*v, (b[2]-.004)*(1-v)+Hz(u)*v+.018*S(PI*v)))(base(u))
    surf(lambda u, v: scr(.035+.93*u, .02+.96*v), 36, 12, 'glass'); g = [np.stack([np.squeeze(k) for k in scr(np.r_[np.linspace(.02, .98, 40), np.full(14, .98), np.linspace(.98, .02, 40), np.full(14, .02)], np.r_[np.full(40, .01), np.linspace(.01, .99, 14), np.full(40, .99), np.linspace(.99, .01, 14)])], 1)][0]; tube(g, .015, 'black', seg=8, closed=True); mid = np.stack([np.squeeze(k) for k in scr(np.full(8, .5), np.linspace(0, 1, 8))], 1)
    w0 = np.array([np.squeeze(k) for k in scr(np.array(.60), np.array(.02))])+[0, 0, .02]; tube(curve([w0, w0+[-.07, .17, -.012], w0+[-.16, .31, -.045]], 8), .004, 'black', seg=6); tube(curve([w0+[-.02, .22, -.03], w0+[-.15, .30, -.043], w0+[-.27, .37, -.075]], 8), .006, 'rubber', seg=6); lathe([(.016, 0), (.016, .015), (.001, .02)], w0+[0, 0, -.014], (0, 0, 1), 'black', seg=14)
    # canvas hood over tubular bows: along the roof and down the back
    line = curve([(.835, 1.535), (.70, 1.615), (.35, 1.685), (-.15, 1.705), (-.62, 1.700), (-.98, 1.655), (-1.20, 1.52), (-1.295, 1.32), (-1.325, 1.10), (-1.33, .955)], 90); Lh = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]; Lh /= Lh[-1]; T_ = np.gradient(line, axis=0); T_ /= np.linalg.norm(T_, axis=1)[:, None]; Nh = np.stack([-T_[:, 1], T_[:, 0]], 1); Nh *= -1 if Nh[30, 1] < 0 else 1
    bows = [.03, .27, .47, .64, .80]
    def hood(u, v, d=0.):
        i = lambda a: np.interp(v, Lh, a); z, y, nz, ny = i(line[:, 0]), i(line[:, 1]), i(Nh[:, 0]), i(Nh[:, 1]); q = u*2-1; a = np.abs(q); W = .535+.09*ss(0, .35, v); D = .235+.16*np.exp(-((v-.72)/.10)**2)+.0*v; e = 2/3.4; th = a*PI/2; f, g = S(th)**e, 1-np.maximum(C(th), 0)**e
        sag = -.013*(1-np.max([np.exp(-((v-b)/.020)**2) for b in bows], 0))*(1-g)*(v < .86); wr = .0022*S(v*190+q*9)*S(q*7+v*13)*ss(.2, .8, a); return np.sign(q)*(W+wr)*f, y+ny*(sag+d-D*g), z+nz*(sag+d-D*g)
    surf(hood, 56, 110, 'canvas', solid=.007, off=-1)
    for b in bows[1:]: p = np.stack([np.squeeze(k) for k in hood(np.linspace(.0, 1, 40), np.full(40, b), -.022)], 1); tube(p*[.985, 1, 1], .011, 'black', seg=8)
    for q in (.004, .996): p = np.stack([np.squeeze(k) for k in hood(np.full(70, q), np.linspace(0, 1, 70), 0.)], 1); tube(p, .0075, 'black', seg=6)
    p = np.stack([np.squeeze(k) for k in hood(np.linspace(0, 1, 40), np.full(40, .002), 0.)], 1); tube(p, .010, 'black', seg=8)
    for s in (.28, .72): surf(lambda u, v, s=s: hood(s+(u-.5)*.018, v*.97, .0035), 2, 90, 'black')   # sewn seams
    surf(lambda u, v: hood(.29+.42*u, .80+.115*v, .004), 20, 14, 'glass'); q_ = np.r_[np.linspace(.28, .72, 20), np.full(10, .72), np.linspace(.72, .28, 20), np.full(10, .28)]; v_ = np.r_[np.full(20, .795), np.linspace(.795, .92, 10), np.full(20, .92), np.linspace(.92, .795, 10)]; tube(np.stack([np.squeeze(k) for k in hood(q_, v_, .004)], 1), .008, 'black', seg=6, closed=True)
    # the board over the windscreen, posts, rails on the traffic side, rolled-up curtain on the other
    surf(lambda u, v: (.40*(u*2-1), 1.545+.085*v, .845-.10*(u*2-1)**2*1.0-.035*v), 20, 3, 'white', solid=.008); text('SAI KRUPA', .062, (0, 1.588, .838), (-1, 0, 0), (0, .925, -.38), 'stripe')
    for s in (1, -1):
        tube(curve([(s*.505, .985, .665), (s*.512, 1.25, .60), (s*.52, 1.50, .545)], 10), .016, 'black'); tube([(s*.566, .40, -.12), (s*.572, .9, -.125), (s*.578, 1.46, -.13)], .013, 'black'); tube([(s*.602, .95, -.93), (s*.600, 1.50, -.94)], .013, 'black'); tube(curve([(s*.52, 1.50, .545), (s*.572, 1.475, .15), (s*.590, 1.470, -.35), (s*.597, 1.465, -.95)], 16), .013, 'black')
        for i in range(6): lathe([(.006, 0), (.006, .004), (.001, .006)], (s*(.606+.004*(i % 2)), .93, -.72-.06*i), (s, 0, 0), 'steel', seg=8)
    for y in (.62, .80, .98): tube(curve([(-.575, y, -.12), (-.60, y, -.35), (-.606, y, -.62 if y < .9 else -.92)], 10), .010, 'chrome')
    surf(lambda u, v: ((.612+.024*C(u*2*PI*2.2)*(1-.12*u)), 1.415+.024*S(u*2*PI*2.2)*(1-.12*u)-.012*S(v*PI*3)**2, .42-1.25*v), 34, 40, 'canvas', solid=.003)
    for z in (.30, -.12, -.72): tube([(.612+.029*C(a), 1.413+.029*S(a), z) for a in np.linspace(0, 2*PI, 13)[:-1]], .004, 'black', seg=5, closed=True)
    # inside: floor, dash, benches, screen behind the driver
    surf(lambda u, v: (.545*(u*2-1), .318+.003*(np.abs((u*24) % 1-.5) > .25), .70-1.27*v), 96, 6, 'mat'); box((0, .27, -.35), (.70, .09, 1.55), 'under'); box((0, .30, -.95), (.62, .22, .60), 'under', bevel=.03)
    surf(lambda u, v: (lambda n: (n[0]*.93, n[1]-.02, n[2]-.05))(nose(.06+.88*u, .25+.72*v)), 30, 10, 'black', flip=True, solid=.004); box((.0, .955, .74), (.74, .035, .19), 'black', bevel=.012); box((.36, 1.035, .66), (.13, .10, .09), 'black', bevel=.008); box((.36, 1.045, .612), (.095, .035, .006), 'lens', bevel=.002); box((.36, 1.005, .612), (.10, .016, .006), 'stripe', bevel=.002)
    def bench(z0, z1, y, w, h, m, back=None):
        def pad(u, v): q = u*2-1; r = v*2*PI; cz, cy, rz, ry = (z0+z1)/2, y-h/2, abs(z1-z0)/2, h/2; e = .5; a = np.sign(C(r))*np.abs(C(r))**e; b = np.sign(S(r))*np.abs(S(r))**e; k = (1-np.abs(q)**14)**.5; return w*q, cy+ry*b*(.80+.20*k)*(1+.0*q)+(.006*np.cos(q*w/.055*PI)*(b > .4))*k, cz+rz*a*(.94+.06*k)
        surf(pad, 84, 36, m, flip=True)
    bench(-.06, .33, .690, .40, .105, 'seat'); box((0, .47, .14), (.72, .30, .34), 'black', bevel=.01); bench(-.99, -.52, .655, .555, .12, 'seat'); box((0, .46, -.74), (1.08, .27, .42), 'black', bevel=.01)
    def rest(u, v): q = u*2-1; r = v*2*PI; e = .5; a = np.sign(C(r))*np.abs(C(r))**e; b = np.sign(S(r))*np.abs(S(r))**e; y = .905+.235*b; k = (1-np.abs(q)**14)**.5; return .555*q, y, -1.075-.18*(y-.905)*.9+.05*a*(.8+.2*k)+(.006*np.cos(q*.555/.055*PI)*(a > .4))
    surf(rest, 84, 36, 'seat'); surf(lambda u, v: (.55*(u*2-1), .33+.62*v, -.115+.0*u), 12, 6, 'paint', solid=.012); tube(curve([(-.55, .955, -.115), (0, .965, -.115), (.55, .955, -.115)], 12), .012, 'black'); [tube([(x, .96, -.115), (x, 1.46, -.128)], .006, 'chrome', seg=6) for x in (-.36, -.18, 0., .18, .36)]
    # lights, plates, engine door, bumper, mirrors
    p = at_nose(0, .800); lathe([(.100, -.02), (.102, .015), (.092, .034), (.084, .036), (.082, .030)], p, (0, .06, 1), 'chrome', seg=44); lathe([(.083, .030), (.060, .042), (.030, .048), (.001, .050)], p, (0, .06, 1), 'lens', seg=36); lathe([(.118, -.03), (.116, .002), (.100, .006)], p, (0, .06, 1), 'paint', seg=44)
    for s in (1, -1): p = at_nose(s*.50, .80); n = np.array([s*.55, .05, .85]); lathe([(.040, -.005), (.040, .012), (.034, .016)], p, n, 'black', seg=24); lathe([(.034, .012), (.030, .030), (.016, .040), (.001, .042)], p, n, 'amber', seg=24)
    p = at_nose(0, .628); r_ = np.array([[1, 0, 0], [0, .995, -.1], [0, .1, .995]]); box(p+[0, 0, .012], (.30, .085, .006), 'plate', bevel=.004, r=r_); text('TS 09 UB 4127', .040, p+[0, .001, .0165], (-1, 0, 0), (0, .995, -.1), 'ink', .0012)
    for s in (1, -1): box((s*.50, .800, -1.318), (.085, .155, .030), 'black', bevel=.01, r=[[.94, 0, -s*.34], [0, 1, 0], [s*.34, 0, .94]]); box((s*.505, .828, -1.333), (.066, .070, .016), 'red', bevel=.006, r=[[.94, 0, -s*.34], [0, 1, 0], [s*.34, 0, .94]]); box((s*.505, .760, -1.333), (.066, .050, .016), 'amber', bevel=.006, r=[[.94, 0, -s*.34], [0, 1, 0], [s*.34, 0, .94]])
    surf(lambda u, v: ((.37-.0*v)*(u*2-1), .425+.34*v, -1.3565-.006*S(PI*v)), 20, 10, 'paint', solid=.006, off=0, bevel=.003, flip=True)
    for i in range(7):
        for s in (1, -1): box((s*.185, .485+.034*i, -1.367), (.25, .014, .010), 'black', bevel=.004, r=[[1, 0, 0], [0, .8, .6], [0, -.6, .8]])
    for s in (1, -1): lathe([(.012, 0), (.012, .012), (.001, .014)], (s*.33, .735, -1.362), (0, 0, -1), 'chrome', seg=14)
    box((0, .845, -1.362), (.30, .150, .007), 'plate', bevel=.004); text('TS 09 UB', .054, (0, .880, -1.3665), (1, 0, 0), (0, 1, 0), 'ink', .0012); text('4127', .062, (0, .815, -1.3665), (1, 0, 0), (0, 1, 0), 'ink', .0012); text('HORN OK PLEASE', .052, (0, .940, -1.3535), (1, 0, 0), (0, 1, 0), 'stripe', .0012)
    tube(curve([(.60, .40, -1.10), (.585, .395, -1.30), (.48, .39, -1.405), (0, .39, -1.415), (-.48, .39, -1.405), (-.585, .395, -1.30), (-.60, .40, -1.10)], 48), .018, 'black', seg=12); [box((s*.30, .40, -1.375), (.03, .03, .08), 'black') for s in (1, -1)]
    for s in (1, -1): tube(curve([(s*.50, 1.04, .66), (s*.60, 1.09, .72), (s*.665, 1.15, .73)], 10), .006, 'black', seg=7); lathe([(.001, .020), (.040, .016), (.060, .004), (.062, -.006), (.056, -.008)], (s*.675, 1.19, .73), (0, 0, 1), 'black', seg=30); lathe([(.056, -.007), (.001, -.006)], (s*.675, 1.19, .73), (0, 0, 1), 'mirror', seg=30)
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
    return dict(joints=[[0, 0, 0], hd.tolist(), ax.tolist(), [0, .205, -.98], (np.array([0, .34, -.18])/np.hypot(.34, .18)).tolist()], pages=dict(paint=0, canvas=0, glass=0), size=None, mid=13000, far=3400, tiny=700)
# ---------------------------------------------------------------- put together
def settle(objs):   # apply modifiers, one mesh per moving part, keep which part and which material every face is of
    dg = bpy.context.evaluated_depsgraph_get(); out = {}
    for o in objs:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); me.transform(o.matrix_world); out.setdefault(o['part'], []).append((me, o['smooth']))
    return out
if __name__ == '__main__':
    bpy.ops.wm.read_factory_settings(use_empty=True); name = sys.argv[3]; info = dict(auto=auto)[name]()
    if '--look' in sys.argv:
        for o in bpy.context.scene.objects:
            if o.type == 'MESH':
                if o.get('tool'): o.hide_render = True; continue
                for p in o.data.polygons: p.use_smooth = True
                d = o.modifiers.new('es', 'EDGE_SPLIT'); d.split_angle = math.radians(o['smooth'])
        n = 0; dg = bpy.context.evaluated_depsgraph_get()
        for o in OBJ: n += sum(len(p.vertices)-2 for p in o.evaluated_get(dg).data.polygons)
        print('objects', len(OBJ), 'triangles', n); bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index('--look')+1]+'.blend')
