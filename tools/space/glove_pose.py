"""Poses the Apollo 11 EVA glove (a static, unrigged model) round the flagpole, for ROADMAP step B4.

    blender -b --factory-startup --python tools/space/glove_pose.py -- [--render [DIR]] [--tilt DEG] [--hand DEG]

Needs tools/space/raw/glove/apollo11-eva-gloves.glb (CC BY 4.0, andriano82 on Sketchfab, see CREDITS.md). That file and
every .blend made from it stay in tools/space/raw/ (git-ignored): only renders ship. The glove's own mesh is narrowed
round the wrist, skinned (our own linear blend skinning: palm, forearm, three bones per finger), posed, recoloured (its
own stitch and crease maps are kept) and saved as tools/space/raw/blender/glove-posed.blend: unparented objects
"glove_*" in the grip frame (the pole is the Z axis through the origin, the forefinger's height is Z = 0, metres).
Two of them are ours, wearing the glove's textures: "glove_thumb" (see THUMB_PATH) and the sleeve ("glove_sleeve" to the
elbow, "glove_sleeve_far" behind the head), which runs from the gauntlet towards the shoulder.

Using it from another script (safe to import, nothing runs on import):

    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import glove_pose
    objects = glove_pose.append_glove(x, y, z)      # pole at (x, y), forefinger height z

The asset's own axes: Z along the fingers (wrist at 0), X across the hand with the thumb at -X, the palm on the -Y side.
It is a left glove.
"""
import math
import sys
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

RAW = Path(__file__).resolve().parent / "raw"
GLB = RAW / "glove" / "apollo11-eva-gloves.glb"
OUT_BLEND = RAW / "blender" / "glove-posed.blend"
OUT_PNG = RAW / "blender" / "glove-stage2"

SCALE = 0.33            # asset units (after its own root scale) to metres: a finger is 4 cm across
POLE_R = 0.016

# the glove's four fingers, index to little, and where each one's web (its base) is, in asset units
FINGER_X = [-0.042, 0.091, 0.192, 0.284]
FINGER_WEB = [0.43, 0.42, 0.40, 0.38]
FINGER_R = 0.066        # half a finger's thickness, asset units
THUMB_R = 0.080

# the pose, in the grip frame
TILT = 22.0             # degrees the hand climbs from the wrist to the knuckles
HAND_DIR = 212.0        # azimuth from the pole side of the hand back towards its wrist (degrees, scene XY)
ARM_DIR = (-0.55, -0.73, -0.45)             # wrist to elbow: down, left and towards the viewer
SHOULDER = (-0.48, -0.62, -0.46)            # from the wrist: below and behind the head, out of every picture
TORSO = (-0.55, -0.75, -1.20)               # where the closed end of the sleeve is hidden
# The asset's thumb is short and curled: no pose makes it lie diagonally (its cloth folds up when bent that far). So it
# is shrunk back into a mound at its base, and the thumb that is seen is our own cloth tube ending in a copy of the
# middle finger's cap. Its points from inside the palm to the tip: (angle round the pole, distance from it, height). The landing's camera looks
# from about 264 degrees, so the thumb crosses the near side of the pole, rising to the right.
THUMB_PATH = [(174, 0.058, -0.016), (210, 0.046, 0.000), (254, 0.042, 0.028), (290, 0.034, 0.070)]
THUMB_THICK = 1.18
THUMB_UV = (0.66, 0.77, 0.40, 0.93)     # u0, u1, v0, v1 on the body's texture
SLEEVE_UV = (0.08, 0.35, 0.18, 0.90)    # the same on the gauntlet's texture

CREAM = (0.46, 0.44, 0.38)
CAP_GREY = (0.27, 0.27, 0.27)


def say(*a):
    print("GLOVE:", *a, flush=True)


def smooth(u):
    u = np.clip(u, 0, 1)
    return u * u * (3 - 2 * u)


# --- import ------------------------------------------------------------------------------------------------------

def load():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(GLB))
    bpy.context.view_layer.update()
    parts = {}
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            continue
        mw = o.matrix_world.copy()
        o.parent = None
        o.data.transform(mw)                 # flatten the file's hierarchy and its 0.74 root scale into the mesh
        o.matrix_world = Matrix.Identity(4)
        parts.setdefault(o.material_slots[0].material.name, []).append(o)
    for o in list(bpy.data.objects):
        if o.type == "EMPTY":
            bpy.data.objects.remove(o)
    names = {"R_G_LP": "body", "R_P_LP": "caps", "Savovi": "stitches", "R_D_LP": "cuff", "R_D_L_LP": "cuffstrip",
             "R_L_LP": "strap"}
    found = {names[k]: v[0] for k, v in parts.items()}
    for name, o in found.items():
        o.name = name
    return found


