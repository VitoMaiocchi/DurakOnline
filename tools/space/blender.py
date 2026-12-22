"""Blender scene for the space design (ROADMAP step B3). Build tool only: nothing here ships to players.

    blender -b --factory-startup --python tools/space/blender.py -- ground|hand|binoculars|flag-us|flag-su|flag-su-plain|landing [--width 1280] [--samples 48]

Writes tools/space/raw/blender/<shot>.png (git-ignored). Everything is made here; no downloaded textures or models.
Units are metres. The camera stands at the origin and looks along +Y (north), so the west sun comes from the left.
"""
import argparse
import math
import sys
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parent / "raw" / "blender"
SUN_ELEVATION = 20.0    # degrees above the horizon
SUN_BEHIND = 20.0       # degrees from due west towards the viewer's back
EYE = 1.55              # camera height
MOON_RADIUS = 1737400.0
ALBEDO = 0.13
rng = np.random.default_rng(17)


# --- terrain -----------------------------------------------------------------

def value_noise(x, y, cell, seed):
    """Smooth noise in -1..1 with features about `cell` metres wide."""
    table = np.random.default_rng(seed).uniform(-1, 1, (256, 256))
    u, v = x / cell, y / cell
    i, j = np.floor(u).astype(int), np.floor(v).astype(int)
    fu, fv = u - i, v - j
    fu, fv = fu * fu * (3 - 2 * fu), fv * fv * (3 - 2 * fv)
    i, j = i % 256, j % 256
    i1, j1 = (i + 1) % 256, (j + 1) % 256
    low = table[i, j] * (1 - fu) + table[i1, j] * fu
    high = table[i, j1] * (1 - fu) + table[i1, j1] * fu
    return low * (1 - fv) + high * fv


class Ground:
    """A fan-shaped grid: rings spaced logarithmically, so detail is about one pixel near and far."""

    def __init__(self, r_min=0.7, r_max=4000.0, half_angle=60.0, rings=1100, spokes=1000):
        self.r = np.geomspace(r_min, r_max, rings)
        self.a = np.linspace(-math.radians(half_angle), math.radians(half_angle), spokes)
        if half_angle >= 180:
            self.r[0] = 0.0      # close the hole in the middle: straight-down views look right at it
        rr, aa = np.meshgrid(self.r, self.a, indexing="ij")
        self.x, self.y = rr * np.sin(aa), rr * np.cos(aa)
        self.z = -rr**2 / (2 * MOON_RADIUS)
        for seed, (cell, height) in enumerate([(60, 0.9), (14, 0.22), (3, 0.06), (0.7, 0.018), (0.2, 0.007), (0.06, 0.0025)]):
            fade = np.clip(1.5 - rr / (cell * 250), 0, 1)   # too fine to see far away: would only shimmer
            self.z += height * fade * value_noise(self.x, self.y, cell, seed)
        self.full = half_angle >= 180
        for _ in range(3 if self.full else 1):      # the counts are for a third of a circle
            self._craters()
        if self.full:                               # deeper, larger ones: from above they carry the picture
            for r_small, r_big, count, far in [(0.1, 0.6, 80, 9), (0.5, 3, 60, 40), (2, 10, 45, 160), (8, 45, 40, 700)]:
                for _ in range(count):
                    radius = 1 / rng.uniform(1 / r_big, 1 / r_small)
                    dist = math.sqrt(rng.uniform(25, far**2))     # none right under the viewer's feet
                    if dist > radius * 1.2:
                        self._dent(dist, rng.uniform(-math.pi, math.pi), radius,
                                   radius * (0.04 + 0.2 * rng.uniform() ** 2))
        self._hills()

    def _craters(self):
        for r_small, r_big, count, far in [(0.04, 0.2, 900, 14), (0.2, 1, 600, 60), (1, 5, 350, 300), (5, 40, 160, 1500)]:
            for _ in range(count):
                radius = 1 / rng.uniform(1 / r_big, 1 / r_small)        # many small, few large
                dist = math.sqrt(rng.uniform(self.r[0] ** 2, far**2))
                angle = rng.uniform(self.a[0], self.a[-1])
                self._dent(dist, angle, radius, radius * 0.28 * rng.uniform(0.15, 1) ** 2)    # most are old and shallow

    def _dent(self, dist, angle, radius, depth):
        for turn in (-2 * math.pi, 0, 2 * math.pi) if self.full else (0,):
            self._dent_at(dist, angle + turn, radius, depth)

    def _dent_at(self, dist, angle, radius, depth):
        reach = 2.0 * radius
        i0, i1 = np.searchsorted(self.r, [dist - reach, dist + reach])
        spread = math.pi if dist <= reach else math.asin(reach / dist)
        j0, j1 = np.searchsorted(self.a, [angle - spread, angle + spread])
        if i0 == i1 or j0 == j1:
            return
        cx, cy = dist * math.sin(angle), dist * math.cos(angle)
        d = np.hypot(self.x[i0:i1, j0:j1] - cx, self.y[i0:i1, j0:j1] - cy) / radius
        bowl = np.where(d < 1, d**2 - 1, 0)
        rim = 0.22 * np.exp(-(((d - 1.05) / 0.3) ** 2))
        self.z[i0:i1, j0:j1] += depth * (bowl + rim) * np.clip(2 - d, 0, 1)

    def _hills(self):
        """The valley walls: smooth grey massifs, as round Taurus-Littrow."""
        rough = 14 * value_noise(self.x, self.y, 130, 40) + 5 * value_noise(self.x, self.y, 35, 41)
        for cx, cy, height, width in [(-1150, 1900, 430, 520), (420, 2600, 190, 420), (1700, 2300, 260, 480),
                                      (-200, 3400, 170, 600)]:
            bump = np.exp(-(((self.x - cx) ** 2 + (self.y - cy) ** 2) / width**2) ** 1.3)
            self.z += bump * (height + rough)

    def height(self, dist, angle):
        i = min(np.searchsorted(self.r, dist), len(self.r) - 1)
        j = min(np.searchsorted(self.a, angle), len(self.a) - 1)
        return float(self.z[i, j])

    def add(self, material):
        rings, spokes = self.z.shape
        verts = np.stack([self.x, self.y, self.z], axis=-1).reshape(-1, 3)
        k = np.arange(rings * spokes).reshape(rings, spokes)
        faces = np.stack([k[:-1, :-1], k[:-1, 1:], k[1:, 1:], k[1:, :-1]], axis=-1).reshape(-1, 4)
        return new_object("ground", new_mesh("ground", verts, faces, material))


