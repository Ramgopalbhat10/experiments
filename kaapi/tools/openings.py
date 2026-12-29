#!/usr/bin/env python3
"""Windows, doors, shutters, gates and shop insides of an Indian old city, built joint by joint in Blender from scanned wood, paint and rust (Poly Haven, CC0),
then photographed square on for colour, relief, gloss and where the paint takes a dye. usage: openings.py TEXTURES OUT GAME_SRC [JOBS] [NAME…]   (needs bpy, OpenEXR, numpy, pillow)"""
import sys, os, math, json, subprocess, random
tex, out, src = sys.argv[1:4]; jobs = int(sys.argv[4]) if len(sys.argv) > 4 else 4; only = sys.argv[5:]
NEAR, CARD, PG = 400, 200, 1024   # pixels a metre: seen from the pavement, seen from across the street
U = {}
def unit(f): U[f.__name__] = f; return f
class Kit:
    """x right, y up, z out of the wall, metres. What hangs in front of the opening goes in with front=True: it is left out of the close-up picture and only shown on cards."""
    def __init__(k, w, h): k.w, k.h, k.p = w, h, []; k.r = random.Random(int(w*1000+h*77)); k.inside = None
    def box(k, x0, x1, y0, y1, z0, z1, m, **o): k.p.append(('box', (x0, x1, y0, y1, z0, z1), m, o))
    def rod(k, a, b, r, m, **o): k.p.append(('rod', (a, b, r), m, o))
    def frame(k, x0, x1, y0, y1, t, z0, z1, m, **o):
        k.box(x0, x0+t, y0, y1, z0, z1, m, **o); k.box(x1-t, x1, y0, y1, z0, z1, m, **o); k.box(x0+t, x1-t, y0, y0+t, z0, z1, m, **o); k.box(x0+t, x1-t, y1-t, y1, z0, z1, m, **o)
    def bars(k, x0, x1, y0, y1, z, step=.105, r=.006, flats=3, m='iron'):
        n = max(2, round((x1-x0)/step)); [k.rod((x0+(x1-x0)*i/n, y0, z), (x0+(x1-x0)*i/n, y1, z), r, m, front=True) for i in range(1, n)]
        [k.box(x0, x1, y0+(y1-y0)*(j+.5)/flats-.012, y0+(y1-y0)*(j+.5)/flats+.012, z-.004, z+.006, m, front=True) for j in range(flats)]
    def louvres(k, x0, x1, y0, y1, z, step=.052, m='paint', tilt=.55):
        n = int((y1-y0)/step); [k.p.append(('slat', (x0, x1, y0+(y1-y0)*(i+.5)/n, z, step*1.12, tilt), m, dict(fine=True))) for i in range(n)]; k.box(x0, x1, y0, y1, z-.03, z-.022, 'dark')
    def leaf(k, x0, x1, y0, y1, z, kind, m='paint', t=.07, lower=0.):
        k.frame(x0, x1, y0, y1, t, z, z+.035, m); a, b = x0+t, x1-t; c, d = y0+t, y1-t
        if lower: k.box(a, b, y0+lower-t*.5, y0+lower+t*.5, z, z+.033, m); k.box(a, b, c, y0+lower-t*.5, z+.004, z+.014, m); k.box(a+.035, b-.035, c+.035, y0+lower-t*.5-.035, z+.012, z+.026, m, fine=True); c = y0+lower+t*.5
        if kind == 'louvre':
            mid = (c+d)/2
            if d-c > .9: k.box(a, b, mid-.03, mid+.03, z, z+.033, m); k.louvres(a, b, c, mid-.03, z+.018, m=m); k.louvres(a, b, mid+.03, d, z+.018, m=m)
            else: k.louvres(a, b, c, d, z+.018, m=m)
        elif kind == 'plank': n = max(2, round((b-a)/.11)); [k.box(a+(b-a)*i/n+.0015, a+(b-a)*(i+1)/n-.0015, c, d, z+.002, z+.016+.002*(i % 2), m, fine=True) for i in range(n)]
        else:
            n = kind; k.box(a, b, c, d, z+.008, z+.012, 'glass'); [k.box(a, b, c+(d-c)*i/n-.013, c+(d-c)*i/n+.013, z+.002, z+.028, m) for i in range(1, n)]
        return k
    def hasp(k, x, y, z): k.box(x-.05, x+.05, y-.014, y+.014, z, z+.008, 'rust', fine=True); k.box(x-.016, x+.016, y-.055, y-.012, z+.004, z+.022, 'brass', fine=True); k.rod((x-.011, y-.014, z+.012), (x-.011, y+.012, z+.012), .003, 'steel', fine=True); k.rod((x+.011, y-.014, z+.012), (x+.011, y+.012, z+.012), .003, 'steel', fine=True)
    def hinges(k, x, y0, y1, z): [k.box(x-.018, x+.018, y-.045, y+.045, z, z+.005, 'rust', fine=True) for y in (y0+.18, y1-.18)]
@unit
def casement():
    k = Kit(1.30, 1.55); k.frame(0, 1.30, 0, 1.55, .065, -.13, -.055, 'paint'); k.box(.065, 1.235, 1.10, 1.155, -.13, -.055, 'paint'); k.leaf(.065, .65, .065, 1.10, -.125, 2, t=.058); k.leaf(.65, 1.235, .065, 1.10, -.125, 2, t=.058)
    k.box(.065, 1.235, 1.155, 1.485, -.112, -.108, 'glass'); [k.box(.065+1.17*i/4-.012, .065+1.17*i/4+.012, 1.155, 1.485, -.12, -.085, 'paint') for i in (1, 2, 3)]; k.bars(.065, 1.235, .065, 1.485, -.045); k.hasp(.66, .55, -.088); return k
@unit
def louvred():
    k = Kit(1.10, 1.50); k.frame(0, 1.10, 0, 1.50, .06, -.10, -.03, 'paint'); k.leaf(.06, .548, .06, 1.44, -.085, 'louvre', t=.062); k.leaf(.552, 1.04, .06, 1.44, -.085, 'louvre', t=.062); k.hasp(.56, .74, -.05); k.hinges(.075, .06, 1.44, -.048); k.hinges(1.025, .06, 1.44, -.048); return k
@unit
def folded():   # shutters thrown open against the wall, a curtain half across the dark
    k = Kit(2.10, 1.45); k.frame(.52, 1.58, 0, 1.45, .06, -.13, -.055, 'paint'); k.box(.58, 1.52, .06, 1.39, -.125, -.12, 'curtain'); k.box(1.04, 1.06, .06, 1.39, -.125, -.10, 'paint'); k.bars(.58, 1.52, .06, 1.39, -.05)
    k.leaf(0, .515, .02, 1.43, .004, 'louvre', t=.06); k.leaf(1.585, 2.10, .02, 1.43, .004, 'louvre', t=.06); k.hinges(.505, .02, 1.43, .04); k.hinges(1.595, .02, 1.43, .04); return k
def fan(k, x0, x1, y0, y1, z, col=True):   # the lunette over an old door: spokes, and glass of three colours
    cx, w = (x0+x1)/2, (x1-x0)/2; k.box(x0, x1, y0, y1, z-.012, z-.008, 'stained' if col else 'glass')
    for i in range(1, 6): a = math.pi*i/6; k.rod((cx+math.cos(a)*w*.28, y0+math.sin(a)*(y1-y0)*.28, z), (cx+math.cos(a)*w*1.02, y0+math.sin(a)*(y1-y0)*1.02, z), .013, 'paint', fine=True)
    P = [(cx+math.cos(math.pi*i/16)*w*.28, y0+math.sin(math.pi*i/16)*(y1-y0)*.28, z) for i in range(17)]; [k.rod(a, b, .015, 'paint', fine=True) for a, b in zip(P[:-1], P[1:])]
@unit
def arched():   # first floor of the stone arcades: louvred leaves under a fanlight; the arch itself is cut in the wall
    k = Kit(1.50, 2.35); k.box(0, .07, 0, 2.35, -.14, -.06, 'paint'); k.box(1.43, 1.50, 0, 2.35, -.14, -.06, 'paint'); k.box(0, 1.5, 1.50, 1.58, -.14, -.05, 'paint'); k.box(0, 1.5, 0, .05, -.14, -.05, 'paint'); fan(k, .07, 1.43, 1.58, 2.35, -.10)
    k.leaf(.07, .748, .05, 1.50, -.125, 'louvre', t=.07, lower=.42); k.leaf(.752, 1.43, .05, 1.50, -.125, 'louvre', t=.07, lower=.42); k.hasp(.76, .80, -.09); return k