def split_caps(caps):
    """The five fingertip caps are loose parts of one object: make them five objects, thumb first."""
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = caps
    caps.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="LOOSE")
    bpy.ops.object.mode_set(mode="OBJECT")
    objs = [o for o in bpy.data.objects if o.type == "MESH" and o.material_slots[0].material.name == "R_P_LP"]
    objs.sort(key=lambda o: np.mean([v.co.x for v in o.data.vertices]))
    for i, o in enumerate(objs):
        o.name = ["cap_thumb", "cap_f0", "cap_f1", "cap_f2", "cap_f3"][i]
    return objs


def points(o):
    return np.array([tuple(v.co) for v in o.data.vertices])


# --- the rest skeleton, measured on the mesh ---------------------------------------------------------------------

def chains(body, caps):
    """For each finger: four points of its centre line (the web, two joints, the cap's centre), asset units. The centre
    line is the middle of the finger's thickness, measured in slices across it and fitted with a parabola."""
    bp = np.vstack([points(body)] + [points(c) for c in caps])
    out = []
    for f in range(4):
        tip = points(caps[f + 1]).mean(axis=0)
        z0 = FINGER_WEB[f]
        zs, ys = [], []
        for z in np.arange(z0 + 0.02, tip[2], 0.015):
            s = bp[(np.abs(bp[:, 0] - FINGER_X[f]) < 0.03) & (np.abs(bp[:, 2] - z) < 0.0075)]
            if len(s) >= 6:
                zs.append(z)
                ys.append((s[:, 1].min() + s[:, 1].max()) / 2)
        fit = np.polyfit(zs + [tip[2]], ys + [tip[1]], 2)
        pts = []
        for u in (0.0, 0.36, 0.68, 1.0):
            z = z0 + (tip[2] - z0) * u
            pts.append(np.array([FINGER_X[f], np.polyval(fit, z) if u < 1 else tip[1], z]))
        out.append(np.array(pts))
    return out


def thumb_chain(body, caps):
    bp = points(body)
    tip = points(caps[0]).mean(axis=0)
    base = np.array([-0.15, -0.08, 0.26])
    mid1 = base + (tip - base) * 0.40
    mid2 = base + (tip - base) * 0.72
    return np.array([base, mid1, mid2, tip])


# --- narrowing the wrist and the cuff -----------------------------------------------------------------------------

def narrow(p):
    """Draws the asset's very wide wrist and gauntlet in round their own centre line; the hand is left as it is."""
    p = np.array(p, float)
    z = p[..., 2]
    keep = smooth((z + 0.0) / 0.38)                        # 0 at the wrist and below, 1 from the palm's middle on
    low = smooth(-z / 0.7)                              # towards the gauntlet's mouth
    cx = 0.035 * (1 - low)
    cy = -0.012 * (1 - low)
    sx = (0.58 - 0.10 * low) * (1 - keep) + keep
    sy = (0.72 - 0.16 * low) * (1 - keep) + keep
    out = p.copy()
    out[..., 0] = cx + (p[..., 0] - cx) * sx
    out[..., 1] = cy + (p[..., 1] - cy) * sy
    return out


# --- rotations ----------------------------------------------------------------------------------------------------

def rot(vec):
    """The rotation matrix of a rotation vector (axis times angle)."""
    vec = np.asarray(vec, float)
    a = np.linalg.norm(vec)
    if a < 1e-9:
        return np.eye(3)
    k = vec / a
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


def about(R, pivot):
    T = np.eye(4)
    T[:3, :3] = R
    T[:3, 3] = pivot - R @ pivot
    return T


def unit(v):
    return v / np.linalg.norm(v)


def dist_line(p, p0, u):
    d = p - p0
    return np.linalg.norm(d - (d @ u)[..., None] * u, axis=-1)


# --- the pose: fingers, thumb, forearm -----------------------------------------------------------------------------

def finger_pose(chain, p0, u, rc, hi=(75, 95, 70), step=5):
    """The bends (about the asset's X, positive towards the palm) that lay the finger on the pole (line p0 + t*u)."""
    g = [np.radians(np.arange(0, h + 1, step)) for h in hi]
    a = [m.ravel() for m in np.meshgrid(*g, indexing="ij")]
    d = [chain[k + 1] - chain[k] for k in range(3)]
    tot = np.zeros(len(a[0]))
    prev = np.repeat(chain[0][None, :], len(tot), axis=0)
    cost = np.zeros(len(tot))
    for k in range(3):
        tot = tot + a[k]
        c, s = np.cos(tot), np.sin(tot)
        nxt = prev + np.stack([np.full(len(tot), d[k][0]), d[k][1] * c - d[k][2] * s, d[k][1] * s + d[k][2] * c], axis=1)
        for f in (0.0, 0.5, 1.0) if k else (0.5, 1.0):
            dist = dist_line(prev + (nxt - prev) * f, p0, u)
            cost += (dist - rc) ** 2 if k else np.maximum(0, rc - dist) ** 2 * 10
            cost += np.maximum(0, rc - 0.01 - dist) ** 2 * 20
        prev = nxt
    cost += 0.0004 * sum(x ** 2 for x in a)
    i = int(np.argmin(cost))
    return [x[i] for x in a], float(cost[i])