# --- blender helpers ---------------------------------------------------------

def new_mesh(name, verts, faces, material):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(np.asarray(verts).tolist(), [], np.asarray(faces).tolist())
    mesh.materials.append(material)
    mesh.update()
    return mesh


def new_object(name, mesh):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def regolith(name="regolith", albedo=ALBEDO):
    """Grey dust: blotches of lighter and darker soil, and a grain too fine for the mesh (bump)."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    bsdf = nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 1.0
    bsdf.inputs["Specular IOR Level"].default_value = 0.0
    pos = nodes.new("ShaderNodeNewGeometry").outputs["Position"]

    def noise(scale, detail):
        n = nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        link(pos, n.inputs["Vector"])
        return n.outputs["Fac"]

    ramp = nodes.new("ShaderNodeMapRange")
    ramp.inputs["From Min"].default_value, ramp.inputs["From Max"].default_value = 0.3, 0.7
    ramp.inputs["To Min"].default_value, ramp.inputs["To Max"].default_value = albedo * 0.75, albedo * 1.25
    link(noise(0.45, 9), ramp.inputs["Value"])
    link(ramp.outputs["Result"], bsdf.inputs["Base Color"])

    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.012
    bump.inputs["Strength"].default_value = 1.0
    link(noise(35, 4), bump.inputs["Height"])
    link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


# --- scene parts -------------------------------------------------------------

def rock_mesh(name, material):
    """A lumpy, angular stone about 1 m across."""
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=0.5)
    cuts = rng.normal(size=(9, 3))
    cuts /= np.linalg.norm(cuts, axis=1)[:, None]
    limits = rng.uniform(0.25, 0.45, len(cuts))
    for v in bm.verts:
        p = np.array(v.co)
        for n, limit in zip(cuts, limits):          # flat broken faces
            over = p @ n - limit
            if over > 0:
                p -= n * over
        v.co = p * (1 + rng.uniform(-0.09, 0.09))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(material)
    return mesh


def add_rocks(ground):
    material = regolith("rock", ALBEDO * 1.35)
    meshes = [rock_mesh(f"rock{i}", material) for i in range(8)]
    for low, high, count, far in [(0.012, 0.05, 5000, 14), (0.04, 0.14, 1400, 60), (0.12, 0.45, 260, 200),
                                  (0.5, 1.8, 40, 600)]:
        for _ in range(count):
            size = 1 / rng.uniform(1 / high, 1 / low)
            dist = math.sqrt(rng.uniform(0.9**2, far**2))
            angle = rng.uniform(ground.a[0], ground.a[-1])
            obj = new_object("r", meshes[rng.integers(len(meshes))])
            obj.location = (dist * math.sin(angle), dist * math.cos(angle), ground.height(dist, angle) + size * 0.12)
            obj.scale = size * rng.uniform(0.7, 1.3, 3) * (1, 1, 0.75)
            obj.rotation_euler = (rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4), rng.uniform(0, 2 * math.pi))


def add_sun_and_sky():
    light = bpy.data.lights.new("sun", "SUN")
    light.energy = 11.0
    light.color = (1.0, 0.97, 0.93)
    light.angle = math.radians(0.53)        # the Sun's size: hard shadows
    sun = new_object("sun", light)
    # a sun lamp shines along its -Z: tilt it from straight down, then turn it to come from the west
    sun.rotation_euler = (0, math.radians(SUN_ELEVATION - 90), math.radians(SUN_BEHIND))
    world = bpy.data.worlds.new("space")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0, 0, 0, 1)


def add_camera(z, fov=70.0, pitch=-9.0):
    cam = bpy.data.cameras.new("cam")
    cam.angle = math.radians(fov)
    cam.clip_end = 10000
    obj = new_object("cam", cam)
    obj.location = (0, 0, z)
    obj.rotation_euler = (math.radians(90 + pitch), 0, 0)
    bpy.context.scene.camera = obj


# --- flags -------------------------------------------------------------------

def grid_points(width, height):
    """Pixel centres as (x, y) in units of the flag's height, y downwards."""
    y, x = np.mgrid[0:height, 0:width]
    return (x + 0.5) / height, (y + 0.5) / height


def star(x, y, cx, cy, radius):
    """Mask of an upright five-pointed star."""
    angle = np.arctan2(x - cx, cy - y) % (2 * math.pi / 5)
    angle = np.minimum(angle, 2 * math.pi / 5 - angle)          # fold onto half a point
    r = np.hypot(x - cx, y - cy)
    px, py = r * np.cos(angle), r * np.sin(angle)
    tip, inner = radius, radius * 0.382
    ix, iy = inner * math.cos(math.pi / 5), inner * math.sin(math.pi / 5)
    return (ix - tip) * py - iy * (px - tip) >= 0


def bar(x, y, start, end, half_width):
    """Mask of a thick straight line with square ends."""
    dx, dy = end[0] - start[0], end[1] - start[1]
    length = math.hypot(dx, dy)
    along = ((x - start[0]) * dx + (y - start[1]) * dy) / length
    across = ((x - start[0]) * dy - (y - start[1]) * dx) / length
    return (along >= 0) & (along <= length) & (np.abs(across) <= half_width)


def paint(img, mask, rgb):
    img[mask] = np.array(rgb) / 255


