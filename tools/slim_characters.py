"""Blender step of build_actors.py: web-sized copies of the characters (skeleton kept, one baked atlas + one card atlas).

blender -b --factory-startup -P tools/slim_characters.py -- <source.glb> <out.glb> girl|student|cat
"""
import math
import os
import sys

import bpy
import bmesh
import numpy as np

src, dst, kind = sys.argv[sys.argv.index("--") + 1:][:3]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
scene = bpy.context.scene
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
meshes = [o for o in bpy.data.objects if o.type == "MESH" and any(m.type == "ARMATURE" for m in o.modifiers)]
for o in [o for o in bpy.data.objects if o.type == "MESH" and o not in meshes]:
    bpy.data.objects.remove(o)
if kind != "cat":
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    arm.animation_data_clear()
    for b in arm.pose.bones:
        b.matrix_basis.identity()


def only(o):
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def principled(m):
    return next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


def base_image(m):
    """(image, tint) behind the base colour input."""
    todo, tint = [principled(m).inputs["Base Color"]], np.ones(3)
    if not todo[0].is_linked:
        return None, np.array(todo[0].default_value[:3])
    while todo:
        s = todo.pop()
        for l in s.links:
            n = l.from_node
            if n.type == "TEX_IMAGE":
                return n.image, tint
            for i in n.inputs:
                if i.is_linked:
                    todo.append(i)
                elif i.type == "RGBA" and n.type in ("MIX", "MIX_RGB") and min(i.default_value[:3]) < 0.999 and i.enabled:
                    tint = tint * np.array(i.default_value[:3])
    return None, tint


def key(o):
    n = o.data.materials[0].name.lower() if o.data.materials and o.data.materials[0] else ""
    return o.name.lower() + " | " + n


# ---- split by material, freeze the expression (a light smile), drop shape keys ----
for o in list(meshes):
    if o.data.shape_keys:
        ks = o.data.shape_keys.key_blocks
        get = lambda k: np.array([d.co for d in k.data])
        co = get(ks[0])
        rest = co.copy()
        for k in ks[1:]:
            if "smile" in k.name.lower() and kind == "girl":
                co = co + 0.55 * (get(k) - rest)
        o.shape_key_clear()
        o.data.vertices.foreach_set("co", co.astype(np.float32).ravel())
    if len(o.data.materials) > 1:
        only(o)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.separate(type="MATERIAL")
        bpy.ops.object.mode_set(mode="OBJECT")
meshes = [o for o in bpy.data.objects if o.type == "MESH"]
for o in meshes:                                   # compact the material slots left by separate()
    used = o.data.polygons[0].material_index if len(o.data.polygons) else 0
    m = o.data.materials[used] if o.data.materials else None
    o.data.materials.clear()
    o.data.materials.append(m)
    o.data.polygons.foreach_set("material_index", np.zeros(len(o.data.polygons), np.int32))

CARDS = ("hair", "wisp", "tuft", "lash", "brow", "eyes")
is_card = lambda o: any(c in key(o) for c in CARDS) and "core" not in key(o) and "brocade" not in key(o) and "white fur base" not in key(o)
if kind == "cat":
    is_card = lambda o: False


def thin_islands(o, keep, grow):
    """keep a share of the little fur cards and enlarge them"""
    me = o.data
    bm = bmesh.new()
    bm.from_mesh(me)
    seen, rng, dead = set(), np.random.default_rng(5), []
    for v in bm.verts:
        if v in seen:
            continue
        isl, st = [], [v]
        seen.add(v)
        while st:
            a = st.pop()
            isl.append(a)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b not in seen:
                    seen.add(b)
                    st.append(b)
        if rng.random() > keep:
            dead += isl
        else:
            c = sum((a.co for a in isl), isl[0].co * 0) / len(isl)
            for a in isl:
                a.co = c + (a.co - c) * grow
    bmesh.ops.delete(bm, geom=dead, context="VERTS")
    bm.to_mesh(me)
    bm.free()


BUDGET = [("face", 4200), ("skin", 4200), ("teeth", 300), ("tuft", 3600), ("hair", 7000), ("velvetdeep", 1200), ("chiffon", 5000), ("velvet", 5500),
          ("brocade", 6500), ("satin", 5000), ("tulle", 1200), ("lining", 900), ("fur", 1500), ("knit", 1500), ("sock", 1500),
          ("patent", 1500), ("leather", 1800), ("sole", 350), ("eyes", 700)]
