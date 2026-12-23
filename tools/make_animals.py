"""Blender step of build_actors.py: the rabbit, modelled from smooth blended volumes.

blender -b --factory-startup -P tools/make_animals.py -- <output folder>
Parts that move are separate nodes with their origin at the joint: leg_fl, leg_fr, leg_bl, leg_br, head, tail, body.
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector, noise

OUT = sys.argv[sys.argv.index("--") + 1]
srgb = lambda h: [((int(h[i:i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 for i in (1, 3, 5)]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def ellipsoid(c, r, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=1)
    o = bpy.context.object
    o.matrix_world = Matrix.Translation(c) @ Matrix.Rotation(rot[2], 4, "Z") @ Matrix.Rotation(rot[1], 4, "Y") @ Matrix.Rotation(rot[0], 4, "X") @ Matrix.Diagonal((*r, 1))
    return o


def tube(points):
    """Capsule chain: points = [(x, y, z, radius), ...]"""
    out = []
    for (*a, ra), (*b, rb) in zip(points, points[1:]):
        a, b = Vector(a), Vector(b)
        n = max(2, int((b - a).length / max(0.35 * min(ra, rb), 0.004)))
        for k in range(n + 1):
            t = k / n
            r = ra + (rb - ra) * t
            out.append(ellipsoid(a.lerp(b, t), (r, r, r)))
    return out


def part(name, objs, pivot, colour, voxel, faces, smooth=6, hard=()):
    """Blend the volumes into one skin, colour its vertices, add hard details (eyes, beak, hooves) and set the joint."""
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for kind, kw in (("REMESH", dict(mode="VOXEL", voxel_size=voxel)), ("SMOOTH", dict(factor=0.6, iterations=smooth)), ("DECIMATE", dict())):
        m = o.modifiers.new(kind, kind)
        for k, v in kw.items():
            setattr(m, k, v)
        if kind == "DECIMATE":
            m.ratio = min(1, faces / max(1, 2 * len(o.data.polygons)))
        bpy.ops.object.modifier_apply(modifier=kind)
    paint(o, colour)
    for h, c in hard:
        bpy.context.view_layer.objects.active = h
        h.select_set(True)
        bpy.ops.object.select_all(action="DESELECT")
        h.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        paint(h, lambda p, n, c=c: c)
    bpy.ops.object.select_all(action="DESELECT")
    for h, _ in hard:
        h.select_set(True)
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    if hard:
        bpy.ops.object.join()
    bpy.ops.object.shade_smooth()
    o.data.transform(Matrix.Translation(-Vector(pivot)))
    o.location = pivot
    o.name = o.data.name = name
    return o


def paint(o, colour):
    a = o.data.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    for v, d in zip(o.data.vertices, a.data):
        c = colour(v.co, v.normal)
        c = srgb(c) if isinstance(c, str) else c
        shade = 0.9 + 0.13 * v.normal.z + 0.10 * noise.noise(v.co * 55) + 0.05 * noise.noise(v.co * 17)
        d.color = (*[min(1, max(0, x * shade)) for x in c], 1)


def mix(a, b, t):
    t = min(1, max(0, t))
    return [x * (1 - t) + y * t for x, y in zip(srgb(a), srgb(b))]


def step(x, a, b):
    t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def mirror(f):
    return f(1), f(-1)


def eye(x, y, z, r, iris="#2a1a10"):
    return [(ellipsoid((s * x, y, z), (r, r, r)), iris) for s in (1, -1)] + [(ellipsoid((s * (x + r * 0.72), y - r * 0.35, z + r * 0.45), (r * 0.25,) * 3), "#ffffff") for s in (1, -1)]


def save(name):
    m = bpy.data.materials.new("coat")
    m.use_nodes = True
    p = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    p.inputs["Roughness"].default_value = 0.85
    c = m.node_tree.nodes.new("ShaderNodeVertexColor")
    c.layer_name = "Col"
    m.node_tree.links.new(c.outputs[0], p.inputs["Base Color"])
    for o in bpy.data.objects:
        o.data.materials.clear()
        o.data.materials.append(m)
        o.data.polygons.foreach_set("material_index", np.zeros(len(o.data.polygons), np.int32))
    print(name, "triangles", sum(len(p.vertices) - 2 for o in bpy.data.objects for p in o.data.polygons))
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name + ".glb"), export_format="GLB", export_yup=True, export_animations=False, export_apply=False,
                              export_texcoords=False, export_vertex_color="ACTIVE", export_draco_mesh_compression_enable=False)      # Draco spoils vertex colours in the viewer


# All animals face -Y (glTF +z after export), z up, metres.
def rabbit():
    reset()
    fur, pale, ear = "#a98a68", "#efe6d6", "#d9a79a"
    coat = lambda p, n: mix(fur, pale, step(-n.z, 0.35, 0.95) if p.z < 0.12 else 0)
    part("body", [ellipsoid((0, 0.07, 0.125), (0.082, 0.115, 0.105)), ellipsoid((0, -0.03, 0.115), (0.066, 0.10, 0.082)), ellipsoid((0, -0.10, 0.13), (0.05, 0.05, 0.06)),
                  *[ellipsoid((s * 0.062, 0.085, 0.085), (0.035, 0.07, 0.068)) for s in (1, -1)]], (0, 0, 0.1), coat, 0.009, 2600)
    ears = [q for s in (1, -1) for q in [ellipsoid((s * 0.026, -0.105, 0.315), (0.019, 0.010, 0.075), (-0.25, s * 0.14, 0))]]
    part("head", [ellipsoid((0, -0.145, 0.2), (0.046, 0.062, 0.05)), ellipsoid((0, -0.19, 0.185), (0.030, 0.034, 0.030)), ellipsoid((0, -0.115, 0.17), (0.04, 0.045, 0.05)), *ears], (0, -0.105, 0.17),
         lambda p, n: mix(fur, ear, step(-n.y, 0.6, 0.95) if p.z > 0.27 else 0) if p.z > 0.255 else mix(fur, pale, max(step(-n.z, 0.2, 0.8), step(-p.y, 0.2, 0.222) * 0.7)), 0.0065, 2200, 4,
         eye(0.0405, -0.165, 0.213, 0.0095) + [(ellipsoid((0, -0.2225, 0.194), (0.008, 0.006, 0.006)), "#c98a86")])
    for s, n in ((-1, "l"), (1, "r")):                                             # animal's left is +x when it faces -y
        x = -s
        part("leg_f" + n, tube([(x * 0.036, -0.07, 0.09, 0.02), (x * 0.036, -0.082, 0.02, 0.014), (x * 0.036, -0.10, 0.013, 0.014)]), (x * 0.036, -0.07, 0.09), coat, 0.006, 500, 3)
        part("leg_b" + n, tube([(x * 0.062, 0.10, 0.07, 0.03), (x * 0.064, 0.06, 0.018, 0.018), (x * 0.064, -0.02, 0.015, 0.016)]), (x * 0.062, 0.10, 0.07), coat, 0.006, 600, 3)
    part("tail", [ellipsoid((0, 0.195, 0.125), (0.027, 0.026, 0.03))], (0, 0.175, 0.12), lambda p, n: pale, 0.006, 300, 2)
    save("rabbit")


for f in (rabbit,):
    f()