def solve_centre(fchains, body_pts, u):
    """A point of the pole's line beside the forefinger (asset x = FINGER_X[0]): in the pocket between the palm and
    the curling fingers."""
    r_pole = POLE_R / SCALE
    palm = body_pts[(body_pts[:, 2] < 0.40) & (body_pts[:, 2] > 0.05) & (body_pts[:, 0] > -0.08)]
    best = None
    for yc in np.arange(-0.34, -0.05, 0.015):
        for zc in np.arange(0.20, 0.62, 0.015):
            p0 = np.array([FINGER_X[0], yc, zc])
            dpalm = dist_line(palm, p0, u).min() - r_pole
            if dpalm < -0.008:
                continue
            total = max(dpalm - 0.01, 0) ** 2 * 6
            for f in range(4):
                total += finger_pose(fchains[f], p0, u, r_pole + FINGER_R, step=10)[1]
            if best is None or total < best[0]:
                best = (total, yc, zc, dpalm)
    say("pole centre in asset (y, z)", [round(float(v), 3) for v in best])
    return np.array([FINGER_X[0], best[1], best[2]])


def tp(T, p):
    return p @ T[:3, :3].T + T[:3, 3]


def catmull(c, s):
    """Points and unit tangents of the smooth curve through the four points c at s (0..1 by the arc length of c)."""
    seg = np.linalg.norm(np.diff(c, axis=0), axis=1)
    at = np.concatenate([[0], np.cumsum(seg)]) / seg.sum()
    ext = np.vstack([2 * c[0] - c[1], c, 2 * c[-1] - c[-2]])
    m = (ext[2:] - ext[:-2]) / 2
    s = np.clip(np.atleast_1d(s), 0, 1)
    i = np.clip(np.searchsorted(at, s, "right") - 1, 0, len(c) - 2)
    h = (at[i + 1] - at[i])
    u = ((s - at[i]) / h)[:, None]
    u2, u3 = u * u, u * u * u
    pos = (2*u3 - 3*u2 + 1) * c[i] + (u3 - 2*u2 + u) * m[i] + (-2*u3 + 3*u2) * c[i + 1] + (u3 - u2) * m[i + 1]
    tan = (6*u2 - 6*u) * c[i] + (3*u2 - 4*u + 1) * m[i] + (-6*u2 + 6*u) * c[i + 1] + (3*u2 - 2*u) * m[i + 1]
    return pos, tan / np.linalg.norm(tan, axis=1)[:, None]


def frames(tan, pad):
    pad = pad - (pad * tan).sum(1)[:, None] * tan
    pad /= np.linalg.norm(pad, axis=1)[:, None]
    return np.stack([tan, pad, np.cross(tan, pad)], axis=2)


def lay_thumb(p, rest, path, pad, rigid=False, thick=THUMB_THICK):
    """Carries the points p (grip frame) from a digit's rest curve to the thumb's path: each keeps its place in the
    curve's cross-section, thickened. pad: the way the thumb's pad faces at rest; on the path it turns to face the pole. A rigid
    part (the fingertip cap) moves as one piece."""
    fine = np.linspace(0, 1, 200)
    r, _ = catmull(rest, fine)
    s = fine[np.argmin(np.linalg.norm(p[:, None] - r[None], axis=2), axis=1)]
    if rigid:
        s = np.full(len(p), min(np.median(s), 0.97))
    a, ta = catmull(rest, s)
    b, tb = catmull(path, s)
    to_pole = -b.copy()
    to_pole[:, 2] = 0
    to_pole /= np.linalg.norm(to_pole, axis=1)[:, None]
    w = smooth(s / 0.3)[:, None]
    pads = np.repeat(pad[None], len(p), axis=0)
    Fa, Fb = frames(ta, pads), frames(tb, pads * (1 - w) + to_pole * w)
    local = np.einsum("nji,nj->ni", Fa, p - a)
    local[:, 1:] *= thick
    return b + np.einsum("nij,nj->ni", Fb, local)


def forearm_bone(A):
    """Turns the wrist and the gauntlet from the hand's own axis (asset -Z) to ARM_DIR (given in the grip frame)."""
    Q = A / SCALE
    want = Q.T @ unit(np.array(ARM_DIR, float))
    have = np.array([0, 0, -1.0])
    axis = np.cross(have, want)
    angle = math.atan2(np.linalg.norm(axis), have @ want)
    say("the wrist bends", round(math.degrees(angle)), "degrees")
    return about(rot(unit(axis) * angle), np.array([0.035, -0.012, 0.03]))


# --- skinning ----------------------------------------------------------------------------------------------------

