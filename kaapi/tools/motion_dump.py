"""Blender side of motion.py: read Rocketbox clips and bind poses as plain arrays, y up, facing +z. usage: PYTHON_WITH_BPY motion_dump.py ROCKETBOX_ASSETS OUT_DIR name ...   (a clip like m_walk_neutral, or an avatar like Male_Adult_08)"""
import sys, os, glob, bpy, numpy as np
root, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True); T = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0.]])
for n in sys.argv[3:]:
    if os.path.exists(f'{out}/{n}.npz'): continue
    av = glob.glob(f'{root}/Avatars/*/{n}/Export/{n}.fbx'); p = av or glob.glob(f'{root}/Animations/*/{n}.max.fbx')
    if not p: print('NO', n); continue
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.fbx(filepath=p[0]); sc = bpy.context.scene; ar = [q for q in sc.objects if q.type == 'ARMATURE'][0]; full = {b.name.split(' ', 1)[1]: b.name for b in ar.data.bones if ' ' in b.name and not b.name.endswith('Nub')}; names = list(full)
    if av:
        M = np.array(ar.matrix_world); G = np.array([(M@np.array(ar.data.bones[full[b]].matrix_local)) for b in names])[None]
    else:
        a, b_ = ar.animation_data.action.frame_range; G = []
        for f in range(int(a), int(b_)+1): sc.frame_set(f); M = np.array(ar.matrix_world); G.append([M@np.array(ar.pose.bones[full[b]].matrix) for b in names])
        G = np.array(G)
    R = G[..., :3, :3]; R = R/np.linalg.norm(R, axis=-2, keepdims=True); np.savez_compressed(f'{out}/{n}.npz', bones=names, R=(T@R).astype(np.float32), P=(G[..., :3, 3]@T.T).astype(np.float32), parent=[(ar.data.bones[full[b]].parent.name.split(' ', 1)[-1] if ar.data.bones[full[b]].parent else '') for b in names], where=p[0].split('/')[-2]); print(n, G.shape, flush=True)
