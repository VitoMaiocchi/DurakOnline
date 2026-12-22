"""Block-out of the Moon camp (ROADMAP step B6): Soviet flag, folding table, seated placeholder cosmonauts.
Build tool only, preview quality: nothing here ships to players.

    blender -b --factory-startup --python tools/space/camp.py -- [far near down] [--players 2 4 8] [--width 960] [--samples 12] [--sun 20]

Writes tools/space/raw/blender/camp/<view>-<players>p[-tall].png (git-ignored).
  far   the sighting through binoculars, 80 m away
  near  the arrival, a few metres from the table
  down  the view during play, straight down; the viewer's own seat is at the bottom of the picture
  figure, cutout  one suit close up; one arrival figure alone on transparency (to weigh it)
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
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=radius, matrix=Matrix.LocRotScale(centre, None, squash))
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
            "white": cloth("white", (0.70, 0.69, 0.64), 0.7, 0.25), "stripe": cloth("stripe", (0.55, 0.11, 0.015), 0.75, 0.15),
            "visor": paint("visor", (0.83, 0.56, 0.14), 0.06, 1.0), "back": paint("back", (0.05, 0.08, 0.20), 0.5),
            "steel": B["metal"](), "red": paint("red", (0.45, 0.02, 0.02), 0.6),
            "top": paint("top", (0.09, 0.11, 0.09), 0.75), "canvas": paint("canvas", (0.12, 0.13, 0.08), 0.95)}


def stool(m):
    for x in (-0.16, 0.16):
        B["tube"]((x, -0.15, 0), (x, 0.15, STOOL_H), 0.012, m["steel"])
        B["tube"]((x, 0.15, 0), (x, -0.15, STOOL_H), 0.012, m["steel"])
    box((0, 0, STOOL_H), (0.38, 0.34, 0.03), m["canvas"])


def stuffed(points, radii, material, wrinkle=0.0018, voxel=0.004, folds=0.09):
    """blender.py's padded shape at the size of a body: a coarser weld and broader folds than for a glove."""
    obj = B["padded"]("part", points, radii, material, wrinkle=wrinkle)
    obj.modifiers["weld"].voxel_size = voxel
    obj.modifiers["wrinkle"].texture.noise_scale = folds
    obj.modifiers["smooth"].iterations = 14            # no ripples from the chain of balls underneath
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


def ring(centre, normal, radius, thickness, material, soft=True):
    """A closed roll round `centre`, lying across `normal`."""
    n = np.array(normal, float) / np.linalg.norm(normal)
    a = np.cross(n, (0, 0, 1) if abs(n[2]) < 0.9 else (1, 0, 0))
    a /= np.linalg.norm(a)
    b = np.cross(n, a)
    points = [tuple(np.array(centre) + radius * (math.cos(t) * a + math.sin(t) * b)) for t in np.linspace(0, 2 * math.pi, 25)]
    if soft:
        stuffed(points, [thickness] * len(points), material, wrinkle=0.004, voxel=0.003, folds=0.022)   # gathered cloth
    else:
        limb(points, thickness, material)