def us_flag(x, y):
    img = np.empty(x.shape + (3,))
    stripe = np.minimum((y * 13).astype(int), 12)
    paint(img, stripe % 2 == 0, (178, 34, 52))
    paint(img, stripe % 2 == 1, (236, 236, 232))
    paint(img, (x < 0.76) & (y < 7 / 13), (45, 50, 100))
    for row in range(9):
        for col in range(6 if row % 2 == 0 else 5):
            cx = (2 * col + 1 + row % 2) * 0.76 / 12
            paint(img, star(x, y, cx, (row + 1) * 7 / 130, 0.0308), (236, 236, 232))
    return img


def soviet_flag(x, y, emblem):
    red, gold = (190, 20, 24), (255, 205, 40)
    img = np.empty(x.shape + (3,))
    paint(img, x >= 0, red)
    cx = 0.33
    if not emblem:                                  # D9, switch on: the gold star alone
        paint(img, star(x, y, cx, 0.3, 0.15), gold)
        return img
    paint(img, star(x, y, cx, 0.13, 0.085), gold)
    paint(img, star(x, y, cx, 0.13, 0.055), red)
    # sickle: a crescent opening to the upper left, with a handle at the lower left
    blade = (np.hypot(x - cx, y - 0.40) < 0.17) & (np.hypot(x - cx + 0.035, y - 0.375) > 0.150)
    blade &= ~((x < cx) & (y < 0.40))
    paint(img, blade, gold)
    paint(img, bar(x, y, (cx - 0.07, 0.535), (cx - 0.15, 0.605), 0.022), gold)
    paint(img, bar(x, y, (cx - 0.10, 0.515), (cx - 0.04, 0.575), 0.012), gold)
    # hammer: handle to the lower right, head across its upper end
    paint(img, bar(x, y, (cx - 0.07, 0.34), (cx + 0.14, 0.575), 0.020), gold)
    paint(img, bar(x, y, (cx - 0.125, 0.375), (cx - 0.035, 0.29), 0.038), gold)
    return img


def flag_material(name, pixels):
    """Matt cloth with the picture on it; `pixels` is (rows, columns, 3), top row first, sRGB."""
    rows, cols = pixels.shape[:2]
    image = bpy.data.images.new(name, cols, rows, alpha=True)
    rgba = np.ones((rows, cols, 4), np.float32)
    rgba[..., :3] = pixels[::-1]                    # Blender stores the bottom row first
    image.pixels.foreach_set(rgba.ravel())
    image.pack()
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    bsdf = nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.75
    bsdf.inputs["Specular IOR Level"].default_value = 0.2
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    link(tex.outputs["Color"], bsdf.inputs["Base Color"])
    link(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 0.08     # stands in for light through the thin nylon
    return mat


def metal(name="metal"):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.55, 0.55, 0.56, 1)
    bsdf.inputs["Metallic"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 0.35
    return mat


def tube(start, end, radius, material, capped=False):
    start, end = np.array(start, float), np.array(end, float)
    axis = end - start
    length = np.linalg.norm(axis)
    axis /= length
    side = np.cross(axis, (0, 0, 1) if abs(axis[2]) < 0.9 else (1, 0, 0))
    side /= np.linalg.norm(side)
    other = np.cross(axis, side)
    n = 48
    ring = [radius * (math.cos(t) * side + math.sin(t) * other) for t in np.linspace(0, 2 * math.pi, n, endpoint=False)]
    verts = [start + r for r in ring] + [end + r for r in ring]
    faces = [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)]
    mesh = new_mesh("tube", verts, faces, material)
    if capped:
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.holes_fill(bm, edges=bm.edges)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
    return new_object("tube", mesh)


def add_flag(ground, pixels, x, y, height=2.05):
    """The Apollo kind: a pole, a crossbar along the top, and nylon still creased from being folded."""
    aspect = pixels.shape[1] / pixels.shape[0]
    hoist = 0.9
    fly = hoist * aspect
    base = ground.height(math.hypot(x, y), math.atan2(x, y))
    top = base + height
    steel = metal()
    tube((x, y, base - 0.1), (x, y, top + 0.03), 0.016, steel)
    tube((x, y, top), (x + fly + 0.02, y, top), 0.011, steel)

    cols, rows = 240, 140
    u, v = np.meshgrid(np.linspace(0, 1, cols), np.linspace(0, 1, rows))    # along the bar, downwards
    hang = v ** 0.7                                                         # the top is held straight by the bar
    ripple = (0.030 * np.sin(2 * math.pi * (3.2 * u + 0.25 * v)) + 0.008 * np.sin(2 * math.pi * (7.3 * u - 0.6 * v) + 1.3))

    def folds(t, count):                                                    # sharp ridges, up and down in turn
        return 2 * np.abs((t * count / 2 + 0.25) % 1 - 0.5) - 0.5

    crease = 0.008 * folds(u, 9) + 0.006 * folds(v, 5) + 0.0015 * value_noise(u * fly, v * hoist, 0.09, 60)
    px = x + 0.02 + u * fly * (1 - 0.035 * hang) + 0.02 * hang * np.sin(5 * u)
    py = y + ripple * (0.25 + 0.75 * hang) + crease
    pz = top - 0.012 - v * hoist - 0.03 * u**2 * v + 0.012 * hang * np.sin(2 * math.pi * 3.2 * u)
    verts = np.stack([px, py, pz], axis=-1).reshape(-1, 3)
    k = np.arange(rows * cols).reshape(rows, cols)
    faces = np.stack([k[:-1, :-1], k[1:, :-1], k[1:, 1:], k[:-1, 1:]], axis=-1).reshape(-1, 4)
    mesh = new_mesh("cloth", verts, faces, flag_material("flag", pixels))
    uv = mesh.uv_layers.new()
    corners = faces.ravel()
    uvs = np.stack([u.ravel()[corners], 1 - v.ravel()[corners]], axis=-1)
    uv.data.foreach_set("uv", uvs.astype(np.float32).ravel())
    mesh.polygons.foreach_set("use_smooth", np.ones(len(faces), bool))
    new_object("cloth", mesh)


