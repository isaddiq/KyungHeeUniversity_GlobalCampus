"""The walker's body: the head and short hair of one Rocketbox model on the body of another (both share one skeleton), and the
track suit top turned into a varsity jacket (low ribbed collar, roomier body and sleeves, hem and cuffs left tight).

edit() is called by tools/rocketbox.py (kind "player"). As a script it writes the layout that tools/player_jacket.py paints on:
blender -b --factory-startup -P tools/player_mesh.py -- <body folder> <head folder> <layout.npz>
"""
import glob
import sys

import bpy
import numpy as np

COLLAR = (0.050, 0.029)                              # height of the ribbed collar at the back and at the front (m)


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def edit(mesh, head_folder):
    """mesh in metres. Returns, per vertex, how far up the collar it lies (0..1, -1 = not collar)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=next(f for f in glob.glob(head_folder + "/Export/*.fbx") if "facial" not in f))
    new = [o for o in bpy.data.objects if o not in before]
    head = next(o for o in new if o.type == "MESH")
    spare = [o.name for o in new if o != head]
    mw = head.matrix_world.copy()
    head.parent = None
    head.data.transform(mw)
    head.matrix_world.identity()

    def keep(o, wanted):
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(o.data)
        ids = {i for i, m in enumerate(o.data.materials) if (m.name.split(".")[0].split("_")[-1] in wanted)}
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index not in ids], context="FACES")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        bm.to_mesh(o.data)
        bm.free()

    keep(mesh, {"body"})
    keep(head, {"head", "opacity"})
    for o in (mesh, head):                                                       # drop the unused material slots
        used = sorted({p.material_index for p in o.data.polygons})
        mats, idx = [o.data.materials[i] for i in used], np.zeros(len(o.data.polygons), np.int32)
        o.data.polygons.foreach_get("material_index", idx)
        o.data.materials.clear()
        for m in mats:
            o.data.materials.append(m)
        o.data.polygons.foreach_set("material_index", np.searchsorted(used, idx).astype(np.int32))

    me = mesh.data
    n = len(me.vertices)
    P, N = np.empty(3 * n), np.empty(3 * n)
    me.vertices.foreach_get("co", P)
    me.vertices.foreach_get("normal", N)
    P, N = P.reshape(-1, 3), N.reshape(-1, 3)
    uv = np.zeros((n, 2))
    for l in me.loops:
        uv[l.vertex_index] = me.uv_layers[0].data[l.index].uv[:]
    px, py = uv[:, 0] * 2048, (1 - uv[:, 1]) * 2048
    collar = (py > 1680) & (P[:, 2] > 1.44) & (np.abs(P[:, 0]) < .14)
    torso = (px > 640) & (px < 1400) & (py < 1680) & (P[:, 2] > .93)
    sleeve = ((px < 625) | (px > 1420)) & (P[:, 2] > 1.03) & (np.abs(P[:, 0]) > .15) & (py > 880) & (py < 1735)
    x, y, z = P.T
    # collar: the tall track suit collar becomes a low ribbed band
    back = smooth(y, -.09, .07)
    base = 1.468 + (1.530 - 1.468) * back
    tall = np.maximum(.03, 1.545 + (1.604 - 1.545) * back - base)
    up = np.where(collar, np.clip((z - base) / tall, 0, 1), -1.0)
    low = COLLAR[1] + (COLLAR[0] - COLLAR[1]) * back
    z2 = np.where(collar & (z > base), base + (z - base) / tall * low, z)
    P[:, 2] = z2
    # a blouson: loose above the hem, loose sleeves above the cuffs
    along = np.abs(x)
    out = np.zeros(n)
    out[torso] = (.017 * smooth(z, .985, 1.06) * (1 - smooth(z, 1.36, 1.47)))[torso]
    out[sleeve] = (.012 * smooth(along, .19, .26) * (1 - smooth(along, .525, .56)))[sleeve]
    key = {}                                                                     # vertices split at seams move together
    for i in np.flatnonzero(out > 0):
        key.setdefault(tuple(np.round(P[i], 4)), []).append(i)
    for ids in key.values():
        d = N[ids].sum(0)
        P[ids] += d / max(np.linalg.norm(d), 1e-9) * out[ids].mean()
    me.vertices.foreach_set("co", P.astype(np.float32).ravel())
    me.update()
    # one mesh, one skeleton (same bones, same rest pose)
    for m in list(head.modifiers):
        head.modifiers.remove(m)
    body_count = n
    head.data.uv_layers[0].name = mesh.data.uv_layers[0].name
    bpy.ops.object.select_all(action="DESELECT")
    head.select_set(True)
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.join()
    for name in spare:
        bpy.data.objects.remove(bpy.data.objects[name])
    return up, body_count


if __name__ == "__main__":
    body, head, out = sys.argv[sys.argv.index("--") + 1:][:3]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=next(f for f in glob.glob(body + "/Export/*.fbx") if "facial" not in f))
    mesh = next(o for o in bpy.data.objects if o.type == "MESH")
    mw = mesh.matrix_world.copy()
    mesh.parent = None
    mesh.data.transform(mw)
    mesh.matrix_world.identity()
    up, n = edit(mesh, head)
    me = mesh.data
    me.calc_loop_triangles()
    T = [t for t in me.loop_triangles if t.material_index == 0]
    np.savez(out, P=np.array([v.co[:] for v in me.vertices]), N=np.array([v.normal[:] for v in me.vertices]), up=np.r_[up, -np.ones(len(me.vertices) - n)],
             uv=np.array([l.uv[:] for l in me.uv_layers[0].data]), V=np.array([t.vertices[:] for t in T]), L=np.array([t.loops[:] for t in T]))
    print("layout", len(me.vertices), [m.name for m in me.materials])
