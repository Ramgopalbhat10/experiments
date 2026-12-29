"""Blender side of drape.py: hang every garment on the moving body and let it fall. usage: PYTHON_WITH_BPY drape_sim.py IN.npz OUT.npz"""
import sys, bpy, numpy as np
d = np.load(sys.argv[1]); K = int(d['steps']); n = int(d['n']); res = {}
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; MOVE, SET = 36, 26; sc.frame_start, sc.frame_end = 1, MOVE+SET; sc.gravity = (0, 0, -9.81)
Z = lambda v: np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)      # y up -> z up
def obj(name, keys, f):
    me = bpy.data.meshes.new(name); me.from_pydata(Z(keys[0]).tolist(), [], f.tolist()); me.update(); o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); o.shape_key_add(name='rest')
    for i, k in enumerate(keys[1:], 1):
        s = o.shape_key_add(name=str(i)); s.data.foreach_set('co', Z(k).astype(np.float32).ravel())
        for j in (i-1, i, i+1):
            if 0 <= j < len(keys): s.value = 1. if j == i else 0.; s.keyframe_insert('value', frame=1+j*MOVE/(len(keys)-1))
    ad = me.shape_keys.animation_data
    if ad:
        for l in ad.action.layers:
            for st in l.strips:
                for cb in st.channelbags:
                    for fc in cb.fcurves:
                        for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'
    return o
solids = [('body', d['body'], d['bodyf'])]+[(f'under{i}', d[f'v{i}'], d[f'f{i}']) for i in range(n)]; cols = []
for nm, k, f in solids:
    o = obj(nm, k, f); c = bpy.data.collections.new('c_'+nm); sc.collection.children.link(c); m = o.modifiers.new('c', 'COLLISION'); m.settings.thickness_outer = .003 if nm == 'body' else .002; m.settings.thickness_inner = .02; m.settings.cloth_friction = 12 if nm == 'body' else 4; cols.append((o, c))
for i in range(n):
    # each garment falls against the body and whatever is worn beneath it
    col = bpy.data.collections.new(f'col{i}'); sc.collection.children.link(col); col.objects.link(cols[0][0])
    for j in d[f'below{i}']: col.objects.link(cols[1+int(j)][0])
    o = obj(f'cloth{i}', d[f'v{i}'], d[f'f{i}']); g = o.vertex_groups.new(name='pin'); p = d[f'pin{i}']
    for w in np.unique(np.round(p, 2)):
        if w > 0: g.add(np.where(np.abs(np.round(p, 2)-w) < 1e-6)[0].tolist(), float(w), 'REPLACE')
    m = o.modifiers.new('cl', 'CLOTH'); s = m.settings; s.quality = 7; s.mass = float(d[f'mass{i}']); s.tension_stiffness = s.compression_stiffness = 14; s.shear_stiffness = 6; s.bending_stiffness = float(d[f'bend{i}']); s.tension_damping = s.compression_damping = 5; s.air_damping = 2.; s.vertex_group_mass = 'pin'; s.pin_stiffness = 1.; s.shrink_min = -float(d[f'grow{i}'])
    c = m.collision_settings; c.collision_quality = 3; c.distance_min = .003; c.collection = col; c.use_self_collision = bool(d[f'self{i}']); c.self_distance_min = .0025; c.self_friction = 3
    m.point_cache.frame_start, m.point_cache.frame_end = 1, MOVE+SET
for fr in range(1, MOVE+SET+1): sc.frame_set(fr)
dg = bpy.context.evaluated_depsgraph_get()
for i in range(n):
    e = bpy.data.objects[f'cloth{i}'].evaluated_get(dg).to_mesh(); a = np.zeros(len(e.vertices)*3, np.float32); e.vertices.foreach_get('co', a); a = a.reshape(-1, 3); res[f'v{i}'] = np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)
np.savez(sys.argv[2], **res)
