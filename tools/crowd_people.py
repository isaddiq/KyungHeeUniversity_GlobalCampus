"""Blender step of build_crowd.py: light copies of Rocketbox people as plain arrays.

blender -b --factory-startup -P tools/crowd_people.py -- <data/raw/rocketbox> <output folder> <name> [<name> ...]
Writes <name>.npz: position (x right, y forward, z up, metres), normal, uv (inside one 512 px cell), two bones and their weights, triangles,
and the head positions of the 22 bones; <name>.png: the cell (body, head and hair pictures side by side).
"""
import glob
import os
import sys

import bpy
import numpy as np

root, out, *names = sys.argv[sys.argv.index("--") + 1:]
root, out = os.path.abspath(root), os.path.abspath(out)
os.makedirs(out, exist_ok=True)
BONES = ["Pelvis", "Spine", "Spine1", "Spine2", "Neck", "Head", "L Clavicle", "L UpperArm", "L Forearm", "L Hand", "R Clavicle", "R UpperArm",
         "R Forearm", "R Hand", "L Thigh", "L Calf", "L Foot", "L Toe0", "R Thigh", "R Calf", "R Foot", "R Toe0"]
KEEP = {"body": 0.26, "head": 0.42, "opacity": 0.6}                # share of the triangles that stays
CELL = 512
SPOT = {"body": (0, 0, 320), "head": (320, 0, 192), "opacity": (320, 192, 192)}      # x, y (from the top), size


def picture(folder, part):
    f = next((f for f in glob.glob(f"{folder}/Textures/*.png") if f.lower().endswith(f"{part}_color.png")), None)
    if not f:
        return None
    im = bpy.data.images.load(f)
    s = SPOT[part][2]
    im.scale(s, s)
    a = np.empty(s * s * 4, np.float32)
    im.pixels.foreach_get(a)
    return a.reshape(s, s, 4)[::-1]


for name in names:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    folder = f"{root}/{name}"
    bpy.ops.import_scene.fbx(filepath=next(f for f in glob.glob(folder + "/Export/*.fbx") if "facial" not in f))
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    mesh = max((o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: len(o.data.polygons))
    arm.animation_data_clear()
    for b in arm.pose.bones:
        b.matrix_basis.identity()
    strip = lambda n: n.split(" ", 1)[1] if " " in n else n
    parent = {b.name: b.parent.name if b.parent else None for b in arm.data.bones}

    def owner(n):
        while n and strip(n) not in BONES:
            n = parent[n]
        return BONES.index(strip(n)) if n else 0
    heads = np.zeros((22, 3))
    for b in arm.data.bones:
        if strip(b.name) in BONES:
            heads[BONES.index(strip(b.name))] = arm.matrix_world @ b.head_local
    group = {g.index: owner(g.name) if g.name in parent else 0 for g in mesh.vertex_groups}
    parts = {m.name.split("_")[-1].lower(): k for k, m in enumerate(mesh.data.materials)}
    bpy.ops.object.select_all(action="DESELECT")
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    if len(mesh.data.materials) > 1:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.separate(type="MATERIAL")
        bpy.ops.object.mode_set(mode="OBJECT")
    P, N, UV, B, W, T, at = [], [], [], [], [], [], 0
    cell = np.zeros((CELL, CELL, 4), np.float32)
    for o in [o for o in bpy.data.objects if o.type == "MESH" and len(o.data.polygons)]:
        mat = o.data.materials[o.data.polygons[0].material_index].name.lower()
        part = next((p for p in SPOT if mat.endswith(p)), "body")
        pic = picture(folder, part)
        x, y, s = SPOT[part]
        if pic is not None:
            if part != "opacity":
                pic[..., 3] = 1
            cell[y:y + s, x:x + s] = pic
        d = o.modifiers.new("d", "DECIMATE")
        d.ratio = KEEP[part]
        d.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = o
        o.modifiers.move(len(o.modifiers) - 1, 0)
        bpy.ops.object.modifier_apply(modifier="d")
        me = o.data
        me.calc_loop_triangles()
        co = np.array([o.matrix_world @ v.co for v in me.vertices])
        rot = np.array(o.matrix_world.to_3x3().normalized())
        w = np.zeros((len(co), 22))
        for v in me.vertices:
            for g in v.groups:
                w[v.index, group.get(g.group, 0)] += g.weight
        top = np.argsort(-w, 1)[:, :2]
        tw = np.take_along_axis(w, top, 1)
        tw /= np.maximum(tw.sum(1, keepdims=True), 1e-6)
        uv = np.array([l.uv for l in me.uv_layers[0].data])
        ln = np.array([l.vector for l in me.corner_normals]) @ rot.T
        for t in me.loop_triangles:
            T.append([at + q for q in range(3)])
            at += 3
            for l, v in zip(t.loops, t.vertices):
                P.append(co[v]); N.append(ln[l]); B.append(top[v]); W.append(tw[v])
                u = np.clip(uv[l] % 1.0 if not (0 <= uv[l][0] <= 1 and 0 <= uv[l][1] <= 1) else uv[l], 0.002, 0.998)
                UV.append([(x + u[0] * s) / CELL, (y + (1 - u[1]) * s) / CELL])
    P, N = np.array(P), np.array(N)
    # Rocketbox faces -y in Blender: turn to face +y
    for a in (P, N, heads):
        a[:, :2] *= -1
    P[:, 2] -= P[:, 2].min()
    np.savez_compressed(f"{out}/{name}.npz", p=P, n=N, uv=np.array(UV), b=np.array(B), w=np.array(W)[:, 0], t=np.array(T), heads=heads)
    im = bpy.data.images.new("cell", CELL, CELL, alpha=True)
    im.pixels.foreach_set(cell[::-1].ravel())
    im.filepath_raw, im.file_format = f"{out}/{name}.png", "PNG"
    im.save()
    print("person", name, len(T), "triangles, height", round(P[:, 2].max(), 2))