@unit
def archglass():   # the same with glazed leaves and iron in front
    k = Kit(1.50, 2.35); k.box(0, .07, 0, 2.35, -.14, -.06, 'paint'); k.box(1.43, 1.50, 0, 2.35, -.14, -.06, 'paint'); k.box(0, 1.5, 1.50, 1.58, -.14, -.05, 'paint'); k.box(0, 1.5, 0, .05, -.14, -.05, 'paint'); fan(k, .07, 1.43, 1.58, 2.35, -.10, False)
    k.leaf(.07, .748, .05, 1.50, -.125, 3, t=.07, lower=.40); k.leaf(.752, 1.43, .05, 1.50, -.125, 3, t=.07, lower=.40); k.hasp(.76, .72, -.09); k.bars(.07, 1.43, .05, 1.50, -.04, flats=2); return k
@unit
def steel():   # welded steel sashes behind a grille with the pattern of every second house
    k = Kit(1.50, 1.25); k.frame(0, 1.5, 0, 1.25, .035, -.12, -.075, 'iron'); k.box(.035, 1.465, .035, 1.215, -.108, -.104, 'glass'); [k.box(x-.016, x+.016, .035, 1.215, -.12, -.082, 'iron') for x in (.51, .99)]; k.box(.035, 1.465, .86, .885, -.12, -.085, 'iron'); k.frame(.53, .97, .05, .845, .024, -.10, -.07, 'iron')
    z = -.02; k.frame(.0, 1.5, .0, 1.25, .018, z-.006, z+.008, 'iron', front=True); n = 5
    for i in range(n):
        for j in range(4): x, y, q = .15+.3*i, .156+.3125*j, .115; [k.rod((x+dx*q, y+dy*q, z), (x-dy*q, y+dx*q, z), .0055, 'iron', front=True) for dx, dy in ((1, 0), (0, 1), (-1, 0), (0, -1))]; k.rod((x-.15, y, z), (x+.15, y, z), .005, 'iron', front=True); k.rod((x, y-.156, z), (x, y+.156, z), .005, 'iron', front=True)
    return k
@unit
def slider():
    k = Kit(1.60, 1.25); k.frame(0, 1.6, 0, 1.25, .045, -.11, -.045, 'alu'); k.frame(.045, .84, .045, 1.205, .042, -.10, -.075, 'alu'); k.box(.087, .80, .087, 1.163, -.090, -.087, 'tinted'); k.frame(.76, 1.555, .045, 1.205, .042, -.075, -.05, 'alu'); k.box(.802, 1.513, .087, 1.163, -.066, -.063, 'tinted'); k.box(.775, .79, .55, .70, -.05, -.042, 'dark', fine=True); return k
@unit
def vent():
    k = Kit(.62, .50); k.frame(0, .62, 0, .50, .045, -.12, -.05, 'paint'); k.box(.045, .575, .045, .455, -.115, -.112, 'dark'); [k.p.append(('slat', (.045, .575, .045+.41*(i+.5)/5, -.085, .095, .7), 'frost', {})) for i in range(5)]; return k
@unit
def boarded():   # given up on: ply across it, and a fan let into the top
    k = Kit(1.20, 1.45); k.frame(0, 1.2, 0, 1.45, .06, -.12, -.05, 'paint'); k.box(.06, 1.14, .06, .93, -.10, -.088, 'ply'); k.box(.06, .62, .93, 1.39, -.10, -.09, 'tin'); k.box(.62, 1.14, .93, 1.39, -.11, -.105, 'dark'); [k.box(a, b, .40, .47, -.088, -.066, 'wood') for a, b in ((.03, 1.17),)]
    c = (.88, 1.16); [k.rod((c[0]+math.cos(a)*.04, c[1]+math.sin(a)*.04, -.10+.0*a), (c[0]+math.cos(a+.25)*.20, c[1]+math.sin(a+.25)*.20, -.098), .030, 'steel', fine=True) for a in [i*2.094 for i in range(3)]]
    for R in (.08, .15, .215): P = [(c[0]+math.cos(math.tau*i/20)*R, c[1]+math.sin(math.tau*i/20)*R, -.07) for i in range(21)]; [k.rod(a, b, .004, 'iron', fine=True) for a, b in zip(P[:-1], P[1:])]
    return k
@unit
def door():
    k = Kit(1.05, 2.15); k.box(0, .075, 0, 2.15, -.12, -.03, 'paint'); k.box(.975, 1.05, 0, 2.15, -.12, -.03, 'paint'); k.box(.075, .975, 2.075, 2.15, -.12, -.03, 'paint'); z = -.10; k.box(.08, .97, .01, 2.07, z, z+.028, 'paint'); 
    for x in (.17, .56): [k.box(x, x+.32, y, y+h, z+.026, z+.040, 'paint', fine=True) for y, h in ((.18, .52), (.82, .52), (1.46, .46))]; [k.box(x+.05, x+.27, y+.05, y+h-.05, z+.038, z+.052, 'paint', fine=True) for y, h in ((.18, .52), (.82, .52), (1.46, .46))]
    k.box(.84, .885, .96, 1.14, z+.028, z+.036, 'brass', fine=True); k.rod((.862, 1.08, z+.05), (.862, .99, z+.05), .009, 'brass', fine=True); k.box(.38, .68, 1.78, 1.86, z+.028, z+.034, 'steel', fine=True); k.hasp(.90, 1.55, z+.03); return k
@unit
def plankdoor():   # two leaves of old boards with iron straps, a chain at the top
    k = Kit(1.45, 2.30); k.box(0, .10, 0, 2.3, -.14, -.02, 'wood'); k.box(1.35, 1.45, 0, 2.3, -.14, -.02, 'wood'); k.box(.10, 1.35, 2.18, 2.30, -.14, -.02, 'wood'); z = -.12
    for a, b in ((.10, .723), (.727, 1.35)): n = 5; [k.box(a+(b-a)*i/n+.0015, a+(b-a)*(i+1)/n-.0015, .015, 2.18, z, z+.03+.003*(i*7 % 3), 'paint' if i % 9 else 'paint') for i in range(n)]; [k.box(a+.01, b-.01, y, y+.05, z+.032, z+.040, 'rust') for y in (.30, 1.05, 1.80)]; [k.rod((a+.06+(b-a-.12)*i/4, y+.025, z+.036), (a+.06+(b-a-.12)*i/4, y+.025, z+.052), .011, 'rust', fine=True) for i in range(5) for y in (.30, 1.05, 1.80)]
    P = [(.725+.10*math.sin(t*.6), 2.02-.018*t, z+.05) for t in range(10)]; [k.rod(a, b, .007, 'rust', fine=True) for a, b in zip(P[:-1], P[1:])]; k.hasp(.74, 1.02, z+.034); return k
@unit
def gate():   # collapsible gate, drawn shut
    k = Kit(2.50, 2.45); k.box(0, 2.5, 0, 2.45, -.30, -.295, 'dark'); k.box(0, 2.5, 2.38, 2.45, -.12, -.04, 'iron'); k.box(0, 2.5, 0, .025, -.12, -.04, 'rust'); n = 15; s = 2.5/n
    for i in range(n+1): k.box(s*i-.010, s*i+.010, .02, 2.39, -.085, -.070, 'iron')
    for i in range(n):
        for j in range(6): y = .10+.375*j; k.box(0, 0, 0, 0, 0, 0, 'iron') if 0 else k.rod((s*i, y, -.066), (s*(i+1), y+.36, -.066), .007, 'iron'); k.rod((s*(i+1), y, -.092), (s*i, y+.36, -.092), .007, 'iron')
    k.hasp(1.25, 1.10, -.06); return k
@unit
def roller():
    k = Kit(2.60, 2.50); k.box(0, .075, 0, 2.5, -.14, -.02, 'iron'); k.box(2.525, 2.6, 0, 2.5, -.14, -.02, 'iron'); n = 32
    for i in range(n): y = .10+2.40*i/n; h = 2.40/n; k.p.append(('curl', (.075, 2.525, y, h, -.105, .017), 'shutter', dict(fine=True)))
    k.box(.075, 2.525, .10, 2.5, -.125, -.110, 'shutter'); k.box(.075, 2.525, .0, .10, -.115, -.075, 'iron'); [k.box(x-.05, x+.05, .03, .075, -.075, -.050, 'rust', fine=True) for x in (.35, 2.25)]; k.hasp(1.3, .06, -.072); return k
@unit
def jali():   # pierced stone: eight-pointed stars
    k = Kit(1.20, 1.50); k.frame(0, 1.2, 0, 1.5, .08, -.10, -.01, 'stone'); k.box(.08, 1.12, .08, 1.42, -.16, -.155, 'dark'); s = .26
    for i in range(4):
        for j in range(5):
            x, y = .21+s*i, .23+s*j; q = s*.5
            for a in range(8): A = math.pi/4*a+math.pi/8; B = A+math.pi/4; k.rod((x+math.cos(A)*q*.62, y+math.sin(A)*q*.62, -.05), (x+math.cos(B)*q*.62, y+math.sin(B)*q*.62, -.05), .017, 'stone', fine=True); M = math.pi/4*a; k.rod((x+math.cos(M)*q*.57, y+math.sin(M)*q*.57, -.05), (x+math.cos(M)*q*(1.0 if a % 2 == 0 else 1.41), y+math.sin(M)*q*(1.0 if a % 2 == 0 else 1.41), -.05), .015, 'stone', fine=True)
    return k
