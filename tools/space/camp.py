"""Block-out of the Moon camp (ROADMAP step B6): Soviet flag, folding table, seated placeholder cosmonauts.
Build tool only, preview quality: nothing here ships to players.

    blender -b --factory-startup --python tools/space/camp.py -- [far near down] [--players 2 4 8] [--width 960] [--samples 12] [--sun 20]

Writes tools/space/raw/blender/camp/<view>-<players>p[-tall].png (git-ignored).
  far   the sighting through binoculars, 80 m away
  near  the arrival, a few metres from the table
  down  the view during play, straight down; the viewer's own seat is at the bottom of the picture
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
    return {"suit": paint("suit", (0.55, 0.53, 0.47), 0.85), "pack": paint("pack", (0.45, 0.44, 0.40), 0.7),
            "visor": paint("visor", (0.75, 0.48, 0.10), 0.08, 1.0), "boot": paint("boot", (0.10, 0.10, 0.10), 0.7),
            "red": paint("red", (0.45, 0.02, 0.02), 0.6), "steel": B["metal"](),
            "top": paint("top", (0.09, 0.11, 0.09), 0.75), "canvas": paint("canvas", (0.12, 0.13, 0.08), 0.95)}


def stool(m):
    for x in (-0.16, 0.16):
        B["tube"]((x, -0.15, 0), (x, 0.15, STOOL_H), 0.012, m["steel"])
        B["tube"]((x, 0.15, 0), (x, -0.15, STOOL_H), 0.012, m["steel"])
    box((0, 0, STOOL_H), (0.38, 0.34, 0.03), m["canvas"])


def cosmonaut(m):
    """Seated, facing +Y (towards the table), forearms on it. A placeholder for proportions only."""
    stool(m)
    hip, chest = STOOL_H + 0.12, STOOL_H + 0.47
    ball((0, 0, hip), 0.19, m["suit"], (1.05, 0.95, 0.8))
    limb([(0, 0, hip), (0, 0.04, chest)], 0.20, m["suit"])
    box((0, -0.24, chest), (0.38, 0.19, 0.55), m["pack"])                  # life-support backpack
    ball((0, 0.06, chest + 0.34), 0.17, m["suit"])
    ball((0, 0.115, chest + 0.345), 0.135, m["visor"])
    box((0, 0.245, chest), (0.11, 0.03, 0.08), m["red"])                   # chest panel
    for side in (-1, 1):
        limb([(0.11 * side, 0.02, hip - 0.04), (0.14 * side, 0.34, hip - 0.02), (0.14 * side, 0.40, 0.10)], 0.09, m["suit"])
        ball((0.14 * side, 0.45, 0.07), 0.09, m["boot"], (1, 1.4, 0.75))
        hand = (0.09 * side, 0.40, TABLE_H + 0.05)
        limb([(0.24 * side, 0.03, chest + 0.10), (0.27 * side, 0.18, TABLE_H + 0.06), hand], 0.072, m["suit"])
        ball(hand, 0.07, m["pack"])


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
    cx, cy = {"far": (0.0, FAR), "near": (0.0, 4.6), "down": (0.0, 0.0)}[view]
    camp(ground, m, cx, cy, players, tall)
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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("views", nargs="*", default=["far", "near", "down"])
    parser.add_argument("--players", type=int, nargs="+", default=[4], choices=range(2, 9))
    parser.add_argument("--width", type=int, default=960, help="the longer side, pixels")
    parser.add_argument("--samples", type=int, default=12)
    parser.add_argument("--sun", type=float, default=B["SUN_ELEVATION"], help="degrees; the landing uses the default")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    B["SUN_ELEVATION"] = args.sun
    high = "" if args.sun == 20 else f"-sun{args.sun:.0f}"
    (B["OUT"] / "camp").mkdir(parents=True, exist_ok=True)
    for view in args.views:
        for players in args.players:
            for tall in (False, True):
                scene(view, players, tall)
                B["render"](f"camp/{view}-{players}p{high}{'-tall' if tall else ''}", args.width, args.samples, tall=tall)


main()