if kind == "student":
    BUDGET = [("hair", 7000)]
if kind == "cat":
    total = sum(tris(o) for o in meshes)
for o in meshes:
    n = tris(o)
    b = next((b for k, b in BUDGET if k in key(o)), 600) if kind != "cat" else max(120, int(9000 * n / total))
    if "tuft" in key(o):
        thin_islands(o, min(1, b / n), 1 + 0.5 * (1 - min(1, b / n)))
    elif n > b * 1.1 and kind != "student" or (kind == "student" and "hair" in key(o)):
        only(o)
        if kind != "student" and not is_card(o):               # the exporter split vertices along UV seams
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_all(action="SELECT")
            bpy.ops.mesh.remove_doubles(threshold=1e-5)
            bpy.ops.object.mode_set(mode="OBJECT")
        d = o.modifiers.new("d", "DECIMATE")
        d.ratio = b / max(tris(o), 1)
        o.modifiers.move(len(o.modifiers) - 1, 0)
        bpy.ops.object.modifier_apply(modifier="d")
    print(f"  {key(o):60s} {n:7d} -> {tris(o)}")


def join(objs, name):
    if not objs:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    objs[0].name = name
    return objs[0]


def material(name, img, mask):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = principled(m)
    p.inputs["Roughness"].default_value = 0.72 if not mask else 0.6
    t = m.node_tree.nodes.new("ShaderNodeTexImage")
    t.image = img
    m.node_tree.links.new(t.outputs["Color"], p.inputs["Base Color"])
    if mask:
        m.node_tree.links.new(t.outputs["Alpha"], p.inputs["Alpha"])
    return m


# ---- cards: their textures share one atlas ----
cards = [o for o in meshes if is_card(o)]
solid = [o for o in meshes if o not in cards]
if cards:
    S = 1024
    atlas = np.zeros((S, S, 4), np.float32)
    cells = {"hair": (0, 0, 640), "wisp": (640, 0, 384), "tuft": (640, 384, 256), "eyes": (0, 640, 384), "lash": (384, 640, 256), "brow": (640, 640, 256)}
    for o in cards:
        img, tint = base_image(o.data.materials[0])
        k = "wisp" if "loose" in key(o) else next((c for c in ("tuft", "lash", "brow", "eyes") if c in key(o)), None) or ("tuft" if "fur" in key(o) else "hair")
        x, y, s = cells[k]
        q = img.copy()
        q.scale(s - 8, s - 8)
        px = np.empty((s - 8) * (s - 8) * 4, np.float32)
        q.pixels.foreach_get(px)
        px = px.reshape(s - 8, s - 8, 4)
        px[..., :3] *= tint ** (1 / 2.2)
        atlas[y:y + s, x:x + s] = np.pad(px, ((4, 4), (4, 4), (0, 0)), "edge")
        uv = o.data.uv_layers.active.data
        a = np.empty(len(uv) * 2, np.float32)
        uv.foreach_get("uv", a)
        a = np.clip(a.reshape(-1, 2), 0, 1) * (s - 8) + 4 + np.array([x, y])
        uv.foreach_set("uv", (a / S).astype(np.float32).ravel())
        o.data.uv_layers.active.name = "UVMap"
        for l in [l.name for l in o.data.uv_layers if l.name != "UVMap"]:
            o.data.uv_layers.remove(o.data.uv_layers[l])
        print("  card", k, img.name, tint)
    im = bpy.data.images.new("cards", S, S, alpha=True)
    im.pixels.foreach_set(atlas.ravel())
    im.filepath_raw = os.path.splitext(dst)[0] + "_cards.png"
    im.file_format = "PNG"
    im.save()
    cards = join(cards, "cards")
    cards.data.materials.clear()
    cards.data.materials.append(material("cards", im, True))