def seg_dist(p, chain):
    """For points p (n, 3): distance to a polyline and the arc length of the nearest point."""
    best, arc, run = np.full(len(p), 1e9), np.zeros(len(p)), 0.0
    for a, b in zip(chain[:-1], chain[1:]):
        ab = b - a
        L = np.linalg.norm(ab)
        t = np.clip((p - a) @ ab / (L * L), 0, 1)
        d = np.linalg.norm(p - (a + t[:, None] * ab), axis=1)
        closer = d < best
        best, arc = np.where(closer, d, best), np.where(closer, run + t * L, arc)
        run += L
    return best, arc


def along(chain, s):
    """Weights of a digit's three bones at arc length s: joints blend over 0.7 of the segment before them."""
    seg = np.linalg.norm(np.diff(chain, axis=0), axis=1)
    w1 = smooth((s - seg[0]) / (0.7 * seg[0]) + 0.5)
    w2 = smooth((s - seg[0] - seg[1]) / (0.7 * seg[1]) + 0.5)
    return np.stack([1 - w1, w1 * (1 - w2), w1 * w2], axis=1)


def skin_weights(p, fchains, tchain):
    """(n, 17) weights: palm, forearm, 4 x 3 finger bones, 3 thumb bones. Each point goes to the digit whose centre
    line is nearest measured in that digit's thickness, fading into the palm at the base."""
    n = len(p)
    W = np.zeros((n, 17))
    fd, fs = zip(*[seg_dist(p, c) for c in fchains])
    fd, fs = np.stack(fd, 1) / FINGER_R, np.stack(fs, 1)
    f = np.argmin(fd, axis=1)
    fmin = fd[np.arange(n), f]
    webs = np.array(FINGER_WEB)[f]
    finger = smooth((p[:, 2] - (webs - 0.06)) / 0.09) * smooth((2.2 - fmin) / 0.6)
    td, ts = seg_dist(p, tchain)
    td = td / (THUMB_R * 1.05)
    length = np.linalg.norm(tchain[1] - tchain[0])
    own = smooth((fmin - td) / 0.3 + 0.5)                   # the thumb's, not the forefinger lying beside it
    near = smooth((1.9 - td) / 0.8) * smooth((0.62 - p[:, 2]) / 0.06)
    thumb = near * own * smooth(ts / (length * 0.9))
    finger *= 1 - near * own
    for k in range(4):
        W[:, 2 + 3 * k: 5 + 3 * k] = along(fchains[k], fs[:, k]) * (finger * (f == k))[:, None]
    W[:, 14:17] = along(tchain, ts) * thumb[:, None]
    rest = np.clip(1 - W.sum(1), 0, 1)
    fore = smooth((0.20 - p[:, 2]) / 0.26)
    W[:, 0], W[:, 1] = rest * (1 - fore), rest * fore
    return W / W.sum(1)[:, None]


def skin(p, W, bones):
    out = np.zeros_like(p)
    for i, T in enumerate(bones):
        out += W[:, i:i + 1] * tp(T, p)
    return out


# --- materials ----------------------------------------------------------------------------------------------------

