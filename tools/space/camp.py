"""Block-out of the Moon camp (ROADMAP step B6): Soviet flag, folding table, seated placeholder cosmonauts.
Build tool only, preview quality: nothing here ships to players.

    blender -b --factory-startup --python tools/space/camp.py -- [far near down] [--players 2 4 8] [--width 960] [--samples 12] [--sun 20]

Writes tools/space/raw/blender/camp/<view>-<players>p[-tall].png (git-ignored).
  far   the sighting through binoculars, 80 m away
  near  the arrival, a few metres from the table
  down  the view during play, straight down; the viewer's own seat is at the bottom of the picture
  figure, cutout  one suit close up; one arrival figure alone on transparency (to weigh it)
  layers  the arrival view taken apart into the pictures the page stacks (build.py arrival makes the served ones)
  play  the game screen's backdrop: only the ground, straight down, square, under the higher sun (build.py camp makes
        the served pictures from it); the game draws its own table on top
Ground, sun, flag and render settings come from blender.py. Its last line (the call of main) is left out when loading.
"""
import argparse
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix

HERE = Path(__file__).resolve().parent
B = {"__file__": str(HERE / "blender.py"), "__name__": "blender_shots"}
_source = (HERE / "blender.py").read_text(encoding="utf-8").rstrip()
assert _source.endswith("\nmain()"), "blender.py no longer ends with main()"
exec(compile(_source[:-len("main()")], B["__file__"], "exec"), B)

FAR = 80.0              # metres to the camp in the binoculars
FAR_FOV = 8.0           # degrees across the picture's longer side: about 8x glasses
TABLE_H = 0.70
RING = {False: (1.34, 0.82), True: (0.74, 1.34)}     # where the stools stand: half widths, landscape and tall phone
STOOL_H = 0.45
PLAY_SUN = 57.0         # degrees: the higher sun of the play view (DECISIONS.md 2026-12-22)
PLAY_HEIGHT = 4.0       # camera above the ground; with PLAY_FOV the picture shows about 5 m
PLAY_FOV = 64.0


def mesh_object(name, bm, material, smooth=False):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(material)
    if smooth:
        mesh.polygons.foreach_set("use_smooth", np.ones(len(mesh.polygons), bool))
    return B["new_object"](name, mesh)


def box(centre, size, material):
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.LocRotScale(centre, None, size))
    return mesh_object("box", bm, material)


def ball(centre, radius, material, squash=(1, 1, 1)):
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=5, radius=radius, matrix=Matrix.LocRotScale(centre, None, squash))
    return mesh_object("ball", bm, material, smooth=True)


def limb(points, radius, material):
    for a, b in zip(points, points[1:]):
        B["tube"](a, b, radius, material)
    for p in points:
        ball(p, radius, material)


def placed(build, x, y, z, yaw):
    """Build something at the origin, then turn it by `yaw` (radians) and move it to (x, y, z)."""
    before = set(bpy.context.scene.collection.objects)
    build()
    bpy.context.view_layer.update()
    move = Matrix.Translation((x, y, z)) @ Matrix.Rotation(yaw, 4, "Z")
    for obj in set(bpy.context.scene.collection.objects) - before:
        obj.matrix_world = move @ obj.matrix_world


def materials():
    paint = B["paint_material"]

    def cloth(name, colour, roughness, dust):
        return B["crinkled"](B["cloth_material"](name, colour, roughness=roughness, dust=dust), 0.0012)

    return {"suit": cloth("suit", (0.46, 0.39, 0.27), 0.82, 0.3), "pack": cloth("pack", (0.30, 0.27, 0.21), 0.8, 0.3),
            "white": cloth("white", (0.70, 0.69, 0.64), 0.7, 0.25),
            "visor": paint("visor", (0.83, 0.56, 0.14), 0.06, 1.0), "back": paint("back", (0.05, 0.08, 0.20), 0.5),
            "face": paint("face", (0.75, 0.74, 0.68), 0.5), "steel": paint("steel", (0.45, 0.45, 0.47), 0.55, 1.0), "red": paint("red", (0.45, 0.02, 0.02), 0.6),
            "top": paint("top", (0.09, 0.11, 0.09), 0.75), "canvas": paint("canvas", (0.12, 0.13, 0.08), 0.95)}


def stool(m):
    for x in (-0.16, 0.16):
        B["tube"]((x, -0.15, 0), (x, 0.15, STOOL_H), 0.012, m["steel"])
        B["tube"]((x, 0.15, 0), (x, -0.15, STOOL_H), 0.012, m["steel"])
    box((0, 0, STOOL_H), (0.38, 0.34, 0.03), m["canvas"])


def stuffed(points, radii, material, wrinkle=0.0018, voxel=0.004, folds=0.09, more=(), spacing=0.12, detail=4):
    """blender.py's padded shape at the size of a body: a coarser weld and broader folds than for a glove, and balls
    close enough together that no ripples show."""
    obj = B["padded"]("part", points, radii, material, wrinkle=wrinkle, more=more, spacing=spacing, detail=detail)
    obj.modifiers["weld"].voxel_size = voxel
    obj.modifiers["wrinkle"].texture.noise_scale = folds
    obj.modifiers["smooth"].iterations = 14
    return obj


def soft_box(centre, size, material, bevel, tilt=0.0):
    """A box with rounded edges, tipped `tilt` radians about X."""
    obj = box((0, 0, 0), size, material)
    for v in obj.data.vertices:                       # the size is in the mesh, so the bevel is the same all round
        v.co = obj.matrix_world @ v.co
    obj.matrix_world = Matrix.Translation(centre) @ Matrix.Rotation(tilt, 4, "X")
    mod = obj.modifiers.new("round", "BEVEL")
    mod.width, mod.segments = bevel, 6
    obj.data.polygons.foreach_set("use_smooth", np.ones(len(obj.data.polygons), bool))
    return obj