def cosmonaut(m):
    """Seated, facing +Y (towards the table), forearms on it, holding cards. After the Krechet-94 lunar suit
    (references/9-camp/): canvas over a hard torso with the life support in the back, a hood round a gold visor,
    gathered rolls at the shoulders, orange stripes, a chest control box, white gloves and overshoes.
    No flags, badges or lettering: the Settings switch for the emblem could not reach them."""
    stool(m)
    hip, head = STOOL_H + 0.12, np.array((0.0, 0.035, 1.34))
    stuffed([(0, -0.02, hip), (0, -0.01, 0.76), (0, 0.02, 0.98), (0, 0.02, 1.10)], [0.165, 0.16, 0.20, 0.165], m["suit"])
    soft_box((0, -0.215, 0.98), (0.44, 0.22, 0.74), m["suit"], 0.085)                      # the back pack
    for side in (-1, 1):
        knee, ankle = (0.145 * side, 0.36, hip - 0.01), (0.16 * side, 0.43, 0.15)
        stuffed([(0.09 * side, -0.02, hip - 0.01), knee], [0.125, 0.093], m["suit"])
        stuffed([knee, ankle], [0.093, 0.078], m["suit"])
        ring(ankle, (0, 0.1, -1), 0.062, 0.022, m["suit"])
        stuffed([(0.16 * side, 0.42, 0.08), (0.165 * side, 0.54, 0.062)], [0.078, 0.062], m["white"], 0.0015)   # overshoe
        for chain in ([(0.212, -0.02, hip - 0.01), (0.238, 0.34, hip - 0.01)],      # on the outer face of the leg
                      [(0.238, 0.36, hip - 0.03), (0.236, 0.43, 0.17)]):
            stuffed([(x * side, y, z) for x, y, z in chain], [0.013, 0.013], m["stripe"], 0.0004, 0.002)
        shoulder, elbow = (0.235 * side, 0.015, 1.07), (0.335 * side, 0.12, 0.83)
        wrist = (0.155 * side, 0.34, TABLE_H + 0.075)
        stuffed([shoulder, elbow], [0.092, 0.078], m["suit"])
        stuffed([elbow, wrist], [0.078, 0.060], m["suit"])
        ring((0.215 * side, 0.015, 1.055), (side, 0.1, -0.35), 0.108, 0.030, m["suit"])
        ring(wrist, (-0.6 * side, 0.75, 0.05), 0.040, 0.020, m["pack"])                    # ribbed cuff
        for chain in ([(0.325, 0.015, 1.07), (0.411, 0.12, 0.83)],                 # and of the arm
                      [(0.391, 0.167, 0.832), (0.200, 0.378, 0.778)]):
            stuffed([(x * side, y, z) for x, y, z in chain], [0.013, 0.012], m["stripe"], 0.0004, 0.002)
        palm = np.array((0.11 * side, 0.385, TABLE_H + 0.085))
        stuffed([wrist, tuple(palm)], [0.042, 0.042], m["white"], 0.0012, 0.002, 0.02)
        for k in range(4):                                                                 # fingers, curled inwards
            base = palm + (-0.012 * side, 0.01, 0.032 - 0.022 * k)
            stuffed([tuple(base), tuple(base + (-0.028 * side, 0.026, 0)), tuple(base + (-0.058 * side, 0.012, 0))],
                    [0.012, 0.0115, 0.011], m["white"], 0.0004, 0.0018, 0.012)
        stuffed([tuple(palm + (-0.008 * side, -0.012, 0.028)), tuple(palm + (-0.062 * side, -0.014, 0.052))],
                [0.015, 0.013], m["white"], 0.0004, 0.0018, 0.012)
    for k, turn in enumerate((-0.42, -0.21, 0.0, 0.21, 0.42)):                             # a fan of cards, backs out
        card = box((0, 0, 0.045), (0.056, 0.0012, 0.086), m["back"])
        card.matrix_world = Matrix.Translation((0.0, 0.40 + 0.002 * k, TABLE_H + 0.09)) @ Matrix.Rotation(turn, 4, "Y") @ card.matrix_world

    hood = tuple(head)
    ball(hood, 0.175, m["suit"])
    stuffed([(0, -0.06, 1.20), tuple(head + (0, -0.05, 0.02))], [0.15, 0.155], m["suit"])   # the hood runs into the pack
    ball(tuple(head + (0, 0.055, -0.004)), 0.142, m["visor"])
    ring(tuple(head + (0, 0.123, -0.004)), (0, 1, 0), 0.125, 0.011, m["white"], soft=False)
    ring(tuple(head + (0, 0.045, -0.155)), (0, 0.25, 1), 0.13, 0.024, m["suit"])              # neck roll

    soft_box((0, 0.245, 0.965), (0.20, 0.085, 0.15), m["pack"], 0.014, tilt=-0.12)          # chest control box
    for k in range(7):
        soft_box((-0.072 + 0.024 * k, 0.262, 1.045), (0.017, 0.035, 0.012), m["white"], 0.003, tilt=-0.12)
    B["tube"]((0.02, 0.185, 0.815), (0.02, 0.215, 0.815), 0.062, m["steel"], capped=True)     # valve on the belly
    B["tube"]((-0.04, 0.222, 0.83), (0.085, 0.222, 0.80), 0.009, m["steel"], capped=True)
    ball((-0.04, 0.222, 0.83), 0.017, m["white"])
    ring((0, -0.01, 0.70), (0, 0.15, 1), 0.162, 0.016, m["pack"])                            # waist seam