def shop(kind):   # looking in from the street in the evening: the room is built, stocked and lit, and its picture hung at the back of the shop
    k = Kit(2.70, 2.55); k.inside = kind; k.box(0, 2.7, 0, 2.55, 0, .001, 'photo'); return k
for i_, n_ in enumerate(('cloth', 'pearls', 'shoes', 'books', 'attar', 'steelware', 'darshini', 'bakery')): U['shop_'+n_] = (lambda n_=n_: shop(n_))
ONE = '--one' in sys.argv
if ONE: only = [a for a in only if not a.startswith('--')]
if ONE:   # ---- in a process of its own: Blender, one opening at a time
    import bpy, numpy as np, OpenEXR
    from mathutils import Vector
    B = lambda p: Vector((p[0], -p[2], p[1]))
    def image(n, kind, data=False):
        i = bpy.data.images.load(f'{tex}/{n}_{kind}.jpg', check_existing=True); i.colorspace_settings.name = 'Non-Color' if data else 'sRGB'; return i
    class M:   # a surface as four numbers a point: colour, how much dye it takes, gloss, metal; and its relief
        def __init__(s, name): s.m = bpy.data.materials.new(name); s.m.use_nodes = True; s.t = s.m.node_tree; s.t.nodes.clear(); s.co = s.n('ShaderNodeTexCoord').outputs['Object']; s.geo = s.n('ShaderNodeNewGeometry')
        def n(s, t, **k): q = s.t.nodes.new(t); [setattr(q, a, b) for a, b in k.items()]; return q
        def l(s, a, b): s.t.links.new(a, b)
        def val(s, v): return v
        def math(s, op, a, b=0., c=None, clamp=False):
            q = s.n('ShaderNodeMath', operation=op, use_clamp=clamp)
            for i, v in enumerate((a, b, c)):
                if v is None: continue
                s.l(v, q.inputs[i]) if hasattr(v, 'links') else setattr(q.inputs[i], 'default_value', v)
            return q.outputs[0]
        def ramp(s, v, a, b): q = s.n('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP', clamp=True); s.l(v, q.inputs[0]); q.inputs[1].default_value, q.inputs[2].default_value = a, b; return q.outputs[0]
        def mix(s, f, a, b):
            q = s.n('ShaderNodeMix', data_type='RGBA'); I = [i for i in q.inputs if i.type == 'RGBA'][:2]; F = q.inputs[0]
            for i, v in ((F, f), (I[0], a), (I[1], b)): s.l(v, i) if hasattr(v, 'links') else setattr(i, 'default_value', (*v, 1) if isinstance(v, tuple) else v)
            return next(o for o in q.outputs if o.type == 'RGBA')
        def mul(s, a, b):
            q = s.n('ShaderNodeVectorMath', operation='MULTIPLY')
            for i, v in enumerate((a, b)): s.l(v, q.inputs[i]) if hasattr(v, 'links') else setattr(q.inputs[i], 'default_value', v if isinstance(v, tuple) else (v,)*3)
            return q.outputs[0]
        def grey(s, v): q = s.n('ShaderNodeCombineXYZ'); [s.l(v, i) for i in q.inputs]; return q.outputs[0]
        def noise(s, scale, det=6, rough=.6, stretch=(1, 1, 1), off=0.):
            mp = s.n('ShaderNodeMapping'); s.l(s.co, mp.inputs[0]); mp.inputs['Scale'].default_value = stretch; mp.inputs['Location'].default_value = (off, off*.7, off*1.3); q = s.n('ShaderNodeTexNoise'); s.l(mp.outputs[0], q.inputs['Vector']); q.inputs['Scale'].default_value = scale; q.inputs['Detail'].default_value = det; q.inputs['Roughness'].default_value = rough; return q.outputs[0]
        def pic(s, name, kind, size, rot=0., data=False):   # laid on from the front, `size` metres across
            mp = s.n('ShaderNodeMapping'); s.l(s.co, mp.inputs[0]); mp.inputs['Scale'].default_value = (1/size,)*3; mp.inputs['Rotation'].default_value = (math.pi/2, 0, rot); sp = s.n('ShaderNodeSeparateXYZ'); s.l(s.co, sp.inputs[0]); c = s.n('ShaderNodeCombineXYZ'); a, b = (sp.outputs[0], sp.outputs[2]) if not rot else (sp.outputs[2], sp.outputs[0])
            s.l(s.math('DIVIDE', a, size), c.inputs[0]); s.l(s.math('DIVIDE', b, size), c.inputs[1]); q = s.n('ShaderNodeTexImage', image=image(name, kind, data)); s.l(c.outputs[0], q.inputs[0]); return q.outputs[0]
        def edge(s, r=.006): b = s.n('ShaderNodeBevel', samples=8); b.inputs[0].default_value = r; d = s.n('ShaderNodeVectorMath', operation='DOT_PRODUCT'); s.l(b.outputs[0], d.inputs[0]); s.l(s.geo.outputs['Normal'], d.inputs[1]); return s.math('SUBTRACT', 1., d.outputs['Value'])
        def height(s): sp = s.n('ShaderNodeSeparateXYZ'); s.l(s.co, sp.inputs[0]); return sp.outputs
        def done(s, col, dye=0., rough=.6, metal=0., h=None, hs=.4, dist=.002):
            for nm, v, kind in (('col', col, 'Color'), ('aux', None, 'Color')):
                a = s.n('ShaderNodeOutputAOV'); a.aov_name = nm
                if v is None: c = s.n('ShaderNodeCombineXYZ'); [s.l(x, c.inputs[i]) if hasattr(x, 'links') else setattr(c.inputs[i], 'default_value', x) for i, x in enumerate((dye, rough, metal))]; v = c.outputs[0]
                s.l(v, a.inputs[kind]) if hasattr(v, 'links') else setattr(a.inputs[kind], 'default_value', (*v, 1))
            d = s.n('ShaderNodeBsdfDiffuse'); o = s.n('ShaderNodeOutputMaterial'); s.l(d.outputs[0], o.inputs[0])
            bv = s.n('ShaderNodeBevel', samples=8); bv.inputs[0].default_value = .0035
            if h is not None: b = s.n('ShaderNodeBump'); b.inputs['Strength'].default_value = hs; b.inputs['Distance'].default_value = dist; s.l(h, b.inputs['Height']); s.l(bv.outputs[0], b.inputs['Normal']); s.l(b.outputs[0], d.inputs['Normal'])
            else: s.l(bv.outputs[0], d.inputs['Normal'])
            return s.m
    seed = [0.]
    def dirt(s, col, k=.5):   # soot in the hollows and on whatever looks up
        ao = s.n('ShaderNodeAmbientOcclusion', samples=8); ao.inputs['Distance'].default_value = .06; o = s.ramp(ao.outputs['AO'], .95, .35); g = s.math('MULTIPLY', s.math('ADD', o, s.math('MULTIPLY', s.ramp(s.noise(3.1, off=seed[0]+4), .48, .72), .5)), k, clamp=True); return s.mix(g, col, (.052, .043, .033)), g
    def paint(s, wood=True):
        e = s.edge(); base = s.noise(9, 10, .68, off=seed[0]); fine = s.noise(60, 6, .7, (1, 1, .12), seed[0]+2); worn = s.math('ADD', s.math('ADD', s.math('MULTIPLY', base, .72), s.math('MULTIPLY', fine, .34)), s.math('MULTIPLY', e, 1.9))
        chip = s.ramp(worn, .606, .624); lip = s.math('SUBTRACT', s.ramp(worn, .575, .606), chip); tone = s.math('ADD', .34, s.math('MULTIPLY', s.noise(2.3, 7, .66, (1, 1, .35), seed[0]+7), .84)); top = s.mul(s.grey(tone), (1., 1., 1.)); top = s.mix(s.math('MULTIPLY', lip, .5), top, (.92, .92, .92))
        under = s.pic('weathered_planks', 'Diffuse', 1.1, 0 if wood else 0) if wood else s.mix(s.noise(40, 6, .7), (.12, .045, .018), (.30, .12, .045)); under = s.mul(under, 1.7 if wood else 1.); runs = s.math('MULTIPLY', s.ramp(s.noise(17, 6, .62, (1, 1, .045), seed[0]+5), .50, .70), .55); c, g = dirt(s, s.mix(runs, s.mix(chip, top, under), (.085, .070, .052)), .75); g = s.math('MAXIMUM', g, runs); k = s.math('MULTIPLY', s.math('SUBTRACT', 1., chip), s.math('SUBTRACT', 1., s.math('MULTIPLY', g, .8)))
        r = s.math('ADD', s.math('ADD', .42, s.math('MULTIPLY', chip, .38)), s.math('MULTIPLY', g, .3)); hh = s.math('ADD', s.math('MULTIPLY', chip, -.55), s.math('MULTIPLY', fine, .5)); return s.done(c, k, r, 0., hh, .55, .0016)
    def glassy(s, body, clear=.10):   # dust in the corners, wiped in the middle, streaked by the last rain
        d = s.ramp(s.math('ADD', s.math('MULTIPLY', s.noise(2.2, 5, .6, off=seed[0]), .7), s.math('MULTIPLY', s.noise(20, 4, .6, (1, 1, .08), seed[0]), .45)), .42, .82); ao = s.n('ShaderNodeAmbientOcclusion', samples=8); ao.inputs['Distance'].default_value = .09; d = s.math('ADD', s.math('MULTIPLY', d, .20), s.math('MULTIPLY', s.ramp(ao.outputs['AO'], .92, .45), .40), clamp=True)
        return s.done(s.mix(d, body, (.30, .27, .22)), 0., s.math('ADD', clear, s.math('MULTIPLY', d, .55)), 0.)
    MAT = {}
    def mat(k):
        if k in MAT: return MAT[k]
        s = M(k); H = s.height()
        if k == 'paint': m = paint(s)
        elif k == 'iron': m = paint(s, False)
        elif k == 'wood': c, g = dirt(s, s.mul(s.pic('wood_shutter', 'Diffuse', 1.3), (.62, .66, .72))); m = s.done(c, 0., .74, 0., s.pic('wood_shutter', 'Rough' if os.path.exists(tex+'/wood_shutter_Rough.jpg') else 'Diffuse', 1.3, data=True), .4)
        elif k == 'ply': c, g = dirt(s, s.mix(s.noise(5, 8, .7, (1, 1, .16)), (.30, .19, .10), (.46, .33, .19))); m = s.done(c, 0., .8, 0., s.noise(30, 6, .7, (1, 1, .1)), .3)
        elif k in ('rust', 'tin'): c = s.pic('rusty_metal_02', 'Diffuse', .9); c = s.mix(.55, c, (.13, .062, .03)) if k == 'rust' else s.mul(c, (.62, .66, .70)); c, g = dirt(s, c); m = s.done(c, 0., .78 if k == 'rust' else .55, 0., s.noise(70, 5, .7), .5)
        elif k == 'glass': m = glassy(s, s.mix(s.ramp(s.noise(1.4, 3, .5, off=seed[0]+9), .45, .60), (.012, .012, .011), (.030, .027, .022)))
        elif k == 'curtain':
            w = s.n('ShaderNodeTexWave', bands_direction='X'); w.inputs['Scale'].default_value = 4.4; w.inputs['Distortion'].default_value = 2.6; w.inputs['Detail'].default_value = 1.5; w.inputs['Detail Scale'].default_value = .6; s.l(s.co, w.inputs['Vector']); f = s.math('ADD', .30, s.math('MULTIPLY', w.outputs[1], .70)); side = s.ramp(H[0], 1.02, 1.08)
            m = s.done(s.mix(side, s.mul(s.grey(f), (.42, .30, .15)), (.010, .009, .008)), 0., .9)
        elif k == 'stained':
            q = s.n('ShaderNodeSeparateXYZ'); s.l(s.co, q.inputs[0]); a = s.math('ARCTAN2', s.math('SUBTRACT', q.outputs[2], 1.58), s.math('SUBTRACT', q.outputs[0], .75)); i = s.math('FLOOR', s.math('DIVIDE', a, math.pi/6)); r = s.math('MODULO', i, 3.); c = s.mix(s.math('COMPARE', r, 0., .1), s.mix(s.math('COMPARE', r, 1., .1), (.020, .085, .030), (.17, .012, .010)), (.012, .035, .14)); m = glassy(s, c, .14)
        elif k == 'tinted': m = glassy(s, (.010, .030, .045), .05)
        elif k == 'frost': m = s.done(s.mix(s.noise(6, 5, .6), (.24, .29, .27), (.42, .46, .42)), 0., .35)
        elif k == 'alu': c, g = dirt(s, (.40, .40, .39), .4); m = s.done(c, 0., .42, .85)
        elif k == 'steel': m = s.done((.45, .45, .44), 0., .35, .9)
        elif k == 'brass': m = s.done((.42, .28, .09), 0., .42, .85)
        elif k == 'dark': m = s.done((.012, .011, .010), 0., .95)
        elif k == 'stone': c, g = dirt(s, s.mix(s.noise(5, 8, .65, off=seed[0]), (.50, .44, .34), (.72, .66, .54)), .7); m = s.done(c, 0., .9, 0., s.noise(45, 8, .7), .5)
        elif k == 'shutter':
            base = s.noise(3.0, 9, .66, (1, 1, .30), seed[0]); low = s.ramp(H[2], .85, .0); worn = s.math('ADD', base, s.math('MULTIPLY', low, .13)); rst = s.ramp(worn, .60, .68); lines = s.ramp(s.noise(26, 5, .6, (1, 1, .03), seed[0]+3), .56, .74)
            top = s.grey(s.math('ADD', .56, s.math('MULTIPLY', s.noise(1.7, 6, .6, off=seed[0]+5), .40))); c = s.mix(rst, top, s.mul(s.pic('rusty_painted_metal', 'Diffuse', 1.6), (.7, .8, .9))); c = s.mix(s.math('MULTIPLY', lines, .38), c, (.075, .045, .028)); c, g = dirt(s, c, .55)
            m = s.done(c, s.math('MULTIPLY', s.math('SUBTRACT', 1., rst), s.math('SUBTRACT', 1., s.math('MULTIPLY', s.math('MAXIMUM', g, lines), .5))), s.math('ADD', .46, s.math('MULTIPLY', rst, .34)), 0., s.math('MULTIPLY', rst, -.5), .4, .001)
        else: m = s.done((.5, .5, .5))
        MAT[k] = m; return m
    def mesh(V, F, m, smooth=False):
        me = bpy.data.meshes.new('p'); me.from_pydata([B(v) for v in V], [], F); me.materials.append(m); o = bpy.data.objects.new('p', me); bpy.context.scene.collection.objects.link(o)
        if smooth: [setattr(p, 'use_smooth', True) for p in me.polygons]
        return o
    CUBE = [(0, 1, 5, 4), (1, 3, 7, 5), (3, 2, 6, 7), (2, 0, 4, 6), (4, 5, 7, 6), (1, 0, 2, 3)]
    def cube(b, m): x0, x1, y0, y1, z0, z1 = b; return mesh([(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)], CUBE, m)
    def rod(a, b, r, m, n=10):
        a, b = Vector(a), Vector(b); d = (b-a).normalized(); u = d.cross(Vector((0, 0, 1)) if abs(d.z) < .9 else Vector((1, 0, 0))).normalized(); w = d.cross(u); V = [tuple(p+(u*math.cos(t)+w*math.sin(t))*r) for p in (a, b) for t in [math.tau*i/n for i in range(n)]]
        return mesh(V, [(i, (i+1) % n, n+(i+1) % n, n+i) for i in range(n)]+[tuple(range(n)), tuple(range(2*n-1, n-1, -1))], m, True)
    def build(k, front):
        cube((.012, k.w-.012, .012, k.h-.012, -.40, -.39), mat('dark'))
        for kind, a, m, o in k.p:
            if o.get('front') and not front: continue
            m = mat(m)
            if kind == 'box' and a[1] > a[0]: cube(a, m)
            elif kind == 'rod': rod(*a, m)
            elif kind == 'slat': x0, x1, y, z, w, t = a; c, q = math.cos(t)*w/2, math.sin(t)*w/2; e = .004; mesh([(x, y+sy*c+(e if u else -e)*q*8, z-sy*q+(e if u else -e)) for u in (0, 1) for sy in (-1, 1) for x in (x0, x1)], CUBE, m)
            elif kind == 'curl': x0, x1, y, h, z, d = a; P = [(y+h*i/8, z+d*math.sin(math.pi*i/8)**.7*(1 if i < 7 else .3)) for i in range(9)]; mesh([(x, p, q) for p, q in P for x in (x0, x1)], [(2*i, 2*i+1, 2*i+3, 2*i+2) for i in range(8)], m, True)
    # ---- shops: rooms with goods, lit by a tube, photographed from the middle of the street
    def lit(name, col, rough=.6, metal=0., emit=0., trans=0.):
        if name in bpy.data.materials: return bpy.data.materials[name]
        m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
        if emit: b.inputs['Emission Color'].default_value = (*col, 1); b.inputs['Emission Strength'].default_value = emit
        if trans: b.inputs['Transmission Weight'].default_value = trans
        return m
    def room(kind, w, h):
        R = random.Random(len(kind)*31+ord(kind[0])); D = 2.3; wall = lit('wall', (.62, .60, .54) if kind != 'attar' else (.30, .20, .11), .8); wd = lit('ply', (.32, .19, .10), .45); c = lambda *b, m: cube(b, m)
        c(0, w, -.02, 0, -D, 0, m=lit('floor', (.30, .28, .25), .4)); c(0, w, h, h+.02, -D, 0, m=wall); c(0, w, 0, h, -D-.02, -D, m=wall); c(-.02, 0, 0, h, -D, 0, m=wall); c(w, w+.02, 0, h, -D, 0, m=wall)
        tube = lit('tube', (1, .97, .90), .5, 0, 26); rod((w*.22, h-.16, -.9), (w*.78, h-.16, -.9), .02, tube); rod((w*.22, h-.16, -1.7), (w*.78, h-.16, -1.7), .02, tube)
        PAL = dict(cloth='7a1220 a01c2c c4242e 8c2050 b8387a 5a1a4a d8a020 c8781c e8ddc4 f0ead8 20305c 2a5a8c 1f5a4a 3a7a50 b89a5a 6a3a20 d85a28 e0b8a8 484038 9aa8b0', shoes='1c1410 3a2214 5a3418 8a5428 b07a44 e8e4da 201c1c 7a1c18 28304a 6a5238', books='e8dcc0 d8c8a0 b82a20 1f3a6c 27503a 7a1c24 f0ece0 c88a1c 3a2a1c 5a7a94 e4c040 40302c 9a4a28', attar='c8780c e0a020 8a3a10 d8c070 7a1420 3a5a28 b04a18 f0d890', box='f0ece2 e8dfc8 b89060 c89a68 c42a20 1c3c78 e07a1c 2a2a2c d8d4cc')
        def hue(s=.7, v=.5, k=None): q = R.choice(PAL.get(k or kind, PAL['cloth']).split()); return tuple((int(q[i:i+2], 16)/255)**2.2*R.uniform(.75, 1.1) for i in (0, 2, 4))
        def shelves(y0, y1, n, put, sides=True):
            for j in range(n+1): y = y0+(y1-y0)*j/n; c(0, w, y-.012, y+.012, -D, -D+.36, m=wd); (c(0, .34, y-.012, y+.012, -D+.36, -.35, m=wd), c(w-.34, w, y-.012, y+.012, -D+.36, -.35, m=wd)) if sides else 0
            for j in range(n):
                y = y0+(y1-y0)*j/n+.012; H = (y1-y0)/n-.03; x = .02
                while x < w-.05: x += put(x, y, -D+.34, H, 0)
                if sides:
                    for s in (0, 1):
                        z = -D+.40
                        while z < -.42: z += put(z, y, .32 if not s else w-.32, H, 1+s)
        def slab(a, y, f, l, hh, dp, side, m): (c(a, a+l, y, y+hh, f-dp, f, m=m) if side == 0 else c(f-dp, f, y, y+hh, a, a+l, m=m) if side == 1 else c(f, f+dp, y, y+hh, a, a+l, m=m))
        if kind == 'cloth':
            def put(a, y, f, H, s):
                l = R.uniform(.20, .30); t = 0
                while t < H-.05: q = R.uniform(.028, .055); slab(a+R.uniform(0, .008), y+t, f-R.uniform(0, .02), l-.012, q-.002, .30, s, lit(f'c{R.randrange(40)}', hue(.8, .55), .75)); t += q
                return l
            shelves(.62, 2.25, 4, put); c(.36, w-.36, 0, .34, -1.7, -.10, m=lit('sheet', (.78, .77, .74), .9))
            for i in range(7): x = .42+R.random()*1.7; cube((x, x+.42, .34, .34+R.uniform(.05, .22), -.9+R.uniform(-.5, .3), -.45+R.uniform(-.2, .1)), lit(f'c{R.randrange(40)}', hue(), .7))
            for i in range(9): x = .16+.28*i; [rod((x+.02*t, h-.02, -.16), (x+.02*t+R.uniform(-.01, .01), h-R.uniform(.55, .95), -.14), .016, lit(f'd{i}', hue(.85, .6), .6)) for t in range(7)]
        elif kind in ('pearls', 'attar'):
            back = lit('mirror', (.80, .80, .78), .12, .9) if kind == 'pearls' else lit('back', (.55, .35, .15), .4); c(.05, w-.05, .9, 2.3, -D+.005, -D+.01, m=back); velvet = lit('velvet', (.02, .025, .09) if kind == 'pearls' else (.10, .02, .02), .95); gl = lit('case', (.9, .95, .95), .05, 0, 0, .9)
            c(.05, w-.05, 0, .92, -.75, -.25, m=lit('cream', (.72, .66, .52), .35)); c(.05, w-.05, .92, .95, -.77, -.22, m=lit('top', (.75, .80, .80), .1)); rod((.1, .88, -.27), (w-.1, .88, -.27), .012, tube)
            if kind == 'pearls':
                p = lit('pearl', (.86, .80, .72), .22); g = lit('gold', (.90, .58, .17), .25, 1.)
                for i in range(9):
                    x = .22+.283*i; c(x-.11, x+.11, 1.15, 1.62, -D+.20, -D+.22, m=velvet); c(x-.11, x+.11, 1.72, 2.19, -D+.20, -D+.22, m=velvet); c(x-.11, x+.11, .16, .74, -.255, -.25, m=velvet)
                    for (y, z) in ((1.60, -D+.235), (2.17, -D+.235), (.72, -.24)):
                        for q in range(3): r = .045+.022*q; P = [(x+math.cos(t)*r, y-.10-.045*q+math.sin(t)*r*1.7, z) for t in [math.pi*(1+i/14) for i in range(15)]]; P = [(x-r*.75, y-.02, z)]+P+[(x+r*.75, y-.02, z)]; [rod(a, b, .0065, g if (i+q) % 4 == 0 else p, 6) for a, b in zip(P[:-1], P[1:])]
            else:
                def put(a, y, f, H, s):
                    r = R.uniform(.018, .034); q = R.uniform(.09, H*.9); m = lit(f'at{R.randrange(12)}', hue(.8, .7), .08, 0, 0, .6)
                    if s == 0: rod((a+r, y, f-.10), (a+r, y+q, f-.10), r, m, 12); rod((a+r, y+q, f-.10), (a+r, y+q+.03, f-.10), r*.6, lit('cap', (.80, .55, .2), .3, 1), 8)
                    return 2*r+.012
                shelves(1.05, 2.3, 5, put, False); [rod((.2+.21*i, .95, -.5), (.2+.21*i, 1.05+R.uniform(0, .1), -.5), .03, lit(f'at{i}', hue(.8, .7), .08, 0, 0, .6), 12) for i in range(12)]
        elif kind == 'shoes':
            def put(a, y, f, H, s):
                l = .125; m = lit(f's{R.randrange(16)}', hue(.55, .35), .4)
                if R.random() < .35: slab(a, y, f, .31, .115, .20, s, lit(f'b{R.randrange(12)}', hue(.6, .7, 'box'), .6)); slab(a+.01, y+.118, f, .31, .115, .20, s, lit(f'b{R.randrange(12)}', hue(.6, .7, 'box'), .6)); return .33
                for q in (0, .062): slab(a+q, y, f, .055, .03, .26, s, m); slab(a+q+.004, y+.03, f-.12, .047, .05, .14, s, m); 
                return l+.012
            shelves(.35, 2.35, 7, put); [cube((.5+.28*i, .5+.28*i+.10, 0, .05, -.7, -.42), lit(f's{i}', hue(.6, .5), .5)) for i in range(7)]; [rod((.15+.17*i, h-.1, -.1), (.15+.17*i, h-.42, -.1), .035, lit(f's{i}', hue(.8, .6), .5), 6) for i in range(15)]
        elif kind == 'books':
            def put(a, y, f, H, s): t = R.uniform(.014, .046); slab(a, y, f-R.uniform(0, .03), t-.001, H*R.uniform(.68, .95), .17, s, lit(f'k{R.randrange(60)}', hue(.65, .6), .6)); return t
            shelves(.30, 2.4, 7, put); c(.40, w-.40, 0, .42, -1.15, -.35, m=wd)
            for i in range(8):   # new titles face up in stacks
                x, y = .46+.225*i, .42
                for j in range(R.randrange(4, 15)): t = R.uniform(.012, .035); e = R.uniform(0, .02); c(x+e, x+.18+e, y, y+t-.001, -.72+e, -.42+e, m=lit(f'k{R.randrange(60)}', hue(), .5)); y += t
                y = .42; x += .01
                for j in range(R.randrange(4, 12)): t = R.uniform(.012, .035); e = R.uniform(0, .02); c(x+e, x+.18+e, y, y+t-.001, -1.08+e, -.78+e, m=lit(f'k{R.randrange(60)}', hue(), .5)); y += t
        elif kind == 'darshini':   # stand-up tiffin room: steel counter, the coffee boiler, a tava under its hood, the board with the prices, high round tables to eat at
            st = lit('ss', (.66, .66, .67), .30, 1.); br = lit('br', (.85, .60, .25), .28, 1.); tile = lit('tiles', (.80, .82, .80), .18); joint = lit('joint', (.42, .42, .40), .8); red = lit('red', (.55, .05, .04), .5); white = lit('white', (.86, .85, .80), .5); leaf = lit('leaf', (.10, .30, .05), .5); dark = lit('dark', (.05, .05, .05), .7)
            for i in range(18): c(0, w, .15*i, .15*i+.004, -D, -D+.004, m=joint); c(.15*i, .15*i+.004, 0, h, -D, -D+.004, m=joint)
            c(.10, w-.10, 1.86, 2.36, -D+.01, -D+.04, m=lit('board', (.06, .20, .10), .4)); c(.10, w-.10, 2.27, 2.36, -D+.04, -D+.045, m=lit('head', (.85, .60, .06), .4))
            for q in range(3):
                for j in range(6): x = .18+.82*q; y = 2.20-.055*j; e = x+R.uniform(.28, .46); c(x, e, y, y+.026, -D+.04, -D+.044, m=white); c(x+.56, x+.68, y, y+.026, -D+.04, -D+.044, m=lit('price', (.92, .72, .14), .5))
            c(0, w, 0, .92, -1.55, -.95, m=st); c(0, w, .92, .96, -1.58, -.90, m=st); [c(.45*i-.004, .45*i+.004, .04, .90, -.95, -.944, m=dark) for i in range(1, 6)]; c(0, w, 0, .06, -.95, -.94, m=dark)
            c(1.55, w, 1.30, 1.78, -D, -1.50, m=st); c(1.55, w, 1.24, 1.31, -D, -1.42, m=st); c(1.62, 2.55, .96, 1.02, -1.50, -1.02, m=dark); [rod((x, 1.02, -1.26), (x, 1.028, -1.26), .13, lit('dosa', (.62, .34, .10), .7), 24) for x in (1.84, 2.28)]
            rod((.42, .96, -1.3), (.42, 1.44, -1.3), .16, br, 28); rod((.42, 1.44, -1.3), (.42, 1.52, -1.3), .10, br, 24); rod((.42, 1.10, -1.14), (.42, 1.10, -1.06), .012, br); rod((.42, 1.52, -1.3), (.42, 1.58, -1.3), .03, st)
            for i in range(7):   # tumblers in their davaras, stacks of plates
                x = .74+.105*i; rod((x, .96, -1.02), (x, .985, -1.02), .042, st, 16); rod((x, .975, -1.02), (x, 1.05, -1.02), .026, st, 14)
            for i, n in ((0, 9), (1, 14), (2, 6)): [rod((.80+.26*i, .96+.014*j, -1.32), (.80+.26*i, .968+.014*j, -1.32), .105, st, 24) for j in range(n)]
            for x, z in ((.62, -.42), (2.02, -.52)):   # a plate with idlis on one, a tumbler on the other
                rod((x, 1.02, z), (x, 1.05, z), .30, st, 36); rod((x, 0, z), (x, 1.02, z), .028, st, 12); rod((x, 0, z), (x, .03, z), .20, st, 24); rod((x-.08, 1.05, z), (x-.08, 1.062, z), .11, st, 24); [rod((x-.08+.045*math.cos(a), 1.062, z+.045*math.sin(a)), (x-.08+.045*math.cos(a), 1.09, z+.045*math.sin(a)), .038, white, 16) for a in (0, 2.1, 4.2)]; rod((x+.14, 1.05, z+.04), (x+.14, 1.14, z+.04), .034, st, 16)
            for i in range(26): a = R.uniform(0, 6.28); y = 1.55+R.uniform(0, .42); r = .05+.05*(2.0-y); rod((.10+r*math.cos(a), y, -.55+r*math.sin(a)), (.10+(r+.03)*math.cos(a), y+.12, -.55+(r+.03)*math.sin(a)), .018, lit('banana', (.80, .60, .06), .6), 8)
            rod((.10, 1.98, -.55), (.10, h, -.55), .012, leaf); c(.02, .30, 0, .5, -.5, -.2, m=lit('crate', (.10, .22, .50), .6))
        elif kind == 'bakery':   # Iyengar bakery: a glass counter of buns, puffs and cakes, jars of khara and biscuits, bread on the shelf, packets hung in strings
            st = lit('ss', (.66, .66, .67), .3, 1.); pane = lit('pane', (.85, .95, .93), .03, 0, 0, 1.); crust = [lit(f'cr{i}', q, .55) for i, q in enumerate(((.46, .20, .05), (.58, .30, .08), (.38, .15, .04), (.66, .42, .14)))]; cream = lit('icing', (.88, .84, .76), .4); pink = lit('pink', (.80, .30, .36), .4); choc = lit('choc', (.10, .04, .02), .3)
            def bun(x, y, z, r, m, flat=.62): n = 14; P = [(1., 0.), (1.04, .28), (.86, .62), (.5, .9), (.0, 1.)]; V = [(x+math.cos(math.tau*i/n)*a*r, y+b*r*flat, z+math.sin(math.tau*i/n)*a*r) for a, b in P for i in range(n)]; mesh(V, [(j*n+i, j*n+(i+1) % n, (j+1)*n+(i+1) % n, (j+1)*n+i) for j in range(4) for i in range(n)], m, True)
            c(.05, w-.05, 0, .30, -1.05, -.30, m=lit('base', (.42, .10, .08), .35)); [c(.05, w-.05, y-.01, y, -1.0, -.36, m=st) for y in (.31, .60, .86)]; c(.05, w-.05, 1.12, 1.15, -1.08, -.26, m=st); [c(x, x+.02, .30, 1.12, -.32, -.30, m=st) for x in (.05, .92, 1.78, w-.07)]; rod((.1, 1.09, -.34), (w-.1, 1.09, -.34), .010, tube)
            for y in (.31, .60, .86):
                x = .16
                while x < w-.18:
                    k0 = R.randrange(5); n0 = R.randrange(3, 6)
                    for i in range(n0):
                        if x > w-.18: break
                        for z in (-.46, -.62, -.78):
                            if k0 < 2: bun(x, y, z, .058*R.uniform(.9, 1.08), R.choice(crust))
                            elif k0 == 2: c(x-.05, x+.05, y, y+.045, z-.055, z+.055, m=crust[i % 4])
                            elif k0 == 3: rod((x, y, z), (x, y+.075, z), .055, R.choice((cream, pink, choc)), 20); rod((x, y+.075, z), (x, y+.09, z), .014, lit('cherry', (.6, .02, .03), .2), 10)
                            else: bun(x, y, z, .05, crust[3], 1.0)
                        x += .125
                    x += .04
            for i in range(9): x = .20+.285*i; m = lit(f'k{i}', R.choice(((.72, .44, .08), (.62, .30, .06), (.80, .62, .26), (.46, .26, .08))), .8); rod((x, 1.15, -.62), (x, 1.36, -.62), .085, m, 20); rod((x, 1.36, -.62), (x, 1.40, -.62), .088, lit('lid', (.60, .04, .04), .4), 20)
            def put(a, y, f, H, s):
                if R.random() < .5: l = .24; slab(a+.01, y, f, l-.03, .13, .13, s, R.choice(crust)); return l
                m = lit(f'pk{R.randrange(14)}', hue(.9, .7), .35); slab(a+.01, y, f, .15, R.uniform(.20, min(.28, H-.02)), .06, s, m); return .165
            shelves(1.25, 2.30, 3, put)
            for q in range(6):   # strings of chips and shampoo
                x = .12+.49*q
                for j in range(6): y = h-.06-.115*j; m = lit(f'st{q}', hue(.95, .7), .25); mesh([(x-.04, y-.10, -.12+.008*(j % 2)), (x+.04, y-.10, -.12), (x+.04, y, -.13), (x-.04, y, -.12)], [(0, 1, 2, 3)], m)
        else:
            st = lit('ss', (.72, .72, .73), .20, 1.); br = lit('br', (.85, .60, .25), .28, 1.); cu = lit('cu', (.85, .42, .25), .28, 1.)
            def pot(x, y, z, r, q, m):
                P = [(r*.7, 0), (r, q*.25), (r*.98, q*.6), (r*.72, q*.85), (r*.95, q)]; [bpy.context.scene.collection.objects.link(o) if 0 else None for o in ()]; n = 20; V = [(x+math.cos(math.tau*i/n)*a, y+b, z+math.sin(math.tau*i/n)*a) for a, b in P for i in range(n)]; mesh(V, [(j*n+i, j*n+(i+1) % n, (j+1)*n+(i+1) % n, (j+1)*n+i) for j in range(4) for i in range(n)], m, True)
            def put(a, y, f, H, s):
                r = R.uniform(.05, .13); q = min(H*.92, r*R.uniform(1., 1.9)); m = R.choice([st, st, st, br, cu]); (pot(a+r, y, f-.15, r, q, m) if s == 0 else pot(f-.15 if s == 1 else f+.15, y, a+r, r, q, m)); return 2*r+.015
            shelves(.25, 2.3, 5, put); [pot(.22+.26*i, h-.45-.10*(i % 2), -.15, .10, .16, R.choice([st, br])) for i in range(9)]; [pot(.5+.36*i, 0, -.6+.1*(i % 2), .16, .34, R.choice([st, br, cu])) for i in range(5)]
    def setup(w, h, ppm, front):
        bpy.ops.wm.read_factory_settings(use_empty=True); MAT.clear(); s = bpy.context.scene; s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.render.threads_mode = 'FIXED'; s.render.threads = 1; s.cycles.use_denoising = False; s.cycles.samples = 24
        s.render.resolution_x, s.render.resolution_y = round(w*ppm), round(h*ppm); s.render.film_transparent = True; cam = bpy.data.cameras.new('c'); o = bpy.data.objects.new('c', cam); s.collection.objects.link(o); s.camera = o; o.rotation_euler = (math.pi/2, 0, 0); return s, cam, o
    def shoot(s, n):
        s.render.image_settings.media_type = 'MULTI_LAYER_IMAGE' if hasattr(s.render.image_settings, 'media_type') else s.render.image_settings.media_type; s.render.image_settings.file_format = 'OPEN_EXR_MULTILAYER'; s.render.image_settings.color_depth = '32'; s.render.filepath = f'{out}/{n}.exr'; bpy.ops.render.render(write_still=True)
        f = OpenEXR.File(f'{out}/{n}.exr'); C = {}
        for p in f.parts:
            for k, ch in p.channels.items(): C[k] = ch.pixels
        os.remove(f'{out}/{n}.exr'); return C
    def get(C, name, want):
        for k, v in C.items():
            q = k.split('.')
            if name in q and v.ndim == 3: return v[..., :3].astype(np.float32)
        r = [next(v for k, v in C.items() if f'.{name}.' in '.'+k and k.endswith('.'+c)) for c in want]; return np.dstack(r).astype(np.float32)
    for name in only:
        k = U[name](); seed[0] = sum(map(ord, name)) % 97*1.7
        if k.inside:
            ppm = 186; s, cam, o = setup(k.w, k.h, ppm, True); room(k.inside, k.w, k.h); s.cycles.samples = 160; s.cycles.use_denoising = True; s.render.film_transparent = False; W = bpy.data.worlds.new('w'); s.world = W; W.use_nodes = True; W.node_tree.nodes['Background'].inputs[0].default_value = (.30, .27, .24, 1); W.node_tree.nodes['Background'].inputs[1].default_value = .5
            d = 5.; o.location = B((k.w/2, 1.75, d)); cam.sensor_width = 36; cam.lens = 36*d/k.w; cam.shift_y = (k.h/2-1.75)/k.w; cam.sensor_fit = 'HORIZONTAL'; C = shoot(s, name); a = get(C, 'Combined', 'RGB'); e = np.quantile(a.mean(2), .80); a = a/e*.42; a = a/(1+a*.35); np.savez_compressed(f'{out}/{name}.npz', card_c=a, card_x=np.dstack([a[..., 0]*0, a[..., 0]*0+.8, a[..., 0]*0]), card_n=np.zeros_like(a)+[0, 0, 1], card_a=np.ones(a.shape[:2])); print(name, a.shape, flush=True); continue
        res = {}
        for tag, ppm, front in (('near', NEAR if k.w < 2.3 else 250, False), ('card', CARD, True)):
            s, cam, o = setup(k.w, k.h, ppm, front); build(k, front); v = s.view_layers[0]
            for nm in ('col', 'aux'): a = v.aovs.add(); a.name = nm; a.type = 'COLOR'
            v.use_pass_normal = True; v.use_pass_ambient_occlusion = True; W = bpy.data.worlds.new('w'); s.world = W; W.light_settings.distance = .22; cam.type = 'ORTHO'; cam.ortho_scale = max(k.w, k.h); o.location = B((k.w/2, k.h/2, 5)); C = shoot(s, name+tag)
            n = get(C, 'Normal', 'XYZ'); n = np.dstack([n[..., 0], n[..., 2], -n[..., 1]]); alpha = get(C, 'Combined', 'RGBA')[..., :1] if not any(kk.split('.')[-1] == 'Combined' for kk in C) else next(vv for kk, vv in C.items() if kk.split('.')[-1] == 'Combined')[..., 3:4]
            ao = next((vv for kk, vv in C.items() if 'AO' in kk.split('.') or 'Ambient Occlusion' in kk), None); ao = ao[..., 0] if ao is not None and ao.ndim == 3 else ao if ao is not None else get(C, 'AO', 'RGB')[..., 0]; al = np.maximum(alpha, 1e-3)
            res.update({tag+'_c': get(C, 'col', 'RGB')/al, tag+'_x': get(C, 'aux', 'RGB')/al, tag+'_n': n, tag+'_a': alpha[..., 0], tag+'_o': ao/al[..., 0]})
        np.savez_compressed(f'{out}/{name}.npz', **{a: b.astype(np.float32) for a, b in res.items()}); print(name, {a: b.shape for a, b in res.items() if a.endswith('_c')}, 'ao', float(res['near_o'].mean()), flush=True)
    sys.exit()