# ---- everything else: bake colour x ambient occlusion into one new layout ----
if kind != "student":
    for o in solid:                                        # parts without a texture layout (plain colours)
        if not o.data.uv_layers:
            o.data.uv_layers.new(name="UVMap")
        o.data.uv_layers[0].name = "UVMap"
    body = join(solid, "body")
    only(body)
    old = body.data.uv_layers.active.name
    new = body.data.uv_layers.new(name="atlas")
    body.data.uv_layers.active = new
    # more texels for the face
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.002)
    if kind == "girl":
        fi = {i for i, m in enumerate(body.data.materials) if m and "face" in m.name.lower()}
        bm = bmesh.from_edit_mesh(body.data)
        lay = bm.loops.layers.uv["atlas"]
        for f in bm.faces:
            if f.material_index in fi:
                for l in f.loops:
                    l[lay].uv *= 2.1
        bmesh.update_edit_mesh(body.data)
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.pack_islands(rotate=True, margin=0.002)
    bpy.ops.object.mode_set(mode="OBJECT")
    for m in body.data.materials:                       # textures keep using the original layout
        nt = m.node_tree
        u = nt.nodes.new("ShaderNodeUVMap")
        u.uv_map = old
        for n in list(nt.nodes):
            if n.type == "TEX_IMAGE" and not n.inputs["Vector"].is_linked:
                nt.links.new(u.outputs[0], n.inputs["Vector"])
            if n.type == "UVMAP":
                n.uv_map = old
        p = principled(m)
        p.inputs["Metallic"].default_value = 0
        for l in list(p.inputs["Metallic"].links) + list(p.inputs["Alpha"].links):
            nt.links.remove(l)
        p.inputs["Alpha"].default_value = 1
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.render.threads_mode, scene.render.threads = "FIXED", 4
    w = bpy.data.worlds.new("w")
    scene.world = w
    size = 1024
    out = {}
    for what in ("DIFFUSE", "AO"):
        im = bpy.data.images.new(what, size, size)
        for m in body.data.materials:
            t = m.node_tree.nodes.new("ShaderNodeTexImage")
            t.image = im
            t.name = "target"
            m.node_tree.nodes.active = t
        only(body)
        kw = dict(pass_filter={"COLOR"}) if what == "DIFFUSE" else {}
        bpy.ops.object.bake(type=what, margin=6, use_clear=True, **kw)
        a = np.empty(size * size * 4, np.float32)
        im.pixels.foreach_get(a)
        out[what] = a.reshape(size, size, 4)
    c = out["DIFFUSE"]
    c[..., :3] *= (0.74 + 0.26 * out["AO"][..., :3])
    c[..., 3] = 1
    im = bpy.data.images.new("colour", size, size)
    im.pixels.foreach_set(np.clip(c, 0, 1).ravel())
    im.filepath_raw = os.path.splitext(dst)[0] + "_colour.png"
    im.file_format = "PNG"
    im.save()
    body.data.uv_layers.remove(body.data.uv_layers[old])
    for l in [l.name for l in body.data.uv_layers if l.name != "atlas"]:
        body.data.uv_layers.remove(body.data.uv_layers[l])
    body.data.materials.clear()
    body.data.materials.append(material("colour", im, False))
    body.data.polygons.foreach_set("material_index", np.zeros(len(body.data.polygons), np.int32))
    for a in list(body.data.color_attributes):
        body.data.color_attributes.remove(a)
else:                                                   # facial bones follow the head
    for o in [o for o in bpy.data.objects if o.type == "MESH"]:
        names = [g.name for g in o.vertex_groups if g.name.startswith("rb_") or g.name in ("Jaw", "LeftEye", "RightEye")]
        if not names:
            continue
        head = o.vertex_groups.get("Head") or o.vertex_groups.new(name="Head")
        ids = {o.vertex_groups[n].index for n in names}
        for v in o.data.vertices:
            w = sum(g.weight for g in v.groups if g.group in ids)
            if w > 0:
                head.add([v.index], w, "ADD")
        for n in names:
            o.vertex_groups.remove(o.vertex_groups[n])
    only(arm)
    bpy.ops.object.mode_set(mode="EDIT")
    for b in [b for b in arm.data.edit_bones if b.name.startswith("rb_") or b.name in ("Jaw", "LeftEye", "RightEye")]:
        arm.data.edit_bones.remove(b)
    bpy.ops.object.mode_set(mode="OBJECT")
    for o in [o for o in bpy.data.objects if o.type == "MESH"]:
        for m in o.data.materials:
            for n in m.node_tree.nodes:
                for l in list(n.inputs.get("Normal").links) if n.type == "BSDF_PRINCIPLED" else []:
                    m.node_tree.links.remove(l)

print("total", sum(tris(o) for o in bpy.data.objects if o.type == "MESH"))
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_animations=kind == "cat", export_morph=False, export_yup=True, export_apply=False,
                          export_def_bones=False, export_extras=False, export_image_format="AUTO", export_tangents=False,
                          export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7, export_draco_position_quantization=13,
                          export_draco_normal_quantization=8, export_draco_texcoord_quantization=12,
                          **({"export_animation_mode": "ACTIONS"} if kind == "cat" else {}))