def cord(points, radius, material, closed=True, gather=0.0):
    """A smooth round cord through `points`; `gather` makes it swell and pinch, as cloth on elastic does."""
    curve = bpy.data.curves.new("cord", "CURVE")
    curve.dimensions, curve.bevel_depth, curve.bevel_resolution, curve.use_fill_caps = "3D", radius, 8, True
    line = curve.splines.new("POLY")
    line.points.add(len(points) - 1)
    for i, (point, xyz) in enumerate(zip(line.points, points)):
        point.co, point.radius = (*xyz, 1.0), 1.0 + gather * (-1) ** i
    line.use_cyclic_u = closed
    curve.materials.append(material)
    return B["new_object"]("cord", curve)


def around(centre, normal, radius, count=48):
    """Points of a circle round `centre`, lying across `normal`."""
    n = np.array(normal, float) / np.linalg.norm(normal)
    a = np.cross(n, (0, 0, 1) if abs(n[2]) < 0.9 else (1, 0, 0))
    a /= np.linalg.norm(a)
    b = np.cross(n, a)
    return [tuple(np.array(centre) + radius * (math.cos(t) * a + math.sin(t) * b))
            for t in np.linspace(0, 2 * math.pi, count, endpoint=False)]


def rounded(points, radii, cut=0.4, steps=10):
    """A three-point limb with its joint rounded off, so that "outwards" turns smoothly round the elbow or knee."""
    a, b, c = (np.array((*p, r)) for p, r in zip(points, radii))
    into, out = b + cut * (a - b), b + cut * (c - b)
    bend = [(1 - t) ** 2 * into + 2 * t * (1 - t) * b + t ** 2 * out for t in np.linspace(0, 1, steps)]
    path = [a, *bend, c]
    return [p[:3] for p in path], [p[3] for p in path]


def stripes(obj, chains, material, colour):
    """Flat tape on the outer face of the limbs, painted on the suit's own surface, so it follows every fold. Each
    point of the surface gets its distance inside the tape's edge (metres); the shader cuts at zero, so the edge stays
    clean whatever the mesh. `chains`: (points, radii, side), side -1 or 1 for the direction that is outwards."""
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    obj.modifiers.clear()
    obj.data = mesh
    at = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", at)
    at = at.reshape(-1, 3)
    inside = np.full(len(at), -0.01, np.float32)
    for points, radii, side in chains:
        # The limb bends in one plane; the tape lies on the face of the limb that looks out of that plane, and its width
        # is measured within the plane, so it runs round the joint without a break.
        a, b, c = (np.array(p) for p in points)
        n = np.cross(b - a, c - b)
        n *= math.copysign(1.0, n[0] * side) / np.linalg.norm(n)
        path, thick = rounded(points, radii)
        flat = at - np.outer((at - a) @ n, n)                            # every point, dropped onto the plane
        nearest, along, size, travelled = np.full(len(at), np.inf), np.zeros(len(at)), np.zeros(len(at)), 0.0
        for k in range(len(path) - 1):
            p, q = (v - ((v - a) @ n) * n for v in (np.array(path[k]), np.array(path[k + 1])))
            step = np.linalg.norm(q - p)
            t = np.clip((flat - p) @ (q - p) / step ** 2, 0, 1)
            d = np.linalg.norm(flat - (p + t[:, None] * (q - p)), axis=1)
            closer = d < nearest
            nearest = np.where(closer, d, nearest)
            along = np.where(closer, travelled + t * step, along)
            size = np.where(closer, thick[k] + (thick[k + 1] - thick[k]) * t, size)
            travelled += step
        height = (at - a) @ n
        value = np.minimum(0.014 - nearest, travelled - 0.1 * np.linalg.norm(c - b) - along)      # stops short of the cuff
        on = (height > 0.5 * size) & (height < 1.5 * size)
        inside = np.where(on, np.maximum(inside, np.clip(value, -0.01, 0.01)), inside)
    mesh.attributes.new("tape", "FLOAT", "POINT").data.foreach_set("value", inside)

    mat = material.copy()
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    base = nodes["Principled BSDF"].inputs["Base Color"]
    value = nodes.new("ShaderNodeAttribute")
    value.attribute_name = "tape"
    cut = nodes.new("ShaderNodeMapRange")
    cut.inputs["From Min"].default_value, cut.inputs["From Max"].default_value = -0.0008, 0.0008
    link(value.outputs["Fac"], cut.inputs["Value"])
    mix = nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    link(cut.outputs["Result"], mix.inputs[0])
    link(base.links[0].from_socket, mix.inputs[6])
    mix.inputs[7].default_value = (*colour, 1)
    link(mix.outputs[2], base)
    mesh.materials[0] = mat