# ---- the bench: photograph everything that is missing, lay the pictures out on sheets, and cut plain shapes to hang them on
import numpy as np
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
from scipy.ndimage import distance_transform_edt
os.makedirs(out, exist_ok=True)
def run(n):
    p = subprocess.run([sys.executable, __file__, tex, out, src, '1', n, '--one'], capture_output=True, text=True); assert os.path.exists(f'{out}/{n}.npz'), p.stderr[-2000:]
with ThreadPoolExecutor(jobs) as pool: list(pool.map(run, [n for n in U if n in only or not os.path.exists(f'{out}/{n}.npz')]))
enc = lambda a: np.where(a < .0031308, a*12.92, 1.055*np.clip(a, 1e-7, 1)**(1/2.4)-.055)
def ready(d, t):   # -> colour with dye in alpha, relief with gloss and metal; holes filled from their rims
    c = np.clip(d[t+'_c'], 0, 1); x, n, a = d[t+'_x'], d[t+'_n'], d[t+'_a']; o = np.clip(d[t+'_o'], 0, 1)[..., None]**.7 if t+'_o' in d else 1.
    n = n/np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-4); C = np.dstack([enc(c*o), 1-.4*np.clip(x[..., 0], 0, 1)]); G = np.dstack([n[..., 0]*.5+.5, n[..., 1]*.5+.5, np.clip(x[..., 1], .04, 1), np.clip(x[..., 2], 0, 1)])
    if (a < .98).any(): i = distance_transform_edt(a < .98, return_indices=True)[1]; C, G = C[i[0], i[1]], G[i[0], i[1]]
    return C.astype(np.float32), G.astype(np.float32)