def luminance_mean(image, me):
    """The mean linear brightness of the texture where this part uses it."""
    w, h = image.size
    px = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)[..., :3]
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers[0].uv.foreach_get("vector", uv)
    uv = uv.reshape(-1, 2) % 1
    c = px[(uv[:, 1] * (h - 1)).astype(int), (uv[:, 0] * (w - 1)).astype(int)]
    c = np.where(c < 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return float((c @ (0.2126, 0.7152, 0.0722)).mean())


def recolour(mat, me, colour, contrast, roughness, normal=1.0):
    """The asset's material in our colour: its base texture only as light and shade, its normal map as it is."""
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    source = bsdf.inputs["Base Color"].links[0].from_socket
    node = bsdf.inputs["Base Color"].links[0].from_node
    while node.type != "TEX_IMAGE":
        node = next(i for i in node.inputs if i.links).links[0].from_node
    mean = max(luminance_mean(node.image, me), 0.02)
    bw = nodes.new("ShaderNodeRGBToBW")
    link(source, bw.inputs["Color"])
    ratio = nodes.new("ShaderNodeMath")
    ratio.operation = "DIVIDE"
    link(bw.outputs["Val"], ratio.inputs[0])
    ratio.inputs[1].default_value = mean
    power = nodes.new("ShaderNodeMath")
    power.operation = "POWER"
    link(ratio.outputs["Value"], power.inputs[0])
    power.inputs[1].default_value = contrast
    mix = nodes.new("ShaderNodeVectorMath")
    mix.operation = "SCALE"
    mix.inputs[0].default_value = colour
    link(power.outputs["Value"], mix.inputs["Scale"])
    link(mix.outputs["Vector"], bsdf.inputs["Base Color"])
    for name, value in (("Metallic", 0.0), ("Roughness", roughness), ("Specular IOR Level", 0.25)):
        for l in list(bsdf.inputs[name].links):
            mat.node_tree.links.remove(l)
        bsdf.inputs[name].default_value = value
    for n in nodes:
        if n.type == "NORMAL_MAP":
            n.inputs["Strength"].default_value = normal


# --- our thumb ----------------------------------------------------------------------------------------------------

def thumb_tube(path, cap, mat, uv_name):
    """The thumb's cloth: from the mound (its closed start is inside the palm) to inside the fingertip cap, with a
    sewn seam along the side facing us, two seam rings and creases where it would bend."""
    fine = np.linspace(0, 1, 90)
    line, tan = catmull(path, fine)
    end = int(np.argmin(np.linalg.norm(line - cap.mean(axis=0), axis=1))) - 10  # to inside the cap
    line, tan, fine = line[:end + 1], tan[:end + 1], fine[:end + 1]
    q = cap - line[-1]
    tip_r = float(np.percentile(np.linalg.norm(q - np.outer(q @ tan[-1], tan[-1]), axis=1), 90))
    say("thumb: cap radius", round(tip_r, 4), "length", round(float(np.linalg.norm(np.diff(line, axis=0), axis=1).sum()), 3))
    u = fine / fine[-1]
    radius = np.interp(u, [0, 0.35, 0.7, 1.0], [0.028, 0.030, 0.024, tip_r * 0.82])
    for at, depth in ((0.45, 0.0016), (0.93, 0.0018)):                          # seam rings
        radius = radius - depth * np.exp(-((u - at) / 0.022) ** 2)
    N = 64
    theta = np.linspace(-math.pi, math.pi, N, endpoint=False)
    verts, faces = [], []
    side = unit(np.cross(tan[0], [0, 0, 1.0]))
    for i, (p, t) in enumerate(zip(line, tan)):
        side = unit(side - t * (side @ t))
        up = np.cross(side, t)
        out = np.array([0.1, -1.0, 0.3])                                        # towards the viewer
        front = math.atan2(out @ up, out @ side)
        d = np.angle(np.exp(1j * (theta - front - 0.35)))
        r = radius[i] - 0.0013 * np.exp(-(d / 0.07) ** 2) + 0.0006 * np.exp(-((np.abs(d) - 0.17) / 0.06) ** 2)
        r = r + 0.0012 * np.sin(u[i] * 34 + 1.7 * np.sin(theta + 1)) * math.exp(-((u[i] - 0.55) / 0.18) ** 2)
        verts += [p + (side * math.cos(a) + up * math.sin(a)) * k for a, k in zip(theta, r)]
    for i in range(len(line) - 1):
        for j in range(N):
            a, b = i * N + j, i * N + (j + 1) % N
            faces.append((a, a + N, b + N, b))
    back = len(verts)
    verts.append(line[0] - tan[0] * 0.02)
    faces += [(j, (j + 1) % N, back) for j in range(N)]
    g = clear_pole(np.array(verts))
    me = bpy.data.meshes.new("glove_thumb")
    me.from_pydata([tuple(v) for v in g], [], faces)
    me.shade_smooth()
    me.materials.append(mat)
    # its UVs sit on one stitched panel of the glove's own textures, mirrored front to back so that no seam shows
    uv = me.uv_layers.new(name=uv_name)
    for f in me.polygons:
        for li in f.loop_indices:
            v = me.loops[li].vertex_index
            i, j = (divmod(v, N) if v < back else (0, 0))
            x = abs(theta[j]) / math.pi
            uv.uv[li].vector = (THUMB_UV[0] + (THUMB_UV[1] - THUMB_UV[0]) * x,
                                THUMB_UV[2] + (THUMB_UV[3] - THUMB_UV[2]) * u[i])
    o = bpy.data.objects.new("glove_thumb", me)
    bpy.context.scene.collection.objects.link(o)
    return o


# --- our sleeve ---------------------------------------------------------------------------------------------------

def sleeve(cuff_pts, wrist, mat, uv_name):
    """The arm, in the grip frame: it starts inside the gauntlet, takes the shape of its mouth, so no hole shows, and
    runs through a bent elbow towards the shoulder."""
    d = unit(np.array(ARM_DIR, float))
    e1 = unit(np.cross(d, [0, 0, 1.0]))
    e2 = np.cross(e1, d)
    along_arm = (cuff_pts - wrist) @ d
    mouth = float(np.percentile(along_arm, 97))
    ring = cuff_pts[along_arm > mouth - 0.035] - wrist
    centre = wrist + d * mouth
    centre += e1 * (((ring @ e1).max() + (ring @ e1).min()) / 2 - (centre - wrist) @ e1)
    centre += e2 * (((ring @ e2).max() + (ring @ e2).min()) / 2 - (centre - wrist) @ e2)
    q = ring - (centre - wrist)
    ang, rad = np.arctan2(q @ e2, q @ e1), np.hypot(q @ e1, q @ e2)
    N = 72
    theta = np.linspace(-math.pi, math.pi, N, endpoint=False)
    shape = np.array([rad[np.abs(np.angle(np.exp(1j * (ang - t)))) < 0.2].max(initial=0) for t in theta])
    shape = np.where(shape > 0, shape, np.median(rad))
    for _ in range(4):
        shape = (np.roll(shape, 1) + 2 * shape + np.roll(shape, -1)) / 4
    say("gauntlet mouth at", round(mouth, 3), "m from the wrist, radius", shape.min().round(3), "-", shape.max().round(3))
    elbow = wrist + d * max(0.40, mouth + 0.12) + np.array([-0.07, 0.0, -0.06])   # a slight bend, not a straight hose
    shoulder, torso = wrist + np.array(SHOULDER), wrist + np.array(TORSO)
    # the centre line: from inside the gauntlet to the elbow, then on towards the shoulder, the corner rounded
    key = [centre - d * 0.05, centre, elbow, shoulder, torso]
    line = []
    for a, b in zip(key[:-1], key[1:]):
        steps = max(3, int(np.linalg.norm(b - a) / 0.006))
        line += [a + (b - a) * t for t in np.linspace(0, 1, steps, endpoint=False)]
    line = np.array(line + [key[-1]])
    for _ in range(60):
        line[1:-1] = (line[:-2] + 2 * line[1:-1] + line[2:]) / 4
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]) - 0.05
    r = np.random.default_rng(5)
    # slack woven cloth: many faint creases of different lengths and slants, none of them a regular ring
    waves = [(r.uniform(30, 200), int(r.integers(-3, 4)), r.uniform(0, 7)) for _ in range(22)]
    verts, faces = [], []
    side = e1
    for i, (p, s) in enumerate(zip(line, run)):
        t = unit(line[min(i + 1, len(line) - 1)] - line[max(i - 1, 0)])
        side = unit(side - t * (side @ t))
        up = np.cross(side, t)
        blend = smooth((s - 0.005) / 0.08)
        base = 0.068 + 0.017 * smooth(s / 0.35)
        rr = shape * (0.93 + 0.12 * smooth((s + 0.005) / 0.02)) * (1 - blend) + base * blend
        folds = sum(np.sin(k * s + m * theta + f) * 0.085 / (k + 30) for k, m, f in waves)
        bend = math.exp(-((s - 0.40 + 0.25) / 0.10) ** 2) + math.exp(-((s - 0.40) / 0.07) ** 2)      # where it gathers
        folds = folds * (0.7 + 0.8 * bend)
        for at in (0.31, 0.58):                                                     # two sewn-on bands
            folds = folds + 0.0035 * (smooth((s - at + 0.016) / 0.005) - smooth((s - at - 0.016) / 0.005))
        rr = rr + folds * smooth(s / 0.04)
        verts += [p + (side * math.cos(a) + up * math.sin(a)) * k for a, k in zip(theta, rr)]
    for i in range(len(line) - 1):
        for j in range(N):
            a, b = i * N + j, i * N + (j + 1) % N
            faces.append((a, a + N, b + N, b))
    # Two objects sharing one ring: the low sun would throw the shadow of the part behind the head, which no picture
    # shows, as a broad black band across the ground in front, so that part casts none
    cut = int(np.searchsorted(run, np.linalg.norm(elbow - centre)))        # at the elbow
    faces.append(tuple(range((len(line) - 1) * N, len(line) * N))[::-1])

    def part(name, first, last, part_faces):
        me = bpy.data.meshes.new(name)
        me.from_pydata([tuple(v) for v in verts[first * N:last * N]], [],
                       [tuple(i - first * N for i in f) for f in part_faces])
        me.shade_smooth()
        me.materials.append(mat)
        uv = me.uv_layers.new(name=uv_name)                 # a panel of the gauntlet's cloth, mirrored round and along
        for f in me.polygons:
            for li in f.loop_indices:
                i, j = divmod(me.loops[li].vertex_index + first * N, N)
                x = abs((abs(theta[j]) / math.pi * 2) - 1)
                y = abs((run[i] / 0.22) % 2 - 1)
                uv.uv[li].vector = (SLEEVE_UV[0] + (SLEEVE_UV[1] - SLEEVE_UV[0]) * x,
                                    SLEEVE_UV[2] + (SLEEVE_UV[3] - SLEEVE_UV[2]) * y)
        o = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        return o

    near = part("glove_sleeve", 0, cut + 1, faces[:cut * N] + [tuple(range(N))])
    far = part("glove_sleeve_far", cut, len(line), faces[cut * N:])
    far.visible_shadow = False
    return near, far