# --- gloved hand -------------------------------------------------------------

def cloth_material(name, colour, roughness=0.85, dust=0.35):
    """Woven suit fabric, smudged grey with moon dust."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    bsdf = nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Specular IOR Level"].default_value = 0.25
    pos = nodes.new("ShaderNodeTexCoord").outputs["Object"]

    def noise(scale, detail):
        n = nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        link(pos, n.inputs["Vector"])
        return n.outputs["Fac"]

    smudge = nodes.new("ShaderNodeMapRange")
    smudge.inputs["From Min"].default_value, smudge.inputs["From Max"].default_value = 0.45, 0.68
    smudge.inputs["To Max"].default_value = dust
    link(noise(28, 8), smudge.inputs["Value"])
    mix = nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs[6].default_value = (*colour, 1)
    mix.inputs[7].default_value = (0.09, 0.085, 0.08, 1)
    link(smudge.outputs["Result"], mix.inputs[0])
    link(mix.outputs[2], bsdf.inputs["Base Color"])

    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.0007
    link(noise(900, 2), bump.inputs["Height"])
    link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def padded(name, points, radii, material, wrinkle=0.003, more=()):
    """One smooth stuffed shape along a chain of points, its thickness given at each point. Further (points, radii)
    chains in `more` are welded into the same surface.
    """
    import bmesh
    from mathutils import Matrix
    bm = bmesh.new()
    for chain, sizes in [(points, radii), *more]:
        chain = np.array(chain, float)
        for i in range(len(chain) - 1):
            steps = max(2, int(np.linalg.norm(chain[i + 1] - chain[i]) / (min(sizes[i], sizes[i + 1]) * 0.25)))
            for t in np.linspace(0, 1, steps):
                centre = chain[i] * (1 - t) + chain[i + 1] * t
                bmesh.ops.create_icosphere(bm, subdivisions=2, radius=sizes[i] * (1 - t) + sizes[i + 1] * t,
                                           matrix=Matrix.Translation(centre.tolist()))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(material)
    obj = new_object(name, mesh)
    remesh = obj.modifiers.new("weld", "REMESH")
    remesh.mode, remesh.voxel_size, remesh.use_smooth_shade = "VOXEL", 0.002, True
    smooth = obj.modifiers.new("smooth", "SMOOTH")
    smooth.iterations, smooth.factor = 3, 0.5
    texture = bpy.data.textures.new(name, "CLOUDS")
    texture.noise_scale = 0.028
    displace = obj.modifiers.new("wrinkle", "DISPLACE")
    displace.texture, displace.strength, displace.mid_level = texture, wrinkle * 2, 0.5
    displace.texture_coords = "GLOBAL"
    return obj


def crinkled(mat, depth):
    """Adds the creases of a stiff woven layer on top of the fine weave."""
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    bsdf = nodes["Principled BSDF"]
    pos = nodes.new("ShaderNodeTexCoord").outputs["Object"]
    creases = nodes.new("ShaderNodeTexNoise")
    creases.inputs["Scale"].default_value = 130
    creases.inputs["Detail"].default_value = 3
    link(pos, creases.inputs["Vector"])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = depth
    link(creases.outputs["Fac"], bump.inputs["Height"])
    link(bsdf.inputs["Normal"].links[0].from_socket, bump.inputs["Normal"])
    link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def quilted(mat, scale=34, depth=0.0012, seam=0.28):
    """Padded panels with stitched seams, on top of the weave: a layer of brick-shaped panels whose seams are sunk in,
    darker, and stitched (dashes along the seams). Sticks to the object, so it moves with the glove."""
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    bsdf = nodes["Principled BSDF"]
    coord = nodes.new("ShaderNodeTexCoord").outputs["Object"]
    brick = nodes.new("ShaderNodeTexBrick")
    brick.inputs["Color1"].default_value = brick.inputs["Color2"].default_value = (1, 1, 1, 1)
    brick.inputs["Mortar"].default_value = (0, 0, 0, 1)
    brick.inputs["Scale"].default_value = scale
    brick.inputs["Mortar Size"].default_value = 0.02
    brick.inputs["Mortar Smooth"].default_value = 0.35
    brick.inputs["Brick Width"].default_value = 1.7
    brick.inputs["Row Height"].default_value = 0.6
    link(coord, brick.inputs["Vector"])
    panel = nodes.new("ShaderNodeRGBToBW")
    link(brick.outputs["Color"], panel.inputs["Color"])
    dash = nodes.new("ShaderNodeTexWave")
    dash.wave_type, dash.bands_direction = "BANDS", "DIAGONAL"
    dash.inputs["Scale"].default_value = 300
    link(coord, dash.inputs["Vector"])
    # the seam is 1 - panel; the stitches are the seam where the dashes are on
    stitch = nodes.new("ShaderNodeMath")
    stitch.operation = "MULTIPLY"
    inverse = nodes.new("ShaderNodeMath")
    inverse.operation = "SUBTRACT"
    inverse.inputs[0].default_value = 1.0
    link(panel.outputs["Val"], inverse.inputs[1])
    link(inverse.outputs["Value"], stitch.inputs[0])
    link(dash.outputs["Fac"], stitch.inputs[1])
    height = nodes.new("ShaderNodeMath")
    height.operation = "SUBTRACT"
    link(panel.outputs["Val"], height.inputs[0])
    link(stitch.outputs["Value"], height.inputs[1])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = depth
    link(height.outputs["Value"], bump.inputs["Height"])
    old_normal = bsdf.inputs["Normal"].links[0].from_socket
    link(old_normal, bump.inputs["Normal"])
    link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    # darker in the seams
    shade = nodes.new("ShaderNodeMix")
    shade.data_type, shade.blend_type = "RGBA", "MULTIPLY"
    colour = bsdf.inputs["Base Color"].links[0].from_socket
    link(colour, shade.inputs[6])
    shade.inputs[7].default_value = (0.62, 0.6, 0.56, 1)
    link(inverse.outputs["Value"], shade.inputs[0])
    shade.inputs[0].default_value = seam
    link(inverse.outputs["Value"], shade.inputs[0])
    link(shade.outputs[2], bsdf.inputs["Base Color"])
    return mat


def glove_materials(tip_colour=(0.30, 0.37, 0.47), cream=False):
    """Grey woven metal, the white of the gauntlet, pale fingertips; or (cream) the light quilted cloth of the owner's
    reference picture, with fingertips and thumb pad of the same cloth, a little lighter."""
    if cream:
        outer = quilted(crinkled(cloth_material("outer", (0.66, 0.63, 0.57), roughness=0.82, dust=0.2), 0.0016))
        white = quilted(crinkled(cloth_material("gauntlet", (0.68, 0.66, 0.61), roughness=0.85, dust=0.28), 0.0016),
                        scale=14, depth=0.0016)
        tips = cloth_material("thimble", (0.74, 0.72, 0.67), roughness=0.75, dust=0.15)
        return outer, white, tips
    outer = crinkled(cloth_material("outer", (0.30, 0.29, 0.27), roughness=0.5, dust=0.15), 0.0022)
    outer.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 0.55
    white = cloth_material("gauntlet", (0.66, 0.65, 0.61), dust=0.33)
    tips = cloth_material("thimble", tip_colour, roughness=0.7, dust=0.25)
    return outer, white, tips


def band(a, b, at, radius, width, material):
    """A ring round a finger or the gauntlet, the fraction `at` of the way from a to b."""
    axis = (b - a) / np.linalg.norm(b - a)
    centre = a + (b - a) * at
    tube(centre - axis * width / 2, centre + axis * width / 2, radius, material)


def gauntlet(wrist, back, white, ring_colour, shoulder=None):
    """The wide cuff, the anodised wrist ring and the suit's arm; `back` points from the wrist to the elbow. With a
    `shoulder` (a point), the upper arm bends at the elbow towards it, so the arm is joined to a body out of the frame.
    """
    back = np.array(back) / np.linalg.norm(back)
    cuff = [wrist + back * d for d in (-0.005, 0.03, 0.07, 0.11)]
    padded("cuff", cuff, [0.043, 0.060, 0.063, 0.058], white, wrinkle=0.004)
    for d in (0.035, 0.085):                                # the seams
        band(cuff[0], cuff[-1], d / 0.115, 0.0605, 0.004, white)
    ring = paint_material("anodised", ring_colour, 0.35, 1.0)
    start = wrist + back * 0.135
    tube(start, start + back * 0.028, 0.056, ring)
    tube(start + back * 0.028, start + back * 0.04, 0.059, metal())
    if shoulder is None:
        arm = [start + back * (0.05 + d) for d in np.linspace(0, 0.4, 10)]
        padded("arm", arm, [0.06, 0.076, 0.065, 0.08, 0.069, 0.083, 0.073, 0.086, 0.078, 0.087], white, wrinkle=0.008)
        return
    # a suit arm is a stack of soft rings (convolutes): the forearm widens towards the elbow, which bends
    elbow = wrist + back * 0.40
    fore = [start + back * 0.05 + (elbow - start - back * 0.05) * t for t in np.linspace(0, 1, 7)]
    upper = [elbow + (np.array(shoulder, float) - elbow) * t for t in np.linspace(0, 0.55, 5)]   # the rest is out of the frame
    radii = [0.060, 0.066, 0.062, 0.070, 0.066, 0.074, 0.071]
    padded("arm", fore, radii, white, wrinkle=0.003,
           more=[(upper, [0.074, 0.082, 0.078, 0.085, 0.084])])


def add_glove(px, py, pz, shoulder=False):
    """A left glove of an Apollo suit, closed round an upright pole at (px, py), thumb up; pz is the height of the
    forefinger. Four fingers of three padded segments each (rounded tip caps, ringed joints), the thumb on the other
    side of the pole, a quilted back of the hand and a cuff with seams. The same rigid model is moved in every frame.
    """
    outer, white, tips = glove_materials(cream=True)
    seam = cloth_material("seam", (0.55, 0.52, 0.47), roughness=0.9, dust=0.2)

    def around(angle, reach, z):
        a = math.radians(angle + GRIP_TURN)   # 180 = left of the pole, 90 = behind it, -90 = towards the viewer
        return np.array((px + reach * math.cos(a), py + reach * math.sin(a), z))

    # the fingers leave the knuckles on the left, go round the far side and come back out on the right
    fingers = [(218, 0.066), (185, 0.058), (160, 0.052), (128, 0.047), (96, 0.045), (52, 0.046), (8, 0.049), (-22, 0.051)]
    #           knuckle      first joint   .            second joint  .           third joint   tip start    tip end
    knuckles = []
    for i, size in enumerate([1.0, 1.05, 1.0, 0.86]):
        z = pz - i * 0.039
        curl = 1 - 0.05 * i                       # the little finger closes tighter, and each finger is a little apart
        chain = [around(a + 5 * i, r * curl, z - 0.0015 * j) for j, (a, r) in enumerate(fingers)]
        radius = 0.0185 * size
        # three padded segments with waists at the joints (the waist is where the glove bends)
        padded(f"finger{i}a", chain[0:3], [radius * k for k in (1.28, 1.12, 0.92)], outer, wrinkle=0.0007)
        padded(f"finger{i}b", chain[2:5], [radius * k for k in (1.0, 1.08, 0.9)], outer, wrinkle=0.0007)
        padded(f"finger{i}c", chain[4:7], [radius * k for k in (0.98, 1.06, 1.02)], outer, wrinkle=0.0007)
        padded(f"tip{i}", chain[6:8], [radius * 1.06, radius * 0.96], tips, wrinkle=0.0002)   # the reinforced cap
        for at, (j, k) in ((0.5, (0, 1)), (0.55, (2, 3)), (0.5, (4, 5))):                       # ringed joints
            band(chain[j], chain[k], at, radius * 1.05, 0.0042, seam)
        band(chain[6], chain[7], 0.0, radius * 1.04, 0.003, seam)                              # where the cap starts
        knuckles.append(chain[0])

    thumb = [around(a, r, pz + dz) for a, r, dz in [(238, 0.072, -0.034), (258, 0.054, 0.014), (282, 0.046, 0.040),
                                                    (308, 0.047, 0.054)]]
    padded("thumb", thumb[:3], [0.039, 0.030, 0.026], outer, wrinkle=0.001)
    padded("thumbtip", thumb[2:], [0.027, 0.0235], tips, wrinkle=0.0002)
    band(thumb[1], thumb[2], 0.5, 0.0295, 0.004, seam)

    wrist = around(219, 0.141, pz - 0.092)
    for i, knuckle in enumerate(knuckles):
        padded(f"palm{i}", [wrist, knuckle], [0.053, 0.031], outer, wrinkle=0.0012)
    padded("heel", [wrist, thumb[0], thumb[1]], [0.052, 0.040, 0.029], outer, wrinkle=0.0012)

    # the shoulder is half a metre from the wrist, down-left of the viewer's head: a first-person arm
    gauntlet(wrist, (-0.55, -0.73, -0.40), white, (0.35, 0.02, 0.015),     # the left wrist ring was red
             shoulder=wrist + np.array(GLOVE_SHOULDER) if shoulder else None)


# --- binoculars --------------------------------------------------------------

def paint_material(name, colour, roughness, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*colour, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def add_binoculars(centre):
    """Field glasses seen from behind: eyepieces towards the viewer, the wide lenses away."""
    body = paint_material("leather", (0.025, 0.025, 0.028), 0.5)
    nodes, link = body.node_tree.nodes, body.node_tree.links.new
    grain, bump = nodes.new("ShaderNodeTexNoise"), nodes.new("ShaderNodeBump")
    grain.inputs["Scale"].default_value = 700
    bump.inputs["Distance"].default_value = 0.0006
    link(nodes.new("ShaderNodeNewGeometry").outputs["Position"], grain.inputs["Vector"])
    link(grain.outputs["Fac"], bump.inputs["Height"])
    link(bump.outputs["Normal"], nodes["Principled BSDF"].inputs["Normal"])
    trim = paint_material("trim", (0.12, 0.12, 0.13), 0.3, 1.0)
    glass = paint_material("glass", (0.01, 0.02, 0.035), 0.03, 0.6)
    c = np.array(centre, float)
    before = set(bpy.context.scene.collection.objects)

    def at(x, y, z=0.0):
        return c + (x, y, z)

    for side in (-1, 1):
        x = 0.052 * side
        for y0, y1, radius, material in [(-0.105, -0.085, 0.021, body), (-0.085, -0.068, 0.016, trim),
                                         (-0.068, 0.035, 0.031, body), (0.035, 0.05, 0.034, trim),
                                         (0.05, 0.095, 0.038, body), (0.095, 0.105, 0.040, trim)]:
            tube(at(x, y0), at(x, y1), radius, material, capped=True)
        for y, radius in [(-0.1052, 0.015), (0.1052, 0.033)]:
            tube(at(x, y - 0.0004), at(x, y + 0.0004), radius, glass, capped=True)
        tube(at(x, -0.1056), at(x, -0.104), 0.017, body, capped=True)
        tube(at(x, -0.1062), at(x, -0.105), 0.012, glass, capped=True)
    for y in (-0.05, 0.02):
        tube(at(-0.03, y, 0.012), at(0.03, y, 0.012), 0.014, body, capped=True)
    tube(at(0, -0.06, 0.02), at(0, 0.03, 0.02), 0.009, trim, capped=True)
    tube(at(0, -0.045, 0.02), at(0, -0.025, 0.02), 0.018, body, capped=True)         # the focus wheel
    for k in range(24):                                                 # its grip ridges
        a = k * math.pi / 12
        x, z = 0.018 * math.cos(a), 0.02 + 0.018 * math.sin(a)
        tube(at(x, -0.044, z), at(x, -0.026, z), 0.0014, trim, capped=True)
    for side in (-1, 1):                                                # strap lugs
        tube(at(0.086 * side, -0.02, 0), at(0.098 * side, -0.02, 0), 0.006, trim, capped=True)
    for obj in set(bpy.context.scene.collection.objects) - before:
        obj.data.polygons.foreach_set("use_smooth", np.ones(len(obj.data.polygons), bool))
        obj.data.set_sharp_from_angle(angle=math.radians(40))
        bevel = obj.modifiers.new("edge", "BEVEL")
        bevel.width, bevel.segments, bevel.limit_method = 0.0012, 3, "ANGLE"


def add_holding_glove(centre, side, ring_colour):
    """One hand on the binoculars: palm against the outer side, fingers up and over the top, thumb underneath.
    side is -1 for the left hand, +1 for the right. Points are given for the left one, relative to the glasses.
    """
    outer, white, tips = glove_materials(tip_colour=(0.13, 0.17, 0.23))

    def at(x, y, z):
        return np.array(centre) + (-side * x, y, z)

    # knuckle, middle joint, last joint, tip; the forefinger is nearest the viewer
    fingers = [[(-0.110, -0.048, -0.008), (-0.103, -0.040, 0.040), (-0.072, -0.034, 0.060), (-0.046, -0.030, 0.056)],
               [(-0.114, -0.014, -0.006), (-0.108, -0.006, 0.047), (-0.073, 0.000, 0.066), (-0.044, 0.004, 0.061)],
               [(-0.112, 0.019, -0.010), (-0.104, 0.027, 0.041), (-0.072, 0.034, 0.061), (-0.047, 0.039, 0.057)],
               [(-0.106, 0.049, -0.018), (-0.099, 0.058, 0.025), (-0.078, 0.066, 0.048), (-0.058, 0.072, 0.052)]]
    wrist = at(-0.128, -0.018, -0.100)
    # where the palm bones start: side by side across the wrist, so the fingers run on from it nearly parallel
    roots = [at(-0.124, y, -0.082) for y in (-0.040, -0.022, -0.004, 0.014)]
    parts, knuckles = [], []
    for joints, size, root in zip(fingers, [1.0, 1.04, 0.98, 0.86], roots):
        k, m, d, t = (at(*p) for p in joints)
        r = 0.0148 * size
        parts.append(([k, (k + m) / 2, m, (m + d) / 2, d], [r * 1.2, r, r * 1.16, r * 0.95, r * 1.05]))
        parts.append(([wrist, root, k], [0.031, 0.026, 0.019]))
        padded("tip", [d + (t - d) * 0.15, d + (t - d) * 0.85], [r * 1.04, r * 0.9], tips, wrinkle=0.0002)
        band(d, t, 0.15, r * 1.08, 0.004, tips)
        knuckles.append(k)
    parts += [([(c + d) / 2, (a + b) / 2], [0.025, 0.017])                     # the flat of the hand between them
              for a, b, c, d in zip(knuckles, knuckles[1:], roots, roots[1:])]
    # the thumb reaches inwards below the eyepiece: ball of the thumb, two joints, tip
    ball, joint, last, tip = (at(*p) for p in [(-0.116, -0.062, -0.082), (-0.096, -0.103, -0.059),
                                               (-0.070, -0.112, -0.045), (-0.048, -0.104, -0.039)])
    parts.append(([wrist, ball, joint, (joint + last) / 2, last], [0.034, 0.027, 0.020, 0.016, 0.0175]))
    padded("thumbtip", [last + (tip - last) * 0.2, tip], [0.0175, 0.0135], tips, wrinkle=0.0002)
    band(last, tip, 0.2, 0.0182, 0.004, tips)
    padded("hand", *parts[0], outer, wrinkle=0.0008, more=parts[1:])
    gauntlet(wrist, (side * 0.40, -0.66, -0.64), white, ring_colour)


# --- shots -------------------------------------------------------------------

def build_ground(pitch=-9.0):
    ground = Ground()
    ground.add(regolith())
    add_rocks(ground)
    add_sun_and_sky()
    add_camera(ground.height(0.7, 0) + EYE, pitch=pitch)
    return ground


def build_flag(design, aspect):
    ground = build_ground(pitch=-5.0)
    x, y = grid_points(int(600 * aspect), 600)
    add_flag(ground, design(x, y), -0.69, 3.5)      # pole 36 % from the left, as in motion-test.html


def build_hand():
    """Close up, while planting: the pole within arm's reach."""
    ground = build_ground(pitch=-19.0)
    x, y = -0.13, 0.74
    add_flag(ground, us_flag(*grid_points(1140, 600)), x, y, height=2.27)
    add_glove(x, y, ground.height(math.hypot(x, y), math.atan2(x, y)) + 1.2)