class Sheets:
    def __init__(s, base): s.base, s.pages, s.at = base, [], {}
    def lay(s, items):   # biggest first, each into the free corner it fills best, four pixels of rim round it
        free = []
        for n, C, G in sorted(items, key=lambda t: -t[1].shape[0]*t[1].shape[1]):
            h, w = C.shape[0]+8, C.shape[1]+8; best = min(((min(f[3]-w, f[4]-h), i) for i, f in enumerate(free) if f[3] >= w and f[4] >= h), default=None)
            if best is None: s.pages.append([np.full((PG, PG, 4), .5, np.float32), np.full((PG, PG, 4), .5, np.float32)]); s.pages[-1][1][..., 3] = 0; free.append((len(s.pages)-1, 0, 0, PG, PG)); best = (0, len(free)-1)
            p, x, y, _, _ = free[best[1]]; e = lambda A: np.pad(A, ((4, 4), (4, 4), (0, 0)), 'edge'); s.pages[p][0][y:y+h, x:x+w] = e(C); s.pages[p][1][y:y+h, x:x+w] = e(G); s.at[n] = (p, x+4, y+4, w-8, h-8)
            out_ = []
            for q, a, b, c, d in free:
                if q != p or a >= x+w or a+c <= x or b >= y+h or b+d <= y: out_.append((q, a, b, c, d)); continue
                if a < x: out_.append((q, a, b, x-a, d))
                if a+c > x+w: out_.append((q, x+w, b, a+c-x-w, d))
                if b < y: out_.append((q, a, b, c, y-b))
                if b+d > y+h: out_.append((q, a, y+h, c, b+d-y-h))
            free = [f for i, f in enumerate(out_) if f[3] > 40 and f[4] > 40 and not any(j != i and g[0] == f[0] and g[1] <= f[1] and g[2] <= f[2] and g[1]+g[3] >= f[1]+f[3] and g[2]+g[4] >= f[2]+f[4] and (g != f or j < i) for j, g in enumerate(out_))]
    def save(s):
        for i, p in enumerate(s.pages): Image.fromarray((np.clip(p[0], 0, 1)*255+.5).astype(np.uint8), 'RGBA').save(f'{out}/{s.base}{i}_c.png'); Image.fromarray((np.clip(p[1], 0, 1)*255+.5).astype(np.uint8), 'RGBA').save(f'{out}/{s.base}{i}_n.png')