def helmet(m, head):
    """A draped hood with a real opening, a wide gold dome in it, a thin white rim, a cloth brim above."""
    import bmesh
    hood, visor = np.array((0.180, 0.175, 0.188)), np.array((0.160, 0.140, 0.150))
    across, up, drop = 0.150, 0.134, -0.008                                  # half axes of the opening
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=160, v_segments=120, radius=1.0)
    for v in bm.verts:
        v.co.x, v.co.y, v.co.z = np.array(v.co) * hood
    gone = [v for v in bm.verts if v.co.y > 0 and (v.co.x / across) ** 2 + ((v.co.z - drop) / up) ** 2 < 1]
    bmesh.ops.delete(bm, geom=gone, context="VERTS")
    bmesh.ops.translate(bm, verts=bm.verts, vec=head.tolist())
    shell = mesh_object("hood", bm, m["suit"], smooth=True)
    shell.modifiers.new("cloth", "SOLIDIFY").thickness = 0.010
    ball(tuple(head + (0, 0.048, drop)), 1.0, m["visor"], squash=tuple(visor))

    def edge(t, lift=0.0, grow=1.0):
        x, z = across * grow * math.cos(t), drop + up * grow * math.sin(t)
        y = hood[1] * math.sqrt(max(0.0, 1 - (x / hood[0]) ** 2 - (z / hood[2]) ** 2))
        return tuple(head + (x, y + lift, z))

    turn = np.linspace(0, 2 * math.pi, 128, endpoint=False)
    cord([edge(t, 0.010) for t in turn], 0.0065, m["white"])
    brim = np.linspace(-0.12 * math.pi, 1.12 * math.pi, 80)
    cord([edge(t, 0.012, 1.075) for t in brim], 0.016, m["suit"], closed=False)
    for t in (1.25 * math.pi, 1.75 * math.pi):
        soft_box(edge(t, 0.012, 1.05), (0.030, 0.012, 0.022), m["white"], 0.004)


def glove(m, wrist, palm, fingers, thumb):
    """A palm on a wrist, four fingers and a thumb, each a chain of points."""
    stuffed([tuple(wrist), tuple(palm)], [0.043, 0.040], m["white"], 0.001, 0.002, 0.02, spacing=0.2)
    for chain in fingers:
        stuffed([tuple(c) for c in chain], [0.012, 0.0115, 0.0105], m["white"], 0.0004, 0.0018, 0.012, spacing=0.2)
    stuffed([tuple(c) for c in thumb], [0.017, 0.0135, 0.012], m["white"], 0.0004, 0.0018, 0.012, spacing=0.2)