# --- putting it together -------------------------------------------------------------------------------------------

def clear_pole(p):
    """Cloth that the skinning left inside the pole is pressed out to its surface."""
    d = np.hypot(p[:, 0], p[:, 1])
    want = POLE_R + 0.0015
    near = d < want + 0.004
    new = np.where(d < want - 0.004, want, want + np.maximum(d - (want - 0.004), 0) ** 2 / 0.016)     # a soft floor
    k = np.where(near, new / np.maximum(d, 1e-6), 1.0)
    out = p.copy()
    out[:, 0] *= k
    out[:, 1] *= k
    return out


def close_holes(me):
    """Fills the small openings that show as black specks between thumb and forefinger (not the wide wrist)."""
    bm = bmesh.new()
    bm.from_mesh(me)
    edges = [e for e in bm.edges if e.is_boundary]
    made = bmesh.ops.holes_fill(bm, edges=edges, sides=80)["faces"]
    say("holes closed:", len(made), "of", len(edges), "open edges")
    for f in made:                                          # UVs from a neighbour, so that the patch is cloth
        for loop in f.loops:
            other = loop.link_loop_radial_next
            if other is not loop:
                for layer in bm.loops.layers.uv.values():
                    loop[layer].uv = (other.link_loop_next if other.vert is not loop.vert else other)[layer].uv
    bm.to_mesh(me)
    bm.free()