data = {n: dict(np.load(f'{out}/{n}.npz')) for n in U}; close, card = Sheets('open'), Sheets('card')
small = lambda A: np.dstack([np.asarray(Image.fromarray(A[..., i]).resize((round(A.shape[1]*.8), round(A.shape[0]*.8)), Image.LANCZOS)) for i in range(A.shape[2])]); close.lay([(n, *map(small, ready(d, 'near'))) for n, d in data.items() if 'near_c' in d]); card.lay([(n, *ready(d, 'card')) for n, d in data.items()]); close.save(); card.save()
s = np.asarray(Image.open(out+'/signs.png').convert('RGB')).astype(np.float32)/255; ns = s.shape[0]//PG
for i in range(ns):
    a = s[i*PG:(i+1)*PG]; Image.fromarray((np.dstack([a, np.ones(a.shape[:2])])*255).astype(np.uint8), 'RGBA').save(f'{out}/signs{i}_c.png'); g = np.asarray(Image.fromarray((a.mean(2)*255).astype(np.uint8)).resize((64, 64)).resize((PG, PG), Image.BICUBIC)).astype(np.float32)/255; q = np.gradient(g)
    Image.fromarray((np.dstack([np.clip(.5-q[1]*6, 0, 1), np.clip(.5+q[0]*6, 0, 1), np.full(g.shape, .46), np.zeros(g.shape)])*255).astype(np.uint8), 'RGBA').save(f'{out}/signs{i}_n.png')