def build_binoculars():
    """Both gloves bringing the binoculars up to the visor."""
    from mathutils import Matrix, Vector
    ground = build_ground(pitch=-6.0)
    eye = bpy.context.scene.camera.location.z
    centre = Vector((0, 0.50, eye - 0.105))
    before = set(bpy.context.scene.collection.objects)
    add_binoculars(centre)
    add_holding_glove(centre, -1, (0.35, 0.02, 0.015))     # red ring on the left, blue on the right
    add_holding_glove(centre, 1, (0.02, 0.07, 0.35))
    fill = bpy.data.lights.new("fill", "AREA")           # light bounced back off the ground, from the sunless side
    fill.energy, fill.size = 2.0, 0.8
    lamp = new_object("fill", fill)
    lamp.location = (0.6, 0.05, eye - 0.2)
    lamp.rotation_euler = Vector((0.6, -0.45, -0.05)).to_track_quat("Z", "Y").to_euler()
    before.add(lamp)
    # still on their way up from the chest: tipped so that the top of the glasses and all the fingers show
    tip = Matrix.Translation(centre) @ Matrix.Rotation(math.radians(34), 4, "X") @ Matrix.Translation(-centre)
    for obj in set(bpy.context.scene.collection.objects) - before:
        obj.matrix_world = tip @ obj.matrix_world


