"""Blender side of people.py: read Microsoft Rocketbox avatars and leave each as plain arrays. usage: PYTHON_WITH_BPY rocketbox_dump.py AVATARS_DIR OUT_DIR name ..."""
import sys, os, glob, bpy, numpy as np
root, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True)
for n in sys.argv[3:]:
    d = glob.glob(f'{root}/*/{n}')[0]; bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.fbx(filepath=f'{d}/Export/{n}.fbx'); sc = bpy.context.scene
    o = max((o for o in sc.objects if o.type == 'MESH'), key=lambda o: len(o.data.vertices)); ar = [q for q in sc.objects if q.type == 'ARMATURE'][0]; me = o.data; mw = np.array(o.matrix_world); Y = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)   # z up -> y up, facing +z
    v = np.zeros(len(me.vertices)*3, np.float32); me.vertices.foreach_get('co', v); v = v.reshape(-1, 3)@mw[:3, :3].T+mw[:3, 3]; me.calc_loop_triangles(); T = me.loop_triangles; L = np.zeros(len(T)*3, np.int32); T.foreach_get('loops', L); mi = np.zeros(len(T), np.int32); T.foreach_get('material_index', mi)
    lv = np.zeros(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', lv); uv = np.zeros(len(me.loops)*2, np.float32); me.uv_layers[0].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2); cn = np.zeros(len(me.loops)*3, np.float32); me.corner_normals.foreach_get('vector', cn); cn = cn.reshape(-1, 3)@np.linalg.inv(mw[:3, :3])
    bones = [b.name for b in ar.data.bones]; am = np.array(ar.matrix_world); H = np.array([am[:3, :3]@np.array(b.head_local)+am[:3, 3] for b in ar.data.bones]); W = np.zeros((len(v), len(bones)), np.float32); gi = {g.index: bones.index(g.name) for g in o.vertex_groups if g.name in bones}
    for q in me.vertices:
        for g in q.groups:
            if g.group in gi: W[q.index, gi[g.group]] = g.weight
    np.savez_compressed(f'{out}/{n}.npz', v=Y(v), corner=lv[L].reshape(-1, 3), uv=uv[L].reshape(-1, 3, 2), n=Y(cn[L]).reshape(-1, 3, 3), mat=mi, mats=[m.name for m in me.materials], bones=bones, heads=Y(H), w=W); print(n, len(v), len(T), [m.name for m in me.materials], flush=True)