def table(m, length, width):
    box((0, 0, TABLE_H), (length, width, 0.03), m["top"])
    for side in (-1, 1):
        box((0, side * width / 2, TABLE_H), (length + 0.02, 0.02, 0.045), m["steel"])
        box((side * length / 2, 0, TABLE_H), (0.02, width + 0.02, 0.045), m["steel"])
    for x in (-length / 2 + 0.1, length / 2 - 0.1):
        B["tube"]((x, -width / 2 + 0.05, 0), (x, width / 2 - 0.05, TABLE_H), 0.016, m["steel"])
        B["tube"]((x, width / 2 - 0.05, 0), (x, -width / 2 + 0.05, TABLE_H), 0.016, m["steel"])
    # a deck waiting on the table
    box((0.0, 0.05, TABLE_H + 0.03), (0.063, 0.088, 0.025), B["paint_material"]("card", (0.7, 0.68, 0.62), 0.6))


def seats(players, tall):
    """Where the others sit, as the game's round table places them (app.js, roundTable): me at the bottom, the next
    ones to my right and up, pushed towards a rectangle. Returns (x, y) for every seat but mine."""
    rx, ry = RING[tall]
    out = lambda v: math.copysign(abs(v) ** 0.45, v) if abs(v) > 1e-9 else 0.0
    angles = [math.radians(90 - i * 360 / players) for i in range(1, players)]
    return [(rx * out(math.cos(a)), -ry * out(math.sin(a))) for a in angles]


# The arrival looks level, so its seats are not the game's ring: an open horseshoe behind the table, every figure
# facing the newcomer and none hidden. (x, y) from the table's middle; which of the seven are used for 1..7 others
HORSESHOE = [(-2.05, -0.42), (-1.50, 0.28), (-0.80, 0.66), (0.0, 0.78), (0.80, 0.66), (1.50, 0.28), (2.05, -0.42)]
USED = {1: [3], 2: [2, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [0, 1, 2, 4, 5, 6], 7: list(range(7))}


def arrival_camp(ground, m, cx, cy, players):
    z = ground.height(math.hypot(cx, cy), math.atan2(cx, cy))
    length = 3.6 if {0, 6} & set(USED[players - 1]) else 2.9      # reaching the end seats when they are taken
    placed(lambda: table(m, length, 0.82), cx, cy, z, 0.0)
    for slot in USED[players - 1]:
        x, y = HORSESHOE[slot]
        # facing the table's middle line, turned a little towards the viewer
        placed(lambda: cosmonaut(m), cx + x, cy + y, z, math.atan2(x * 0.55, -(y + 0.9)) )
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
        ground = B["Ground"](rings=600, spokes=700)
    ground.add(B["regolith"]())
    B["add_rocks"](ground)
    B["add_sun_and_sky"]()
    m = materials()
    eye = ground.height(0.7, 0) + B["EYE"]
    cx, cy = {"far": (0.0, FAR), "near": (0.0, 4.6), "down": (0.0, 0.0), "figure": (0.0, 2.35)}[view]
    if view == "near" and not tall:
        arrival_camp(ground, m, cx, cy, players)
    elif view == "figure":          # one suit close up, three quarters from the front
        placed(lambda: cosmonaut(m), cx, cy, ground.height(cy, 0), math.radians(145))
    else:
        camp(ground, m, cx, cy, players, tall)
    if view == "figure":
        B["add_camera"](1.35, fov=62.0, pitch=-16.0)
        return
    if view != "down":
        flag = B["soviet_flag"](*B["grid_points"](1200, 600), True)
        fx, fy = (0.5, cy + 2.4) if tall else (1.6, cy + 0.9)
        B["add_flag"](ground, flag, fx, fy, height=2.6)
    if view == "down":
        base = ground.height(0.05, 0)
        B["add_camera"](base + TABLE_H + 3.2, fov=66.0 if tall else 62.0, pitch=-90.0)
    else:
        B["add_camera"](eye, fov=FAR_FOV if view == "far" else (78.0 if tall else 68.0),
                        pitch=-math.degrees(math.atan2(eye - (ground.height(math.hypot(cx, cy), 0) + 1.1), cy)) - (4 if view == "near" else 0))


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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("views", nargs="*", default=["far", "near", "down"])
    parser.add_argument("--players", type=int, nargs="+", default=[4], choices=range(2, 9))
    parser.add_argument("--width", type=int, default=960, help="the longer side, pixels")
    parser.add_argument("--samples", type=int, default=12)
    parser.add_argument("--sun", type=float, default=B["SUN_ELEVATION"], help="degrees; the landing uses the default")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    (B["OUT"] / "camp").mkdir(parents=True, exist_ok=True)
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