def shape(n):   # boxes and rods with the picture laid on from the front; what faces sideways borrows a strip as deep as itself
    k = U[n](); V, N, T, F = [], [], [], []; p, X, Y, W, H = close.at[n]; uv = lambda x, y: ((X+min(max(x/k.w, 0), 1)*W)/PG, (Y+(1-min(max(y/k.h, 0), 1))*H)/PG)
    def quad(P, nr, Q):
        b = len(V); a = np.cross(np.subtract(P[1], P[0]), np.subtract(P[2], P[0])); P, Q = (P, Q) if np.dot(a, nr) > 0 else (P[::-1], Q[::-1])
        for q, t in zip(P, Q): V.append((q[0]-k.w/2, q[1], q[2])); N.append(nr); T.append(uv(*t))
        F.extend([(b, b+1, b+2), (b, b+2, b+3)])
    for kind, a, m, o in k.p:
        if o.get('fine'): continue
        if kind == 'box':
            x0, x1, y0, y1, z0, z1 = a; d = z1-z0
            if x1 <= x0: continue
            quad([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], (0, 0, 1), [(x0, y0), (x1, y0), (x1, y1), (x0, y1)])
            if d < .012 and x1-x0 > .1 and y1-y0 > .1: continue   # panes and boards show no edge
            e = min(d, (x1-x0)*.9); g = min(d, (y1-y0)*.9)
            quad([(x0, y0, z1), (x0, y1, z1), (x0, y1, z0), (x0, y0, z0)], (-1, 0, 0), [(x0, y0), (x0, y1), (x0+e, y1), (x0+e, y0)]); quad([(x1, y0, z1), (x1, y1, z1), (x1, y1, z0), (x1, y0, z0)], (1, 0, 0), [(x1, y0), (x1, y1), (x1-e, y1), (x1-e, y0)])
            quad([(x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0)], (0, 1, 0), [(x0, y1), (x1, y1), (x1, y1-g), (x0, y1-g)]); quad([(x0, y0, z1), (x1, y0, z1), (x1, y0, z0), (x0, y0, z0)], (0, -1, 0), [(x0, y0), (x1, y0), (x1, y0+g), (x0, y0+g)])
        elif kind == 'rod':   # five sides, painted with a strip off the nearest upright
            A, B, r = np.array(a[0]), np.array(a[1]), a[2]; d = (B-A)/np.linalg.norm(B-A); u = np.cross(d, (0, 0, 1.) if abs(d[2]) < .9 else (1., 0, 0)); u /= np.linalg.norm(u); w = np.cross(d, u); n5 = 5; b = len(V); L = np.linalg.norm(B-A)
            for i in range(n5+1):
                t = math.tau*i/n5; nr = u*math.cos(t)+w*math.sin(t)
                for q, s_ in ((A, 0), (B, min(L, k.h*.9))): P = q+nr*r; V.append((P[0]-k.w/2, P[1], P[2])); N.append(tuple(nr)); T.append(uv(.012+.03*i/n5, .03+s_) if o.get('front') else uv(P[0], P[1]))
            for i in range(n5): q = b+2*i; F.extend([(q, q+2, q+3), (q, q+3, q+1)] if np.dot(np.cross(np.subtract(V[q+2], V[q]), np.subtract(V[q+3], V[q])), N[q]) > 0 else [(q, q+3, q+2), (q, q+1, q+3)])
    v = np.zeros((len(V), 12), np.float32); v[:, :3] = V; v[:, 3:6] = N; v[:, 6:8] = T; v[:, 6] += 16; v[:, 8] = 1; v.tofile(f'{out}/o_{n}.v'); np.array(F, np.uint32).tofile(f'{out}/o_{n}.f')
    json.dump(dict(name='o_'+n, parts=[dict(f0=0, nf=len(F), alpha=False, tint=0, imp=1., kind='thing')], near=len(F), mid=max(60, len(F)//3), far=40, tiny=24, joints=[[0, 0, 0]], sheet=f'open{p}'), open(f'{out}/o_{n}.json', 'w')); return len(F)
names = [n for n in U if n in close.at]; tris = {n: shape(n) for n in names}
flat = [f'{b}{i}' for b, m in (('card', len(card.pages)), ('signs', ns)) for i in range(m)]
for f in flat:
    v = np.zeros((4, 12), np.float32); v[:, :3] = [(-.5, 0, 0), (.5, 0, 0), (.5, 1, 0), (-.5, 1, 0)]; v[:, 5] = 1; v[:, 6:8] = [(16, 1), (17-1e-4, 1), (17-1e-4, 0), (16, 0)]; v[:, 8] = 1; v.tofile(f'{out}/p_{f}.v'); np.array([(0, 1, 2), (0, 2, 3)], np.uint32).tofile(f'{out}/p_{f}.f')
    json.dump(dict(name='p_'+f, parts=[dict(f0=0, nf=2, alpha=False, tint=0, imp=1., kind='thing')], near=2, mid=2, far=2, tiny=2, joints=[[0, 0, 0]], sheet=f), open(f'{out}/p_{f}.json', 'w'))
json.dump(['o_'+n for n in names]+['p_'+f for f in flat], open(out+'/list.json', 'w')); first = 86   # figures before these: see src/folk.blood
with open(src+'/joinery.blood', 'w') as o:
    o.write('/// Written by tools/openings.py: what can fill a hole in a wall, how big it is, and where its picture is. Do not edit.\nnamespace joinery\n\n')
    for i, n in enumerate(U): o.write(f'pub const {n.upper()}: u32 = {i}\n')
    o.write(f'\n/// width, height, the shape (0 where there is only a picture), the sheet its picture is on, and the picture: left, top, right, bottom\npub const ALL: [f32; {len(U)*8}] = [\n')
    for n in U: k = U[n](); p, x, y, w, h = card.at[n]; o.write('    '+', '.join(f'{v:.5f}' for v in (k.w, k.h, first+names.index(n) if n in names else 0, first+len(names)+p, x/PG, y/PG, (x+w)/PG, (y+h)/PG))+',\n')
    o.write(f']\n/// first sheet of shop boards and bills\npub const SIGNS: u32 = {first+len(names)+len(card.pages)}\n')
print(len(close.pages), 'close', len(card.pages), 'card pages', tris)
