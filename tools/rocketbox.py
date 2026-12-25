"""Blender step of build_actors.py: web-sized copies of Microsoft Rocketbox models (MIT licence).

blender -b --factory-startup -P tools/rocketbox.py -- <model folder> <out.glb> person|player|animal [<head folder>]
Model folder = Export/*.fbx and Textures/*.png of https://github.com/microsoft/Microsoft-Rocketbox (data/raw/rocketbox).
person: bones renamed to the names build_actors.py knows, face bones merged into the head.
player: a person with the head of another model and the jacket of tools/player_mesh.py and tools/player_jacket.py.
animal: reduced to one bone per moving part (leg_fl, leg_fr, leg_bl, leg_br, head, tail, body) whose axes match the model.
"""
import glob
import os
import sys

import bpy
from mathutils import Matrix, Vector

src, dst, kind, *head = sys.argv[sys.argv.index("--") + 1:][:4]
player = kind == "player"
kind = "person" if player else kind
src, dst = os.path.abspath(src), os.path.abspath(dst)
bpy.ops.wm.read_factory_settings(use_empty=True)
fbx = next(f for f in glob.glob(src + "/Export/*.fbx") if "facial" not in f)
bpy.ops.import_scene.fbx(filepath=fbx)
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
mesh = next(o for o in bpy.data.objects if o.type == "MESH")
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
arm.animation_data_clear()
for b in arm.pose.bones:
    b.matrix_basis.identity()
for o in [o for o in bpy.data.objects if o not in (arm, mesh)]:
    bpy.data.objects.remove(o)