def weld(o):
    """Closes the file's UV seams (the UVs live on the corners and survive) and drops its stored normals, which the
    posing would leave pointing the old way."""
    me = o.data
    if "custom_normal" in me.attributes:
        me.attributes.remove(me.attributes["custom_normal"])
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()


def build(tilt=TILT, hand_dir=HAND_DIR):
    objs = load()
    caps = split_caps(objs["caps"])
    body, stitches = objs["body"], objs["stitches"]
    others = [objs[k] for k in ("cuff", "cuffstrip", "strap")]
    fchains = chains(body, caps)
    tchain = thumb_chain(body, caps)
    tchain = narrow(tchain)
    for o in [body, stitches] + others + caps:
        weld(o)
        p = narrow(points(o))
        o.data.vertices.foreach_set("co", p.astype(np.float32).ravel())
        o.data.update()

    th = math.radians(tilt)
    c, s = math.cos(th), math.sin(th)
    u = np.array([-c, 0.0, s])                              # up the pole, in the asset's frame
    tip_cap = caps[3].copy()                                # the middle finger's, for our thumb
    tip_cap.data = caps[3].data.copy()
    bpy.context.scene.collection.objects.link(tip_cap)
    base, axis = tchain[0], unit(tchain[-1] - tchain[0])
    q = points(body)
    near = smooth((2.4 * THUMB_R - seg_dist(q, tchain)[0]) / (1.2 * THUMB_R))
    q = q - (near * 0.75 * np.maximum((q - base) @ axis - 0.02, 0))[:, None] * axis
    body.data.vertices.foreach_set("co", q.astype(np.float32).ravel())
    p0 = solve_centre(fchains, points(body), u)
    ph = math.radians(hand_dir + 90.0)
    xp = np.array([0, 0, -1.0])
    yp = np.array([-math.cos(ph), -math.sin(ph), 0.0])
    place = np.stack([xp, yp, np.cross(xp, yp)], axis=1)
    tilted = np.array([[c, 0, -s], [0, 1.0, 0], [s, 0, c]])
    A = place @ tilted * SCALE                              # grip = A (asset - p0)
    to_asset = np.linalg.inv(A)

    bones = [np.eye(4), forearm_bone(A)]
    r_pole = POLE_R / SCALE
    for f in range(4):
        angles, cost = finger_pose(fchains[f], p0, u, r_pole + FINGER_R * 0.95)
        say(f"finger {f}: bends", [round(math.degrees(a)) for a in angles], "cost", round(cost, 6))
        T, total = np.eye(4), 0.0
        for k, a in enumerate(angles):
            T = T @ about(rot((a, 0, 0)), fchains[f][k])
            bones.append(T)
    bones += [np.eye(4)] * 3                                # no thumb bones: see THUMB_PATH
    M = np.eye(4)
    M[:3, :3], M[:3, 3] = A, -A @ p0
    result = {}
    def finish(o, W, name=None):
        g = tp(M, skin(points(o), W, bones))
        add(o, g, name or o.name)

    def add(o, g, name):
        d = np.hypot(g[:, 0], g[:, 1]) - POLE_R
        say(f"{name}: {int((d < -0.003).sum())} points pressed out of the pole, deepest {d.min() * 1000:+.1f} mm")
        g = clear_pole(g)
        me = o.data.copy()
        me.name = "glove_" + name
        me.vertices.foreach_set("co", g.astype(np.float32).ravel())
        me.update()
        if name == "body":
            close_holes(me)
        n = bpy.data.objects.new("glove_" + name, me)
        bpy.context.scene.collection.objects.link(n)
        result[name] = n

    for o in [body, stitches] + others:
        W = skin_weights(points(o), fchains, tchain)
        W[:, 0] += W[:, 14:17].sum(1)
        W[:, 14:17] = 0
        finish(o, W)
    for i, o in enumerate(caps):
        W = np.zeros((len(o.data.vertices), 17))
        W[:, 4 + 3 * (i - 1)] = 1
        if i:
            finish(o, W)

    rest = tp(M, fchains[2])
    path = np.array([[r * math.cos(math.radians(a)), r * math.sin(math.radians(a)), z] for a, r, z in THUMB_PATH])
    pad = unit(A @ np.array([0.0, -1.0, 0.0]))
    cap = lay_thumb(tp(M, points(tip_cap)), rest, path, pad, rigid=True)
    add(tip_cap, cap, "cap_thumbtip")
    say("thumb path", path.round(3).tolist())
    looks = {"body": (CREAM, 0.55, 0.82, 0.75), "stitches": (tuple(k * 0.8 for k in CREAM), 0.5, 0.8, 1.0),
             "cuff": (CREAM, 0.6, 0.85, 1.2), "cuffstrip": (tuple(k * 0.93 for k in CREAM), 0.1, 0.85, 1.0),
             "strap": (tuple(k * 0.85 for k in CREAM), 0.5, 0.8, 1.0), "cap": (CAP_GREY, 0.6, 0.85, 1.0)}
    for name, n in result.items():
        mat = n.data.materials[0].copy()
        mat.name = "glove_" + name
        n.data.materials[0] = mat
        recolour(mat, n.data, *looks[name.split("_")[0]])

    wrist = tp(M, tp(bones[1], np.array([[0.035, -0.012, 0.03]])))[0]
    cuff = np.vstack([points(result["cuff"]), points(result["cuffstrip"])])
    body_me = result["body"].data
    result["thumb"] = thumb_tube(path, cap, body_me.materials[0], body_me.uv_layers[0].name)
    cuff_me = result["cuff"].data
    result["sleeve"], result["sleeve_far"] = sleeve(cuff, wrist, cuff_me.materials[0], cuff_me.uv_layers[0].name)


    say("wrist at", wrist.round(3).tolist())
    for o in [body, stitches] + caps + others + [tip_cap]:
        bpy.data.objects.remove(o)
    OUT_BLEND.parent.mkdir(parents=True, exist_ok=True)
    bpy.data.libraries.write(str(OUT_BLEND), set(result.values()), fake_user=True)
    say("saved", OUT_BLEND)
    return result