def cosmonaut(m, lean=0.0, turn=(0.0, 0.0), lay=0.0, mirror=False):
    """Seated, facing +Y (towards the table): one hand holds the cards, the other rests on the table, or lays a card
    down (`lay`, 0 to 1 of the way). `lean` tips the upper body forward (degrees), `turn` moves the helmet (yaw, nod; degrees); `mirror`
    puts the cards in the other hand. After the
    Krechet-94 lunar suit (references/9-camp/): canvas over a hard torso with the life support in the back, a hood round
    a wide gold visor, orange stripes, a chest control box, white gloves and overshoes. The body is one welded surface.
    No flags, badges or lettering: the Settings switch for the emblem could not reach them."""
    before = set(bpy.context.scene.collection.objects)
    stool(m)
    hip = STOOL_H + 0.12
    tip = math.radians(lean)

    def bend(point):
        """A point of the upper body, tipped forward about the hips."""
        x, y, z = point
        h = z - hip
        return (x, y * math.cos(tip) + h * math.sin(tip), hip - y * math.sin(tip) + h * math.cos(tip))

    head = np.array(bend((0.0, 0.035, 1.34)))
    torso = ([bend(p) for p in [(0, -0.02, hip), (0, -0.01, 0.76), (0, 0.02, 0.98), (0, 0.01, 1.08), (0, -0.02, 1.20)]],
             [0.165, 0.16, 0.20, 0.165, 0.125])
    yoke = ([bend(p) for p in [(-0.215, 0.01, 1.06), (-0.11, 0.015, 1.11), (0, 0.015, 1.115), (0.11, 0.015, 1.11),
                               (0.215, 0.01, 1.06)]],
            [0.095, 0.11, 0.12, 0.11, 0.095])
    legs, arms, wrists = [], [], {}
    for side in (-1, 1):
        legs.append(([(0.09 * side, -0.02, hip - 0.01), (0.145 * side, 0.36, hip - 0.01), (0.16 * side, 0.43, 0.15)],
                     [0.125, 0.093, 0.078], side))
        wrists[side] = np.array((0.155 * side, 0.33, TABLE_H + (0.095 if side < 0 else 0.062)))
        elbow = (0.335 * side, 0.12 + 0.006 * lean, 0.83)
        if side > 0:                                                # reaching forward, a little above the table
            t = float(lay)
            wrists[side] = (1 - t) * wrists[side] + t * np.array((0.27, 0.42, TABLE_H + 0.10))
            elbow = tuple((1 - t) * np.array(elbow) + t * np.array((0.38, 0.17 + 0.006 * lean, 0.86)))
        arms.append(([bend((0.235 * side, 0.015, 1.06)), elbow, tuple(wrists[side])],
                     [0.092, 0.078, 0.058], side))
    body = stuffed(*torso, m["suit"], voxel=0.0035, more=[yoke, *[c[:2] for c in legs + arms]])
    stripes(body, legs + arms, m["suit"], (0.55, 0.11, 0.015))
    soft_box(bend((0, -0.215, 0.98)), (0.44, 0.22, 0.74), m["suit"], 0.085, tilt=-tip)     # the back pack

    for side in (-1, 1):
        ankle = legs[0 if side < 0 else 1][0][2]
        cord(around(ankle, (0, 0.1, -1), 0.070), 0.018, m["suit"], gather=0.1)
        stuffed([(0.16 * side, 0.42, 0.08), (0.165 * side, 0.54, 0.062)], [0.078, 0.062], m["white"], 0.0015)   # overshoe
        shoulder, elbow = np.array(arms[0 if side < 0 else 1][0][0]), np.array(arms[0 if side < 0 else 1][0][1])
        along = (elbow - shoulder) / np.linalg.norm(elbow - shoulder)
        cord(around(shoulder + 0.095 * along, along, 0.083, 64), 0.009, m["suit"], gather=0.12)    # armhole edge
        forearm = wrists[side] - elbow
        forearm /= np.linalg.norm(forearm)
        cord(around(wrists[side] + 0.040 * forearm, forearm, 0.046), 0.014, m["pack"], gather=0.1)     # ribbed cuff

    # left hand: fingers behind the fan, the thumb across its near face
    palm = np.array((-0.098, 0.372, TABLE_H + 0.103))
    fingers = []
    for k in range(4):
        z = TABLE_H + 0.128 - 0.022 * k
        fingers.append([(-0.092, 0.385, z), (-0.068, 0.415, z), (-0.035, 0.412 - 0.002 * k, z)])
    glove(m, wrists[-1], palm, fingers, [palm + (0.004, -0.008, 0.012), (-0.060, 0.372, TABLE_H + 0.130),
                                          (-0.030, 0.378, TABLE_H + 0.140)])
    # right hand: flat on the table, or in the air laying a card
    still = set(bpy.context.scene.collection.objects)
    palm = np.array((0.125, 0.385, TABLE_H + 0.050))
    fingers = []
    for k in range(4):
        x, reach = 0.092 + 0.022 * k, (0.0, 0.006, 0.002, -0.012)[k]
        fingers.append([(x, 0.40, TABLE_H + 0.052), (x - 0.008, 0.437 + reach, TABLE_H + 0.040),
                        (x - 0.016, 0.468 + reach, TABLE_H + 0.031)])
    rest = np.array((0.155, 0.33, TABLE_H + 0.062))      # built where a resting hand is, moved afterwards if laying
    glove(m, rest, palm, fingers, [palm + (-0.022, -0.010, 0.0), (0.072, 0.405, TABLE_H + 0.040),
                                         (0.055, 0.430, TABLE_H + 0.031)])
    if lay:
        lift = wrists[1] - rest
        bpy.context.view_layer.update()
        for obj in set(bpy.context.scene.collection.objects) - still:
            obj.matrix_world = Matrix.Translation(lift) @ obj.matrix_world
        card = box((0, 0, 0), (0.078, 0.112, 0.0012), m["face"])
        card.matrix_world = (Matrix.Translation(palm + lift + (-0.020, 0.115, -0.030))
                             @ Matrix.Rotation(-0.75, 4, "X") @ card.matrix_world)
        tilted = Matrix.Translation(card.matrix_world.translation) @ Matrix.Rotation(-0.75, 4, "X")
        pip = box((0, 0, 0), (0.028, 0.028, 0.0006), m["red"])
        pip.matrix_world = (tilted @ Matrix.Translation((0, 0, 0.0012)) @ Matrix.Rotation(math.pi / 4, 4, "Z")
                            @ pip.matrix_world)
    for k, fan in enumerate((-0.30, -0.08, 0.14, 0.36, 0.58)):                   # a fan of cards, backs outwards
        hold = Matrix.Translation((-0.052, 0.388 + 0.0022 * k, TABLE_H + 0.098)) @ Matrix.Rotation(fan, 4, "Y")
        for size, depth, material in (((0.076, 0.0010, 0.112), 0.0, m["face"]), ((0.065, 0.0006, 0.101), 0.0008, m["back"])):
            card = box((0, 0, 0), size, material)
            card.matrix_world = hold @ Matrix.Translation((0, depth, 0.050)) @ card.matrix_world

    bpy.context.view_layer.update()
    worn = set(bpy.context.scene.collection.objects)
    helmet(m, head)
    bpy.context.view_layer.update()
    yaw, nod = (math.radians(a) for a in turn)
    look = (Matrix.Translation(head) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Rotation(-nod - 0.4 * tip, 4, "X")
            @ Matrix.Translation(-head))
    for obj in set(bpy.context.scene.collection.objects) - worn:
        obj.matrix_world = look @ obj.matrix_world

    soft_box(bend((0, 0.245, 0.965)), (0.20, 0.085, 0.15), m["pack"], 0.014, tilt=-0.12 - tip)    # chest control box
    for k in range(7):
        soft_box(bend((-0.072 + 0.024 * k, 0.262, 1.045)), (0.017, 0.035, 0.012), m["white"], 0.003, tilt=-0.12 - tip)
    B["tube"](bend((0.02, 0.150, 0.815)), bend((0.02, 0.190, 0.815)), 0.055, m["pack"], capped=True)    # belly valve
    cord(around(bend((0.02, 0.178, 0.815)), (0, 1, 0), 0.062), 0.012, m["suit"], gather=0.08)
    B["tube"](bend((-0.035, 0.196, 0.828)), bend((0.080, 0.196, 0.802)), 0.008, m["steel"], capped=True)
    ball(bend((-0.035, 0.196, 0.828)), 0.015, m["white"])
    if mirror:
        bpy.context.view_layer.update()
        for obj in set(bpy.context.scene.collection.objects) - before:
            obj.matrix_world = Matrix.Scale(-1, 4, (1, 0, 0)) @ obj.matrix_world