# --- landing motion test (step B4) -------------------------------------------

HEADING = 50            # degrees east of north: where the descent looks, down-sun enough to see the own shadow ahead
PLANT_FRAMES = 24
GRIP_TURN = 0.0       # the hand is turned this far round the pole
GLOVE_EYE = (-0.14, -0.578)    # where the head is, from the pole
GLOVE_SHOULDER = (-0.21, -0.43, 0.15)    # from the wrist: half a metre, down-left of the head
PLANT_FOV, PLANT_PITCH, PLANT_YAW = 75.0, -27.0, -14.0


def full_ground():
    """The same kind of ground all round the viewer, so straight-down and forward views show one place."""
    ground = Ground(r_min=0.05, half_angle=180.0, rings=1100, spokes=1800)
    ground.add(regolith(albedo=ALBEDO * 0.8))     # nearer the tone of the last NASA picture
    for _ in range(3):                  # add_rocks' counts are for a third of a circle
        add_rocks(ground)
    add_sun_and_sky()
    add_camera(ground.height(0.7, 0) + EYE)
    return ground


def added(build):
    """Run `build` and return the objects it put into the scene."""
    before = set(bpy.context.scene.collection.objects)
    build()
    return list(set(bpy.context.scene.collection.objects) - before)


def landing(width, samples, only, part):
    """Every picture of tools/space/landing-test.html, from one scene. `only` renders one group."""
    out = OUT / "landing"
    out.mkdir(parents=True, exist_ok=True)
    ground = full_ground()
    cam = bpy.context.scene.camera

    def view(z, pitch, x=0.0, y=0.0, yaw=0.0):
        cam.location = (x, y, z)
        cam.rotation_euler = (math.radians(90 + pitch), 0, math.radians(yaw))

    eye = ground.height(0.7, 0) + EYE

    if only in (None, "near"):
        # the ground seen straight down, for the descent: landing-test.html lays it flat and flies over it
        heading = math.radians(HEADING)
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = 90                       # metres across; centred 28 m ahead of the spot
        view(2000, -90, 28 * math.sin(heading), 28 * math.cos(heading))
        render("landing/near", width, samples, square=True)
        cam.data.type = "PERSP"

    if only in (None, "sky"):
        cam.data.type = "PANO"
        cam.data.panorama_type = "EQUIRECTANGULAR"
        cam.data.latitude_min, cam.data.latitude_max = math.radians(-10), math.radians(35)
        cam.data.longitude_min, cam.data.longitude_max = -math.pi, math.pi
        view(eye, 0)                                    # the middle of the picture looks north
        render("landing/sky", width, samples, size=(width, width // 8))
        cam.data.type = "PERSP"

    x, y = -0.13, 0.74
    if only in (None, "plant"):
        base = ground.height(math.hypot(x, y), math.atan2(x, y))
        flag = added(lambda: add_flag(ground, us_flag(*grid_points(1140, 600)), x, y, height=1.85))
        hand = added(lambda: add_glove(x, y, eye - 0.278, shoulder=True))
        rest = {o: o.matrix_world.copy() for o in flag + hand}
        # first person at arm's length: the head is 0.5 m from the pole, the left shoulder just below and beside it
        cam.data.angle = math.radians(PLANT_FOV)
        view(eye, PLANT_PITCH, x + GLOVE_EYE[0], y + GLOVE_EYE[1], PLANT_YAW)
        from mathutils import Matrix, Vector
        pivot = Vector((x, y, base))
        for k in range(part[0], PLANT_FRAMES, part[1]):     # part: share the frames between two runs
            u = k / (PLANT_FRAMES - 1)
            left = (1 - u) ** 2                                  # fast at first, then pressed in
            lift = Matrix.Translation((0, 0, 0.12 * left))
            lean = Matrix.Rotation(math.radians(9 * left), 4, "Y")
            swing = Matrix.Rotation(math.radians(14 * (1 - u) * math.sin(7 * u)), 4, "Z")
            move = lift @ Matrix.Translation(pivot) @ lean
            for obj, start in rest.items():
                about = swing if obj.name.startswith("cloth") else Matrix.Identity(4)
                obj.matrix_world = move @ about @ Matrix.Translation(-pivot) @ start
            bpy.context.view_layer.update()
            render(f"landing/plant-{k}", width, samples)
        for obj in flag + hand:
            bpy.data.objects.remove(obj)
        cam.data.angle = math.radians(70.0)

    if only in (None, "still"):
        # the flag stays where it was planted; the viewer steps back to see all of it
        add_flag(ground, us_flag(*grid_points(1140, 600)), x, y, height=1.85)
        view(eye, -5, x + 0.56, y - 2.76)
        render("landing/still", width, samples)
        view(eye, -5, x + 0.87, y - 3.9)                # a phone held upright: farther back, centred on the flag
        render("landing/still-tall", width, samples, tall=True)


def glove_views(width, samples):
    """The glove alone on its pole from four sides (for checking its shape against the reference photos)."""
    from mathutils import Vector
    add_sun_and_sky()
    bpy.context.scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.22, 0.22, 0.24, 1)
    tube((0, 0, 0.3), (0, 0, 1.9), 0.016, metal())
    add_glove(0, 0, 1.2, shoulder=True)
    cam = add_camera(1.5, fov=45.0)
    cam = bpy.context.scene.camera
    target = Vector((-0.02, 0.0, 1.12))
    views = {"player": ((GLOVE_EYE[0], GLOVE_EYE[1], 1.478), PLANT_FOV, PLANT_PITCH, PLANT_YAW), "top": ((-0.02, 0, 2.2), 45.0, -90.0, 0.0),
             "right": ((0.9, 0, 1.2), 45.0, 0.0, 90.0), "front": ((0, 0.9, 1.25), 45.0, 0.0, 180.0),
             "left": ((-0.9, 0, 1.2), 45.0, 0.0, -90.0), "low": ((-0.3, -0.7, 0.75), 45.0, 18.0, -10.0)}
    for name, (loc, fov, pitch, yaw) in views.items():
        cam.data.angle = math.radians(fov)
        cam.location = loc
        cam.rotation_euler = (math.radians(90 + pitch), 0, math.radians(yaw))
        render(f"glove-{name}", width, samples)


SHOTS = {
    "ground": build_ground,
    "hand": build_hand,
    "binoculars": build_binoculars,
    "flag-us": lambda: build_flag(us_flag, 1.9),
    "flag-su": lambda: build_flag(lambda x, y: soviet_flag(x, y, True), 2),
    "flag-su-plain": lambda: build_flag(lambda x, y: soviet_flag(x, y, False), 2),
}


def render(shot, width, samples, square=False, tall=False, size=None):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 3
    scene.view_settings.view_transform = "Standard"     # no film curve: tones stay comparable with the NASA pictures
    scene.render.resolution_x, scene.render.resolution_y = width, width if square else width * 9 // 16
    if tall:
        scene.render.resolution_x, scene.render.resolution_y = width * 9 // 19, width
    if size:
        scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.filepath = str(OUT / f"{shot}.png")
    bpy.ops.render.render(write_still=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("shot", choices=[*SHOTS, "landing", "glove"])
    parser.add_argument("--only", choices=["near", "sky", "plant", "still"], help="landing: one group of pictures")
    parser.add_argument("--part", type=int, nargs=2, default=(0, 1), metavar=("FIRST", "STEP"), help="landing plant")
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--samples", type=int, default=48)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    OUT.mkdir(parents=True, exist_ok=True)
    if args.shot == "landing":
        landing(args.width, args.samples, args.only, args.part)
    elif args.shot == "glove":
        glove_views(args.width, args.samples)
    else:
        SHOTS[args.shot]()
        render(args.shot, args.width, args.samples)


main()