def only(*objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


# metres and no leftover rotation on either object
mw = mesh.matrix_world.copy()
mesh.parent = None
mesh.matrix_world = mw
only(arm, mesh)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
if player:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import player_mesh
    player_mesh.edit(mesh, os.path.abspath(head[0]))
mesh.parent = arm
mesh.matrix_parent_inverse = Matrix()

FINGER = {"0": "Thumb", "1": "Index", "2": "Middle", "3": "Ring", "4": "Pinky"}
strip = lambda n: n.split(" ", 1)[1] if " " in n else n


def person_name(n):
    n = strip(n)
    one = {"Pelvis": "Hips", "Spine": "Spine", "Spine1": "Spine1", "Spine2": "Spine2", "Neck": "Neck", "Head": "Head"}
    if n in one:
        return one[n]
    side = {"L ": "Left", "R ": "Right"}.get(n[:2])
    if not side:
        return None
    part = {"Clavicle": "Shoulder", "UpperArm": "Arm", "Forearm": "ForeArm", "Hand": "Hand", "Thigh": "UpLeg", "Calf": "Leg", "Foot": "Foot", "Toe0": "ToeBase"}.get(n[2:])
    if part:
        return side + part
    if n[2:8] == "Finger":
        return f"{side}Hand{FINGER[n[8]]}{int(n[9:] or 0) + 1}"
    return None


def animal_name(n):
    n = strip(n)
    return {"L UpperArm": "leg_fl", "R UpperArm": "leg_fr", "L Thigh": "leg_bl", "R Thigh": "leg_br", "Tail": "tail", "Pelvis": "body",
            "Neck": "head"}.get(n)


rename = person_name if kind == "person" else animal_name
duck = "Duck" in fbx
if duck:                                           # two legs: they swing as the back pair; the small wings stay with the body
    rename = lambda n: None if "UpperArm" in n else animal_name(n)
parent = {b.name: b.parent.name if b.parent else None for b in arm.data.bones}


def owner(n):
    while n and not rename(n):
        n = parent[n]
    return n


target = {}
root = next(n for n, p in parent.items() if p is None)
for n in parent:
    o = owner(n)
    if kind == "animal" and any(s in n for s in ("Clavicle",)) or (duck and any(s in n for s in ("UpperArm", "Forearm", "Hand", "Finger"))):
        o = root                                   # shoulders and wings hang on the neck in this skeleton: give them to the trunk
    target[n] = o or root
for n, o in target.items():
    if o == n or n not in mesh.vertex_groups:
        continue
    a, b = mesh.vertex_groups[n], mesh.vertex_groups.get(o) or mesh.vertex_groups.new(name=o)
    for v in mesh.data.vertices:
        w = next((g.weight for g in v.groups if g.group == a.index), 0)
        if w > 0:
            b.add([v.index], w, "ADD")
    mesh.vertex_groups.remove(a)

only(arm)
bpy.ops.object.mode_set(mode="EDIT")
E = arm.data.edit_bones
for b in E:
    b.use_connect = False
name = lambda n: next((x for x in E if strip(x.name) == n), None)
if kind == "person":                               # Biped hangs the thighs on the spine and the collar bones on the neck
    for s in "LR":
        name(f"{s} Thigh").parent = name("Pelvis")
        name(f"{s} Clavicle").parent = name("Spine2")
    for b in [b for b in E if not rename(b.name)]:
        E.remove(b)
else:
    for b in [b for b in E if target[b.name] != b.name]:
        E.remove(b)
    for b in E:                                    # axes of every joint = axes of the model
        h = b.head.copy()
        b.tail = h + Vector((0, 0, 0.1))
        b.align_roll(Vector((0, -1, 0)))
        if b.name != root:
            b.parent = E[root]
bpy.ops.object.mode_set(mode="OBJECT")
for b in list(arm.data.bones):
    b.name = rename(b.name)                        # renames the vertex groups too

# ---- materials: colour, relief (person) and cut-out hair cards ----
tex = {os.path.basename(f).lower(): f for f in glob.glob(src + "/Textures/*.png")}


def load(key, size, data=False):
    f = next((v for k, v in tex.items() if k.endswith(key)), None)
    if not f:
        return None
    im = bpy.data.images.load(f)
    if im.size[0] > size:
        im.scale(size, size)
    if data:
        im.colorspace_settings.name = "Non-Color"
    im.pack()
    return im


for m in mesh.data.materials:
    part = m.name.split("_")[-1].split(".")[0]
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out, p = nt.nodes.new("ShaderNodeOutputMaterial"), nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(p.outputs[0], out.inputs[0])
    p.inputs["Roughness"].default_value = {"head": 0.62 if not player else 0.75, "opacity": 0.7 if not player else 1.0}.get(part, 0.85)
    p.inputs["Specular IOR Level"].default_value = 0.35 if not player else {"head": 0.18, "opacity": 0.0}.get(part, 0.2)
    c = nt.nodes.new("ShaderNodeTexImage")
    c.image = load(f"{part}_color.png" if kind == "person" else "_color.png", 2048 if player else 1024 if kind == "person" else 512 if not duck else 256)
    nt.links.new(c.outputs[0], p.inputs["Base Color"])
    if part == "opacity":
        nt.links.new(c.outputs[1], p.inputs["Alpha"])
        m.surface_render_method = "DITHERED"
    nm = load(f"{part}_normal.png", 2048 if player and part == "head" else 1024, True) if kind == "person" else None
    if nm:
        t, q = nt.nodes.new("ShaderNodeTexImage"), nt.nodes.new("ShaderNodeNormalMap")
        t.image = nm
        q.inputs[0].default_value = 0.8
        nt.links.new(t.outputs[0], q.inputs[1])
        nt.links.new(q.outputs[0], p.inputs["Normal"])
while len(mesh.data.uv_layers) > 1:
    mesh.data.uv_layers.remove(mesh.data.uv_layers[-1])
mesh.name = "body_mesh"
arm.name = "rig"
print("bones", len(arm.data.bones), "faces", len(mesh.data.polygons), [round(v, 3) for v in mesh.dimensions])
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_animations=False, export_morph=False, export_yup=True, export_apply=False,
                          export_def_bones=False, export_extras=False, export_image_format="AUTO", export_tangents=False,
                          export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7, export_draco_position_quantization=13,
                          export_draco_normal_quantization=9, export_draco_texcoord_quantization=12)