def card(m, x, y, turn, face=True, lift=0.0, suit="red"):
    """One card lying on the table: a face with its pip, or the back."""
    z = TABLE_H + 0.024 + lift
    hold = Matrix.Translation((x, y, z)) @ Matrix.Rotation(turn, 4, "Z")
    layers = [((0.090, 0.128, 0.0016), (0, 0, 0), 0.0, m["face"])]
    if face:
        layers += [((0.024, 0.024, 0.0006), (0, 0, 0.0012), math.pi / 4, m[suit]),
                   ((0.012, 0.012, 0.0006), (-0.029, 0.047, 0.0012), math.pi / 4, m[suit])]
    else:
        layers += [((0.077, 0.115, 0.0006), (0, 0, 0.0012), 0.0, m["back"])]
    for size, at, spin, material in layers:
        obj = box((0, 0, 0), size, material)
        obj.matrix_world = hold @ Matrix.Translation(at) @ Matrix.Rotation(spin, 4, "Z") @ obj.matrix_world


def table(m, length, width, legs=None):
    """A folding camp table: a thick top in an aluminium frame on two trestles joined by a rail, with a game on it."""
    box((0, 0, TABLE_H), (length, width, 0.045), m["top"])
    for side in (-1, 1):
        box((0, side * width / 2, TABLE_H - 0.012), (length + 0.03, 0.03, 0.075), m["steel"])
        box((side * length / 2, 0, TABLE_H - 0.012), (0.03, width + 0.03, 0.075), m["steel"])
    reach = legs or length / 2 - 0.1
    for x in (-reach, reach):
        B["tube"]((x, -width / 2 + 0.07, 0), (x, width / 2 - 0.07, TABLE_H), 0.028, m["steel"])
        B["tube"]((x, width / 2 - 0.07, 0), (x, -width / 2 + 0.07, TABLE_H), 0.028, m["steel"])
    B["tube"]((-reach, 0, TABLE_H / 2), (reach, 0, TABLE_H / 2), 0.016, m["steel"])

    card(m, 0.50, -0.02, math.pi / 2 + 0.05, suit="red", lift=0.002)                   # the trump, under the deck
    for k in range(9):                                                                 # the deck
        card(m, 0.56, -0.02, 0.03 * math.sin(2.3 * k), face=False, lift=0.006 + 0.004 * k)
    for k, (x, turn) in enumerate(((-0.34, 0.10), (-0.17, -0.07), (0.02, 0.05))):     # attacks, two of them beaten
        card(m, x, -0.08, turn, suit=("red", "back", "red")[k])
        if k < 2:
            card(m, x + 0.035, -0.11, turn - 0.35, lift=0.004, suit=("back", "red")[k])


def seats(players, tall):
    """Where the others sit, as the game's round table places them (app.js, roundTable): me at the bottom, the next
    ones to my right and up, pushed towards a rectangle. Returns (x, y) for every seat but mine."""
    rx, ry = RING[tall]
    out = lambda v: math.copysign(abs(v) ** 0.45, v) if abs(v) > 1e-9 else 0.0
    angles = [math.radians(90 - i * 360 / players) for i in range(1, players)]
    return [(rx * out(math.cos(a)), -ry * out(math.sin(a))) for a in angles]