def append_glove(px, py, pz, path=OUT_BLEND):
    """Appends the saved glove and sleeve into the open scene: the pole at (px, py), the forefinger at height pz. The
    objects are unparented and linked to the scene collection, so they can be moved by their matrix_world."""
    with bpy.data.libraries.load(str(path), link=False) as (src, dst):
        dst.objects = [n for n in src.objects if n.startswith("glove_")]
    for o in dst.objects:
        o.use_fake_user = False
        bpy.context.scene.collection.objects.link(o)
        o.matrix_world = Matrix.Translation((px, py, pz))
    return list(dst.objects)


# --- check renders -------------------------------------------------------------------------------------------------

def node_material(name, colour, roughness, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*colour, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def render_checks(out, views, width=960):
    """The glove on a pole over a grey ground, lit from the left like blender.py's scenes."""
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 24
    sc.cycles.use_denoising = True
    sc.view_settings.view_transform = "Standard"
    sc.render.resolution_x, sc.render.resolution_y = width, width * 9 // 16
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=POLE_R, depth=1.1, location=(0, 0, -0.1))
    bpy.context.object.data.materials.append(node_material("pole", (0.55, 0.55, 0.57), 0.35, 1.0))
    bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 0, -1.27))
    bpy.context.object.data.materials.append(node_material("ground", (0.1, 0.1, 0.1), 0.95))
    world = bpy.data.worlds.new("w")
    sc.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.1, 0.1, 0.11, 1)
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 4.5
    towards = Vector((-0.88, -0.32, 0.34))
    sun.rotation_euler = towards.to_track_quat("Z", "Y").to_euler()
    sc.collection.objects.link(sun)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    every = {"scene": ((-0.14, -0.578, 0.278), 75, -27, -14), "left": ((-0.85, -0.1, 0.0), 45, 0, -83),
             "top": ((-0.08, -0.05, 0.85), 45, -90, 0),
             "plant": ((-0.11, -1.02, 0.34), 20, -18.5, -6),
             "near": ((-0.06, -0.5, 0.12), 45, -13, -5)}
    out.mkdir(parents=True, exist_ok=True)
    for name in views:
        loc, fov, pitch, yaw = every[name]
        cam.data.angle = math.radians(fov)
        cam.location = loc
        cam.rotation_euler = (math.radians(90 + pitch), 0, math.radians(yaw))
        sc.render.filepath = str(out / f"{name}.png")
        bpy.ops.render.render(write_still=True)


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--render", nargs="?", const=OUT_PNG.name, help="folder under raw/blender for check renders")
    parser.add_argument("--views", default="plant,near,scene")
    parser.add_argument("--tilt", type=float, default=TILT)
    parser.add_argument("--hand", type=float, default=HAND_DIR)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    build(args.tilt, args.hand)
    if args.render:
        render_checks(OUT_BLEND.parent / args.render, args.views.split(","))


if __name__ == "__main__":
    main()