# The arrival looks level, so its seats are not the game's ring: an open horseshoe behind the table, every figure
# facing the newcomer and none hidden. (x, y) from the table's middle; which of the seven are used for 1..7 others
HORSESHOE = [(-2.2, -0.42), (-1.72, 0.70), (-0.86, 0.70), (0.0, 0.70), (0.86, 0.70), (1.72, 0.70), (2.2, -0.42)]
USED = {1: [3], 2: [2, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [0, 1, 2, 4, 5, 6], 7: list(range(7))}


# for each of the seven seats: a little off its place (x, y in m, yaw in radians), and how its figure sits
POSES = [(0.0, 0.02, 0.05, dict(lean=4, turn=(-34, 0))),
         (-0.03, -0.02, -0.07, dict(lean=9, turn=(20, 12), mirror=True)),
         (0.02, 0.03, 0.06, dict(lean=1, turn=(-38, -6))),
         (0.0, -0.03, 0.0, dict(lean=11, turn=(6, 4), lay=True)),
         (-0.02, 0.02, -0.08, dict(lean=3, turn=(40, 4))),
         (0.03, -0.01, 0.09, dict(lean=8, turn=(-16, 14), mirror=True)),
         (0.0, 0.0, -0.04, dict(lean=6, turn=(30, -4)))]


def arrival_camp(ground, m, cx, cy, players):
    z = ground.height(math.hypot(cx, cy), math.atan2(cx, cy))
    used = set(USED[players - 1])
    length = 3.9 if used & {0, 6} else 3.6 if used & {1, 5} else 2.9      # as long as the seats taken need
    placed(lambda: table(m, length, 0.95, legs=1.11), cx, cy, z, 0.0)     # the legs stand between two seats
    for slot in USED[players - 1]:
        x, y = HORSESHOE[slot]
        dx, dy, dyaw, pose = POSES[slot]
        x, y = x + dx, y + dy
        # facing the table's middle line, turned a little towards the viewer
        placed(lambda: cosmonaut(m, **pose), cx + x, cy + y, z, math.atan2(x * 0.55, -(y + 0.9)) + dyaw)
    placed(lambda: stool(m), cx, cy - 0.85, z, 0.0)                        # mine, empty


def camp(ground, m, cx, cy, players, tall):
    """The whole camp round (cx, cy)."""
    z = ground.height(math.hypot(cx, cy), math.atan2(cx, cy))
    length, width = (0.82, 1.72) if tall else (1.82, 0.82)
    placed(lambda: table(m, length, width), cx, cy, z, 0.0)
    rx, ry = RING[tall]
    for x, y in seats(players, tall):
        # face the table straight on from the side the seat is on, turned a little towards the middle
        aim = (-x, 0) if abs(x / rx) > abs(y / ry) else (0, -y)
        aim = (aim[0] * 2 - x, aim[1] * 2 - y)
        placed(lambda: cosmonaut(m), cx + x, cy + y, z, math.atan2(-aim[0], aim[1]))
    placed(lambda: stool(m), cx, cy - ry, z, 0.0)                          # mine, empty


def scene(view, players, tall):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    B["rng"] = np.random.default_rng(17)                                    # the same ground in every picture
    if view == "down":
        ground = B["Ground"](r_min=0.05, r_max=60.0, half_angle=180.0, rings=420, spokes=720)
    else:
        ground = B["Ground"](rings=1100, spokes=1000)
    if view == "near":
        footprints(ground, 4.6)
    under = ground.add(B["regolith"]())
    B["add_rocks"](ground)
    B["add_sun_and_sky"]()
    if view != "down":
        under.data.polygons.foreach_set("use_smooth", np.ones(len(under.data.polygons), bool))   # no saw-toothed hills
    m = materials()
    eye = ground.height(0.7, 0) + B["EYE"]
    cx, cy = {"far": (0.0, FAR), "near": (0.0, 4.6), "down": (0.0, 0.0), "figure": (0.0, 2.35)}[view]
    if view == "near" and not tall:
        arrival_camp(ground, m, cx, cy, players)
    elif view == "figure":          # one suit close up, three quarters from the front
        placed(lambda: cosmonaut(m), cx, cy, ground.height(cy, 0), math.radians(145))
    else:
        camp(ground, m, cx, cy, players, tall)
    if view in ("near", "figure"):
        soften(ground, cy)
    if view == "figure":
        B["add_camera"](1.35, fov=62.0, pitch=-16.0)
        return
    if view != "down":
        flag = B["soviet_flag"](*B["grid_points"](1200, 600), True)
        fx, fy = (0.5, cy + 2.4) if tall else (1.85, cy + 3.0)     # landscape: behind, its pole between two helmets
        B["add_flag"](ground, flag, fx, fy, height=2.6 if tall or view != "near" else 2.45)
    if view == "down":
        base = ground.height(0.05, 0)
        B["add_camera"](base + TABLE_H + 3.2, fov=66.0 if tall else 62.0, pitch=-90.0)
    else:
        B["add_camera"](eye, fov=FAR_FOV if view == "far" else (78.0 if tall else 68.0),
                        pitch=-math.degrees(math.atan2(eye - (ground.height(math.hypot(cx, cy), 0) + 1.1), cy)) - (4 if view == "near" else 0))


def footprints(ground, cy):
    """Boot prints and scuffs, pressed into the ground before it is built: round the table, under the seats and along
    the ways the others walked in."""
    rng = np.random.default_rng(5)

    def press(x, y, heading, depth, half=(0.075, 0.165), tread=True):
        dist, angle = math.hypot(x, y), math.atan2(x, y)
        i0, i1 = np.searchsorted(ground.r, [dist - 0.3, dist + 0.3])
        spread = math.asin(min(1.0, 0.3 / dist))
        j0, j1 = np.searchsorted(ground.a, [angle - spread, angle + spread])
        u = (ground.x[i0:i1, j0:j1] - x) * math.cos(heading) - (ground.y[i0:i1, j0:j1] - y) * math.sin(heading)
        v = (ground.x[i0:i1, j0:j1] - x) * math.sin(heading) + (ground.y[i0:i1, j0:j1] - y) * math.cos(heading)
        d = ((u / half[0]) ** 2 + (v / half[1]) ** 2) ** 0.5
        inside = np.clip((1.0 - d) * 4.0, 0, 1)
        ridges = 0.35 * np.sign(np.sin(v * 2 * math.pi / 0.085)) if tread else 0.0
        rim = 0.3 * np.exp(-((d - 1.15) / 0.18) ** 2)
        ground.z[i0:i1, j0:j1] += depth * (rim - inside * (1.0 + ridges))

    def walk(start, end):
        (x0, y0), (x1, y1) = start, end
        length = math.hypot(x1 - x0, y1 - y0)
        heading = math.atan2(x1 - x0, y1 - y0)
        for k in range(int(length / 0.34)):
            t, side = (k + 0.5) * 0.34 / length, 0.13 if k % 2 else -0.13
            press(x0 + (x1 - x0) * t + side * math.cos(heading) + rng.normal(0, 0.03),
                  y0 + (y1 - y0) * t - side * math.sin(heading) + rng.normal(0, 0.03),
                  heading + rng.normal(0, 0.12), 0.022)

    walk((-4.6, 2.6), (-2.5, cy + 0.1))
    walk((-0.5, 1.2), (-2.6, cy - 0.6))
    walk((0.9, 1.3), (0.2, cy - 1.3))
    walk((4.4, 3.0), (2.6, cy - 0.3))
    walk((2.4, 2.4), (3.0, cy + 2.6))
    for x, y in HORSESHOE + [(0.0, -0.85)]:
        for _ in range(9):
            press(x + rng.uniform(-0.32, 0.32), cy + y - rng.uniform(0.0, 0.7), rng.uniform(-math.pi, math.pi), 0.014,
                  tread=bool(rng.uniform() < 0.5))


def soften(ground, cy):
    """The camp's light: a little darker, so lit cloth keeps its texture, and a weak warm light from below and in
    front, standing in for the glow of the ground, so shadow sides do not turn to mud."""
    bpy.context.scene.view_settings.exposure = -0.4
    light = bpy.data.lights.new("bounce", "AREA")
    light.energy, light.size, light.color = 28.0, 3.0, (1.0, 0.93, 0.84)
    lamp = B["new_object"]("bounce", light)
    lamp.location = (0.0, cy - 2.4, ground.height(cy, 0) + 0.12)
    lamp.rotation_euler = (math.radians(115), 0, 0)      # a lamp shines along its -Z: forwards and a little up
    lamp.visible_camera = lamp.visible_glossy = False


# which table an arrival seat is rendered behind: the shortest one it appears with (arrival_camp)
TABLES = {"s": 2.9, "m": 3.6, "l": 3.9}
SEAT_TABLE = ["l", "m", "s", "s", "s", "m", "l"]
# the loops: further pictures of a seat, as changes to its pose. Played there and back: 0, 1, 2, 1, 0
FRAMES = {2: [dict(turn=(-20, -2)), dict(turn=(-2, 2))],                     # a head turns
          3: [dict(lay=0.5, turn=(16, 4)), dict(lay=0.0, turn=(-8, 0))],     # takes the card back, looks round
          4: [dict(lay=0.5), dict(lay=1.0)]}                                 # lays a card


def layers(width, samples, only):
    """The arrival view (landscape) taken apart, so the page can show one cosmonaut per other player: the ground with
    nothing on it, and on transparency the flag in both versions, the table in its three lengths (with my empty stool)
    and every seat's figure, each with the shadows it casts. Ground and table catch the shadows and hide what stands
    behind them, so the layers stack in the order bg, flag, table, seats 1 to 5, seats 0 and 6."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    B["rng"] = np.random.default_rng(17)
    cy = 4.6
    ground = B["Ground"](rings=1100, spokes=1000)
    footprints(ground, cy)
    under = ground.add(B["regolith"]())
    B["add_rocks"](ground)
    B["add_sun_and_sky"]()
    under.data.polygons.foreach_set("use_smooth", np.ones(len(under.data.polygons), bool))
    m = materials()
    soften(ground, cy)
    eye = ground.height(0.7, 0) + B["EYE"]
    B["add_camera"](eye, fov=68.0, pitch=-math.degrees(math.atan2(eye - (ground.height(cy, 0) + 1.1), cy)) - 4)
    objects = bpy.context.scene.collection.objects
    solid = lambda: {o for o in objects if o.type in ("MESH", "CURVE")}
    land = solid()
    z = ground.height(cy, 0)
    image = bpy.context.scene.render.image_settings

    def built(build):
        before = solid()
        build()
        return solid() - before

    def table_of(key):
        return built(lambda: (placed(lambda: table(m, TABLES[key], 0.95, legs=1.11), 0, cy, z, 0.0),
                              placed(lambda: stool(m), 0, cy - 0.85, z, 0.0)))

    def shot(name, catchers, items):
        for obj in solid():
            obj.is_shadow_catcher = obj in catchers
        bpy.context.scene.render.film_transparent = bool(catchers)
        image.color_mode = "RGBA" if catchers else "RGB"
        B["render"](f"camp/arrival/{name}", width, samples)
        for obj in items:
            bpy.data.objects.remove(obj)

    def wanted(name):
        return not only or any(name.startswith(o) for o in only)

    if wanted("bg"):
        shot("bg", set(), [])
    for name, emblem in (("flag-emblem", True), ("flag-star", False)):
        if wanted(name):
            flag = B["soviet_flag"](*B["grid_points"](1200, 600), emblem)
            items = built(lambda: B["add_flag"](ground, flag, 1.85, cy + 3.0, height=2.45))
            shot(name, land, items)
    for key in TABLES:
        if wanted(f"table-{key}"):
            items = table_of(key)
            shot(f"table-{key}", land, items)
    for slot, (dx, dy, dyaw, pose) in enumerate(POSES):
        x, y = HORSESHOE[slot][0] + dx, HORSESHOE[slot][1] + dy
        for frame, change in enumerate([{}] + FRAMES.get(slot, [])):
            name = f"seat{slot}-{frame}"
            if wanted(name):
                behind = table_of(SEAT_TABLE[slot])
                items = built(lambda: placed(lambda: cosmonaut(m, **{**pose, **change}), x, cy + y, z,
                                             math.atan2(x * 0.55, -(y + 0.9)) + dyaw))
                shot(name, land | behind, items | behind)


def cutout(width, samples):
    """One end figure of the arrival view alone, on a transparent background with only its shadow: what one cut-out
    picture of B6 weighs."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    B["rng"] = np.random.default_rng(17)
    ground = B["Ground"](rings=600, spokes=700)
    under = ground.add(B["regolith"]())
    under.is_shadow_catcher = True
    B["add_sun_and_sky"]()
    m = materials()
    x, y = HORSESHOE[6]
    cy = 4.6
    placed(lambda: cosmonaut(m), x, cy + y, ground.height(cy, 0), math.atan2(x * 0.55, -(y + 0.9)))
    soften(ground, cy)
    eye = ground.height(0.7, 0) + B["EYE"]
    B["add_camera"](eye, fov=68.0, pitch=-math.degrees(math.atan2(eye - (ground.height(cy, 0) + 1.1), cy)) - 4)
    bpy.context.scene.render.film_transparent = True
    bpy.context.scene.render.image_settings.color_mode = "RGBA"
    B["render"]("camp/cutout", width, samples)


def play_ground(width, samples):
    """Sunlit ground seen from straight above, nothing on it."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    B["rng"] = np.random.default_rng(17)
    B["SUN_ELEVATION"] = PLAY_SUN
    ground = B["Ground"](r_min=0.05, r_max=60.0, half_angle=180.0, rings=900, spokes=1600)
    ground.add(B["regolith"]())
    for _ in range(3):                  # add_rocks' counts are for a third of a circle
        B["add_rocks"](ground)
    B["add_sun_and_sky"]()
    B["add_camera"](ground.height(0.05, 0) + PLAY_HEIGHT, fov=PLAY_FOV, pitch=-90.0)
    B["render"]("camp/play", width, samples, square=True)


# B7, the walk to the camp. The page lays these under its own camera: two ground pictures seen from straight above, in
# the metres of the arrival view (x right, y ahead of where the walk ends), and the hills seen with a narrower lens for
# the binoculars. name: (centre x, centre y, side in metres)
PLATES = {"walk-near": (0.0, 6.0, 14.0), "walk-far": (0.0, -3.5, 33.0)}
HILLS_FOV, HILLS_SIZE = 40.0, (2560, 640)      # level camera: the horizon is the picture's middle row


def walk(width, samples, only):
    def fresh(seed):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        B["rng"] = np.random.default_rng(seed)

    def plate(name):
        x, y, side = PLATES[name]
        cam = bpy.data.cameras.new("cam")
        cam.type, cam.ortho_scale = "ORTHO", side
        obj = B["new_object"]("cam", cam)
        obj.location = (x, y, 60.0)                           # rotation 0: straight down, north up
        bpy.context.scene.camera = obj
        image = bpy.context.scene.render.image_settings      # past the ground's edge there is nothing, not black
        bpy.context.scene.render.film_transparent, image.color_mode = True, "RGBA"
        B["render"](f"camp/walk/{name}", width, samples, square=True)
        bpy.context.scene.render.film_transparent, image.color_mode = False, "RGB"

    def arrival_ground():
        fresh(17)                                             # the arrival picture's own ground, to join up with it
        cy = 4.6
        ground = B["Ground"](rings=1100, spokes=1000)
        footprints(ground, cy)
        under = ground.add(B["regolith"]())
        B["add_rocks"](ground)
        B["add_sun_and_sky"]()
        under.data.polygons.foreach_set("use_smooth", np.ones(len(under.data.polygons), bool))
        soften(ground, cy)
        return ground, cy

    wanted = lambda name: not only or any(name.startswith(o) for o in only)
    if wanted("walk-near") or wanted("hills"):
        ground, cy = arrival_ground()
        eye = ground.height(0.7, 0) + B["EYE"]
        z = ground.height(cy, 0)
        pitch = -math.degrees(math.atan2(eye - (z + 1.1), cy)) - 4     # the arrival camera (layers)
        print(f"ARRIVAL camera: {eye - z:.4f} m above the camp's ground, pitch {pitch:.4f}, fov 68")
        if wanted("walk-near"):
            plate("walk-near")
        if wanted("hills"):
            B["add_camera"](eye, fov=HILLS_FOV, pitch=0.0)
            B["render"]("camp/walk/hills", width, samples, size=HILLS_SIZE)
    if wanted("walk-far"):
        fresh(29)                                             # another seed: no crater twice under your feet
        ground = B["Ground"](r_min=0.05, r_max=80.0, half_angle=180.0, rings=900, spokes=1600)
        under = ground.add(B["regolith"]())
        under.rotation_euler.z = math.pi / 2                  # the fan's seam to the side, not along the way walked
        for _ in range(3):
            B["add_rocks"](ground)
        B["add_sun_and_sky"]()
        bpy.context.scene.view_settings.exposure = -0.4
        plate("walk-far")
    if wanted("binos"):
        fresh(17)
        build = B["build_ground"]

        def unseen(**kwargs):                                 # the ground places the camera and the glasses only
            ground = build(**kwargs)
            for obj in bpy.context.scene.collection.objects:
                if obj.type == "MESH":
                    obj.hide_render = True
            return ground
        B["build_ground"] = unseen
        B["build_binoculars"]()
        B["build_ground"] = build
        bpy.context.scene.render.film_transparent = True
        bpy.context.scene.render.image_settings.color_mode = "RGBA"
        B["render"]("camp/walk/binos", width, samples)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("views", nargs="*", default=["far", "near", "down"])
    parser.add_argument("--players", type=int, nargs="+", default=[4], choices=range(2, 9))
    parser.add_argument("--width", type=int, default=960, help="the longer side, pixels")
    parser.add_argument("--samples", type=int, default=12)
    parser.add_argument("--only", nargs="+", help="layers: only the pictures whose names start so")
    parser.add_argument("--sun", type=float, default=B["SUN_ELEVATION"], help="degrees; the landing uses the default")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    (B["OUT"] / "camp").mkdir(parents=True, exist_ok=True)
    if "walk" in args.views:
        (B["OUT"] / "camp/walk").mkdir(exist_ok=True)
        walk(args.width, args.samples, args.only)
        return
    if "layers" in args.views:
        (B["OUT"] / "camp/arrival").mkdir(exist_ok=True)
        layers(args.width, args.samples, args.only)
        return
    if "cutout" in args.views:
        cutout(args.width, args.samples)
        args.views = [v for v in args.views if v != "cutout"]
    if "play" in args.views:
        play_ground(args.width, args.samples)
        args.views = [v for v in args.views if v != "play"]
    B["SUN_ELEVATION"] = args.sun
    high = "" if args.sun == 20 else f"-sun{args.sun:.0f}"
    for view in args.views:
        for players in args.players:
            for tall in ((True,) if view == "figure" else (False, True)):
                scene(view, players, tall)
                B["render"](f"camp/{view}-{players}p{high}{'-tall' if tall else ''}", args.width, args.samples, tall=tall)


main()
