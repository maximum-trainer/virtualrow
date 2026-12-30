"""
The puppet crew: a jointed figure in a properly shaped single scull.

One rig, three builds (`--style`): neutral, male and female. They differ in
shoulders, jaw and brows only. Each GLB serves two looks, which the engine
picks between (`crewPalette.ts`):

    puppet  carved from wood, with a ball at every elbow, wrist and knee
    human   skin, and limbs without the balls

Hair and hats are siblings of which one or none is drawn, and the kit has long
sleeves and long trousers over the short ones. Node names say what paints them:

    *_Wood     the body's own material         (picker: timber or skin tone)
    *_Joint    the balls, on the puppet only   (with the timber)
    *_Trim     collar, bands, cuffs, sheer     (picker: trim)
    Torso_Spine, *Arm_Upper_Sleeve, *_Jacket   (picker: top; the last with long sleeves)
    Pelvis, *Thigh, *_Trouser                  (picker: shorts; the last with long trousers)

Metres, up +Y, beam +X. The figure faces +Z (the stern); the export turns the
scull half a turn about Y so the shipped bow is +Z, as `build_crew.py` does.
It is authored upright with its hands at mid-drive; `puppetRig.ts` mirrors the
joints of `skeleton()` below and `puppetRig.test.ts` holds the two together.

    python3 scripts/build_puppet.py <out-dir> [--style neutral|male|female|all]
    npm run build:assets                   # compress, palette, light rungs, manifest
"""
import argparse
import math
from pathlib import Path

import cadquery as cq
import numpy as np

from OCP.BRep import BRep_Builder
from OCP.gp import gp_Dir, gp_Pnt
from OCP.Poly import Poly_Triangle, Poly_Triangulation
from OCP.TopoDS import TopoDS_Face

import crew_body as cb
from crew_body import col, ellipsoid, path_loft, premesh, section_loft, sphere, two_bone

# --- rig: mirrored in src/lib/renderer/plan/puppetRig.ts ---------------------
GATE = (0.80, 0.34, 0.50)
OAR_DROOP_DEG = 10.0
GRIP_RADIUS = 0.70            # gate to the middle of the fist, horizontally
OAR_INBOARD = 0.79            # handles end short of each other: hands never cross
OAR_OUTBOARD = 1.98
WRIST = np.array([0.0, 0.016, -0.062])   # from the grip, oar square off
HIP_Y = 0.275
WAIST_Y = 0.395
NECK_Y = 0.765
SHOULDER = (0.170, 0.700)
HIP_HALF = 0.082
ANKLE = (0.095, 0.17, 0.78)
UPPER_ARM, FOREARM = 0.300, 0.268
THIGH, SHIN = 0.455, 0.430
HEAD_Y = 0.888

BLADE_LENGTH = 0.48
BLADE_TOP = ((0, .018), (.12, .042), (.30, .056), (.455, .058), (.48, .036))
BLADE_BOTTOM = ((0, -.016), (.06, -.06), (.15, -.12), (.26, -.16), (.40, -.17), (.462, -.160), (.48, -.128))

STYLES = {
    # `waist`, `hip`, `chest` scale the trunk; `cap` the shoulder of the shirt.
    # `fitted`: a sleeve that follows the arm, and how much stronger the arm in it is; without it the sleeve stands off.
    "neutral": dict(body="#C49468", joint="#6B4228", eyes="#1A1A1A", arm=.98, leg=1.0, head=(.99, 1, .99),
                    jaw=.93, brow=.0031, lips=1.06, neck=.93, hip=1.0, waist=.91, chest=.96, cap=.91, bust=0, fitted=1.20),
    "male": dict(body="#C49468", joint="#6B4228", eyes="#1A1A1A", arm=1.16, leg=1.08, head=(1.02, 1, 1.01),
                 jaw=1.16, brow=.0048, lips=.92, neck=1.14, hip=.95, waist=.97, chest=1.09, cap=1.02, bust=0, fitted=1.24),
    "female": dict(body="#C49468", joint="#6B4228", eyes="#1A1A1A", arm=.90, leg=1.0, head=(.97, 1, .98),
                   jaw=.88, brow=.0028, lips=1.12, neck=.86, hip=1.06, waist=.84, chest=.92, cap=.88, bust=1),
}
TOP, SHORTS, TRIM, SHOE, SOLE = "#1E3A5F", "#1E3A5F", "#F2F2F0", "#2A2A28", "#D8D8D4"
HULL, UNDER, DECK = "#E8E4D8", "#1E2A33", "#A97B4E"
METAL, BLACK, SEAT, LOOM, BLADE, GRIP = "#C8CCD0", "#1A1A1A", "#3E4348", "#2B2D30", "#C8102E", "#2E6B4A"
X = (1.0, 0.0, 0.0)
SIDES = (("Left", -1.0), ("Right", 1.0))


def v(*p):
    return np.array(p, float)


def skeleton():
    """Rest joints per side, metres, rig space."""
    out = {}
    for side, s in SIDES:
        grip = v(s * (GATE[0] - GRIP_RADIUS), GATE[1] + GRIP_RADIUS * math.tan(math.radians(OAR_DROOP_DEG)), GATE[2])
        shoulder = v(s * SHOULDER[0], SHOULDER[1], 0)
        wrist = grip + WRIST
        hip = v(s * HIP_HALF, HIP_Y, 0)
        ankle = v(s * ANKLE[0], ANKLE[1], ANKLE[2])
        out[side] = dict(
            s=s, shoulder=shoulder, elbow=two_bone(shoulder, wrist, UPPER_ARM, FOREARM, (s * 0.8, -0.5, -0.4)),
            wrist=wrist, grip=grip, hip=hip, ankle=ankle,
            knee=two_bone(hip, ankle, THIGH, SHIN, (s * 0.25, 1.0, 0.0)))
    return out


def upright(sections):
    """A loft up the Y axis: (y, half width, half depth[, z of its middle])."""
    y0, y1 = sections[0][0], sections[-1][0]
    return section_loft(v(0, y0, 0), v(0, y1, 0),
                        [((q[0] - y0) / (y1 - y0), q[1], q[2], 0.0, -(q[3] if len(q) > 3 else 0.0)) for q in sections], X)


def bone(a, b, t0, t1, radii, s=1.0):
    """A turned limb along a->b between t0 and t1; radii as (t, r) over the limb."""
    p, q = a + (b - a) * t0, a + (b - a) * t1
    return section_loft(p, q, [((t - t0) / (t1 - t0), r, r) for t, r in radii], (s, 0, 0))


def add(parent, shape, name, colour, coarse=False):
    parent.add(premesh(shape, coarse=coarse), name=name, color=col(colour))


def stretched(shape, kx, ky, kz):
    from OCP.gp import gp_GTrsf
    from OCP.BRepBuilderAPI import BRepBuilderAPI_GTransform
    gt = gp_GTrsf()
    for i, k in enumerate((kx, ky, kz)):
        gt.SetValue(i + 1, i + 1, k)
    return cq.Shape.cast(BRepBuilderAPI_GTransform(shape.wrapped, gt, True).Shape())


def torso_of(st):
    """The shirt's profile, with the figure's own shoulders, ribs and waist."""
    w, c = st["waist"], st["chest"]
    if st["bust"]:
        return [(0.335, .144 * (w + st["hip"]) / 2, .103), (0.40, .130 * w, .092), (0.50, .143 * (w + c) / 2, .094, .004), (0.56, .152 * c, .104, .012),
                (0.62, .160 * c, .118, .024), (0.675, .162 * c, .104, .012), (0.722, .130 * c, .074, -.004), (0.752, .060 * st["neck"], .055, -.004)]
    return [(0.335, .144 * (w + st["hip"]) / 2, .103), (0.40, .130 * w, .094 * w), (0.50, .143 * (w + c) / 2, .101, .006), (0.60, .160 * c, .110, .010),
            (0.67, .166 * c, .102, .005), (0.722, .130 * c, .074, -.004), (0.752, .060 * st["neck"], .055, -.004)]


def torso_band(profile, y0, y1, k):
    """A slice of the shirt itself, a little larger, so it cannot dip under it."""
    slab = cq.Workplane("XY").box(1, y1 - y0, 1).val().translate((0, (y0 + y1) / 2, 0))
    return stretched(upright(profile).intersect(slab), k, 1, k)


# The carved head, chin to crown: (y, half width, half depth, z of its middle), from its centre.
SKULL = [(-.112, .017, .016, .050), (-.101, .034, .034, .040), (-.077, .050, .055, .026), (-.045, .061, .071, .014), (-.010, .0695, .085, .006),
         (.025, .0735, .091, .002), (.055, .068, .084, 0), (.080, .047, .058, 0), (.093, .017, .021, 0)]
FACE_C = v(0, HEAD_Y - .002, .006)
HAIRSTYLES = ("Short", "Long", "Buzz", "Bun")


def build_face(st):
    """A carved head: jaw, nose, ears, painted eyes, brows and mouth, and every hairstyle."""
    kx, _, kz = st["head"]
    # The jaw's width is the figure's; it fades out by the cheekbones.
    jaw = lambda y: 1 + (st["jaw"] - 1) * float(np.interp(y, [-.101, -.030], [1, 0]))
    skull = [(y, w * kx * jaw(y), d * kz, z) for y, w, d, z in SKULL]
    c = FACE_C

    def face(x, y, proud=0.0):
        w, d, z = (float(np.interp(y, [q[0] for q in skull], [q[i] for q in skull])) for i in (1, 2, 3))
        return c + v(x, y, z + d * math.sqrt(max(1 - (x / w) ** 2, 0)) + proud)

    head = [upright([(c[1] + y, w, d, c[2] + z) for y, w, d, z in skull])]
    bridge, tip = face(0, .006, -.006), face(0, -.030, .010)
    head.append(section_loft(bridge, tip, [(0, .0065, .007), (.6, .0085, .010), (1, .0105, .009)], X))
    head.append(ellipsoid(.0125, .0085, .0095, tip - v(0, .001, .003)))
    head += [ellipsoid(.0085, .0215, .0140, c + v(sx * .0715 * kx, -.012, -.004)) for sx in (-1, 1)]
    parts = [("Head_Wood", cb.compound(head), st["body"])]
    parts.append(("Head_Eyes", cb.compound([ellipsoid(.0088, .0072, .0045, face(sx * .0285, -.002)) for sx in (-1, 1)]), st["eyes"]))
    brows = []
    for sx in (-1, 1):
        line = [face(sx * (.0165 + .026 * t), .0185 + .0048 * math.sin(math.pi * (.25 + .6 * t)), .0005) for t in np.linspace(0, 1, 6)]
        brows.append(path_loft(line, [(st["brow"] * k, .0028) for k in (.9, 1.1, 1.1, 1, .8, .45)], (0, 1, 0)))
    parts.append(("Hair_Brows", cb.compound(brows), "#2A2320"))
    smile = [face(x, -.0615 + 7 * x * x, -.0005) for x in np.linspace(-.019, .019, 7)]
    parts.append(("Head_Mouth", path_loft(smile, [(.0030 * st["lips"] * k, .0030) for k in (.35, .8, 1, 1.1, 1, .8, .35)], (0, 1, 0)), "#8E4A3C"))
    for style in HAIRSTYLES:
        parts.append((f"Hair_{style}_Carved", build_hair(style, skull, st.get("knot", (0, .012, -.098))), "#2A2320"))
    return parts


# The hairline seen from the side, (z, y) from the head's centre: forehead, temple, sideburn, over the ear, nape.
HAIRLINE = [(.2, .050), (.066, .053), (.034, .036), (.027, -.010), (.017, -.012), (.014, .009), (-.004, .015), (-.022, .007), (-.030, -.030), (-.048, -.078), (-.2, -.084)]


def build_hair(style, skull, tied):
    """Hair carved in one piece over the skull, cut back to the hairline; long hair is tied at `tied` from the head's centre."""
    c = FACE_C
    lift, top = {"Short": (.0085, .016), "Long": (.0095, .013), "Buzz": (.0035, .0035), "Bun": (.0065, .009)}[style]
    # Fuller toward the crown; a flat cap end instead of the skull's point.
    over = [(c[1] + y + (top if y > .05 else 0) * min(1, (y - .05) / .03 if y > .05 else 0), w + lift, d + lift, c[2] + z) for y, w, d, z in skull if y > -.09]
    crown = over[-1]
    over.append((crown[0] + .004, crown[1] * .45, crown[2] * .45, crown[3]))
    rows = [(cq.Vector(0, c[1] + y, c[2] + z)) for z, y in HAIRLINE + [(-.2, .3), (.2, .3)]]
    keep = cq.Solid.extrudeLinear(cq.Wire.makePolygon(rows + [rows[0]]), [], cq.Vector(.4, 0, 0)).translate(cq.Vector(-.2, 0, 0))
    out = [upright(over).intersect(keep)]
    if style == "Short":
        # Swept to one side over a parting.
        out.append(section_loft(c + v(.044, .078, .038), c + v(-.056, .050, .046), [(0, .012, .008), (.3, .036, .026), (.7, .034, .026), (1, .012, .010)], (0, 0, 1)))
    elif style == "Long":
        knot = c + v(*tied)
        out += [ellipsoid(.021, .019, .015, knot),
                path_loft([knot, knot + v(0, -.020, -.034), knot + v(0, -.080, -.044), knot + v(0, -.150, -.030)], [(.015, .013), (.027, .022), (.025, .019), (.006, .005)], X)]
    elif style == "Bun":
        out.append(ellipsoid(.034, .032, .031, c + v(0, .064, -.088)))
    return cb.compound(out)


def ring_mesh(p, closed=True):
    """A smooth face through rings of points, `p[ring][around]`, with exactly these triangles:
    the kernel's own mesher spends 68,000 on a wavy brim. Open rings make a patch."""
    m, n, _ = p.shape
    along = np.gradient(p, axis=0)
    around = np.roll(p, -1, 1) - np.roll(p, 1, 1) if closed else np.gradient(p, axis=1)
    normal = np.cross(along, around)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    mesh = Poly_Triangulation(m * n, 2 * (m - 1) * (n if closed else n - 1), False)
    mesh.AddNormals()
    at = lambda i, k: i * n + k % n + 1
    for i in range(m):
        for k in range(n):
            mesh.SetNode(at(i, k), gp_Pnt(*map(float, p[i, k])))
            mesh.SetNormal(at(i, k), gp_Dir(*map(float, normal[i, k])))
    quads = [(at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)) for i in range(m - 1) for k in range(n if closed else n - 1)]
    for q, (a, b, c, d) in enumerate(quads):
        mesh.SetTriangle(2 * q + 1, Poly_Triangle(a, b, c))
        mesh.SetTriangle(2 * q + 2, Poly_Triangle(a, c, d))
    face = TopoDS_Face()
    BRep_Builder().MakeFace(face, mesh)
    return cq.Face(face)


def fitted_hat(kind, st):
    """A cap, visor, beanie or (the coach's) boonie shaped over the figure's own head: high on the forehead, low at the nape."""
    # Room for the hair, and the top of it.
    c, room, top = FACE_C, .0135, .122
    kx, _, kz = st["head"]
    rows = [(y, w * kx, d * kz, z) for y, w, d, z in SKULL]
    ys = [q[0] for q in rows]
    widest = max(rows, key=lambda q: q[1])[0]
    at = lambda y: [float(np.interp(y, ys, [q[i] for q in rows])) for i in (1, 2, 3)]

    def shell(lift, crown):
        """The head's outline let out by `lift`, under a dome that ends at `crown`."""
        out = []
        for y in [*np.linspace(-.060, widest, 6), *(widest + (crown - widest) * np.array([.22, .44, .64, .80, .91, .975, .998]))]:
            w, d, z = at(min(y, widest))
            k = (1 - (max(y - widest, 0) / (crown - widest)) ** 2.2) ** (1 / 2.2)
            out.append((c[1] + y, (w + lift) * k, (d + lift) * k, c[2] + z))
        return upright(out)

    def between(solid, front, back, height):
        """The part of `solid` from the line through `front` (at the brow) and `back` (at the nape), `height` up."""
        rise = lambda z: front + (back - front) * (.1 - z) / .2
        ends = [(-.2, rise(-.2)), (.2, rise(.2)), (.2, rise(.2) + height), (-.2, rise(-.2) + height)]
        rows_ = [cq.Vector(0, c[1] + y, c[2] + z) for z, y in ends]
        slab = cq.Solid.extrudeLinear(cq.Wire.makePolygon(rows_ + [rows_[0]]), [], cq.Vector(.4, 0, 0)).translate(cq.Vector(-.2, 0, 0))
        return solid.intersect(slab)

    def brim(front, reach):
        w, d, z = at(front)
        a, b = c + v(0, front + .010, z + .030), c + v(0, front - .014, z + d + room + reach)
        return section_loft(a, b, [(0, w * .96, .0035), (.45, w * .96, .0035), (.72, w * .84, .0032), (.90, w * .62, .0030), (1, w * .34, .0026)], X)

    if kind == "Cap":
        return [between(shell(room, top), .046, .004, .3), brim(.046, .050), ellipsoid(.0065, .0045, .0065, c + v(0, top, at(widest)[2]))]
    if kind == "Boonie":
        # A field hat: a low crown in two panels with a flat top, close to the head (the hair under it is cut away),
        # a short soft brim, a belt sewn down into loops, a patch. Tall, domed and stiff it is a pith helmet.
        w, d, z = at(.026)
        w, d, up, height = w + .0085, d + .0085, .026, .083
        turn = np.linspace(0, 2 * math.pi, 48, endpoint=False)

        def on(t, out, y, scale=1.0, tilt=1.0):
            """A point `out` from the hatband at angle `t`, `y` up; worn like the caps, up at the brow."""
            return (math.cos(t) * (w * scale + out), c[1] + up + .020 * math.sin(t) * tilt + y, c[2] + z + math.sin(t) * (d * scale + out))

        def crown(t, y, lift=0.0):
            # Straight sides, a soft edge, a flat top; the cloth gives a little.
            k = float(np.interp(y / height, [0, .40, .66, .82, .92, .98, 1], [1, .985, .950, .895, .80, .62, .35]))
            return on(t, lift + .0016 * math.sin(5 * t + 1) * min(y / .03, 1) * k * k, y, k, k * (1 - .7 * max(y, 0) / height))

        seam = .044
        levels = [(-.008, .0014), (.012, .0014), (.030, .0014), (seam - .001, .0014), (seam, 0), *((height * q, 0) for q in (.60, .66, .74, .82, .88, .92, .955, .98, 1))]
        rows_ = [[crown(t, y, lift) for t in turn] for y, lift in levels]
        rows_.append([on(t, 0, height + .0005, .02, .006) for t in turn])
        # The brim falls at the sides, lifts at the brow and nape, and ripples, as cloth does.
        wave = lambda t, q: max(q, 0) / .042 * (.0045 * math.sin(3 * t + .8) - .0085 * math.cos(2 * t + .25))
        profile = [(-.004, .004), (.012, .0010), (.028, -.0045), (.040, -.0090), (.0420, -.0110), (.0395, -.0118), (.027, -.0075), (.011, -.0025), (-.004, .001)]
        brim_ = [[on(t, q, y + wave(t, q)) for t in turn] for q, y in profile]
        # Twelve tacks: between them the webbing stands off the crown.
        belt = [[crown(t, y, q + (.0040 * (.5 - .5 * math.cos(12 * t)) if q > .001 else 0)) for t in np.linspace(0, 2 * math.pi, 72, endpoint=False)]
                for q, y in [(-.002, .006), (.0036, .006), (.0044, .008), (.0046, .014), (.0044, .020), (.0036, .022), (-.002, .022)]]
        # On the front quarter, its edges turned down to the cloth.
        patch = [[crown(t, y, .0036 if 0 < i < 6 and 0 < k < 6 else 0) for k, t in enumerate([.72, .725, .80, .92, 1.04, 1.115, 1.12])]
                 for i, y in enumerate([.0265, .027, .034, .042, .049, .0545, .055])]
        return [ring_mesh(np.array(crowned)) for crowned in (rows_, brim_, belt)] + [ring_mesh(np.array(patch), closed=False)]
    if kind == "Visor":
        return [between(shell(room - .001, top + .02), .042, .022, .026), brim(.044, .052)]
    return [between(shell(room + .001, top + .012), .050, -.004, .3), between(shell(room + .0065, top + .03), .040, -.014, .034)]


def build_hats(st):
    out = []
    for hat, names in (("Cap", ("Crown", "Brim", "Button")), ("Visor", ("Band", "Brim")), ("Beanie", ("Dome", "Cuff"))):
        sub = cq.Assembly(name=f"Hat_{hat}")
        for shape, nm in zip(fitted_hat(hat, st), names):
            sub.add(shape, name=f"Hat_{hat}_{nm}", color=col("#1A1A1A"))
        out.append(sub)
    return out


def build_shoe(ankle, s, up=(0, .66, .75)):
    """A shoe on the foot plate: heel low, toes up toward the stern. `up` is where the toes point."""
    up = v(*up)
    heel, toe = ankle + v(0, -.050, -.022), ankle + v(0, -.050, -.022) + up / np.linalg.norm(up) * .245
    z = (toe - heel) / np.linalg.norm(toe - heel)
    n = np.cross(z, v(1, 0, 0))          # out of the sole, toward the shin
    n = n if n[1] > 0 else -n
    sign = float(np.sign(np.dot(np.cross(z, v(s, 0, 0)), n)))
    upper = section_loft(heel, toe, [
        (0, .030, .034, 0, sign * .012), (.18, .036, .044, 0, sign * .018), (.5, .042, .032, 0, sign * .008),
        (.82, .042, .023, 0, sign * .001), (1, .026, .013, 0, -sign * .004)], (s, 0, 0))
    collar = section_loft(ankle + v(0, -.030, .004), ankle + v(0, .020, -.008), [(0, .036, .040), (1, .035, .038)], (s, 0, 0))
    sole = section_loft(heel - n * .026 - z * .006, toe - n * .018 + z * .004, [(0, .031, .007), (.5, .045, .007), (1, .027, .006)], (s, 0, 0))
    strap = section_loft(heel + z * .100 + n * .004, heel + z * .132 + n * .003, [(0, .0455, .0400), (1, .0460, .0360)], (s, 0, 0))
    return cb.compound([upper, collar]), sole, strap


def figure(name, j=None, own=None):
    """The dressed figure on the rowing joints, or on another pose's with its `own` style (`build_coach.py`)."""
    st = {**STYLES[name], **(own or {})}
    j = j or skeleton()
    ak, lk = st["arm"], st["leg"]
    hk, ck, nk = st["hip"], st["cap"], st["neck"]
    profile = torso_of(st)
    rower = cq.Assembly(name="Rower")

    torso = cq.Assembly(name="Rower_Torso")
    add(torso, upright([(.198, .100 * hk, .072), (.235, .142 * hk, .102), (.30, .150 * hk, .108), (.365, .138 * (hk + st["waist"]) / 2, .100), (.41, .118 * st["waist"], .086)]), "Pelvis", SHORTS)
    add(torso, upright(profile), "Torso_Spine", TOP)
    yoke = section_loft(v(-SHOULDER[0], SHOULDER[1], 0), v(SHOULDER[0], SHOULDER[1], 0),
                        [(0, .054 * ck, .056 * ck), (.22, .050 * ck, .066 * ck), (.5, .046, .068), (.78, .050 * ck, .066 * ck), (1, .054 * ck, .056 * ck)], (0, 1, 0))
    add(torso, yoke, "Torso_Shoulders", TOP)
    add(torso, torso_band(profile, .505, .550, 1.025), "Torso_Band_Trim", TRIM, coarse=True)
    # A low band round the neck that stands off the shirt: sunk along it, its edge tore.
    out = .004 * st["bust"]
    add(torso, upright([(.738, .071 * nk + 2 * out, .0690 + out, -.002), (.748, .069 * nk + 2 * out, .0675 + out, -.002), (.764, .058 * nk + out, .0575 + out, -.002), (.768, .053 * nk + out, .0525 + out, -.002)]), "Torso_Collar_Trim", TRIM)
    add(torso, upright([(.735, .056 * nk, .052, -.004), (.775, .043 * nk, .042, -.002), (.835, .041 * nk, .044, .002)]), "Neck_Wood", st["body"])
    for nm, shape, colour in build_face(st):
        add(torso, shape, nm, colour)
    hats = cq.Assembly(name="Hat")
    for sub in build_hats(st):
        hats.add(sub)
    torso.add(hats)
    rower.add(torso)

    for side, _ in SIDES:
        q, s = j[side], j[side]["s"]
        arm = cq.Assembly(name=f"Rower_{side}Arm")
        sh, el, wr, gr = q["shoulder"], q["elbow"], q["wrist"], q["grip"]
        axis = (el - sh) / np.linalg.norm(el - sh)
        fit = st.get("fitted")
        # The bare upper arm; a strong one swells at the shoulder and the biceps and is the same at the elbow.
        ub = [(.0, .043), (.30, .0425), (.50, .0425), (.68, .0385), (.85, .0340)] if fit else None
        upper = [(t, r * ak * (1 + (fit - 1) * (1 - t))) for t, r in ub] if fit else None
        # Cloth lies 5 mm off the arm it covers.
        arm_r = (lambda t: float(np.interp(t, [q[0] for q in upper], [q[1] for q in upper])) + .005) if fit else None
        cap = sphere((.0555 if fit else .060) * ck, sh)
        sleeve = section_loft(sh - axis * .012, sh + (el - sh) * .50, [(0, .058 * ck, .060 * ck), (.35, .058 * ck, .059 * ck), (.8, .054 * ck, .055 * ck), (1, .057 * ck, .058 * ck)], (s, 0, 0))
        if fit:
            sleeve = section_loft(sh - axis * .012, sh + (el - sh) * .50, [(0, .0545 * ck, .0555 * ck), (.30, max(.0525 * ck, arm_r(.15)), max(.0535 * ck, arm_r(.15))), (.65, arm_r(.32) + .001, arm_r(.32) + .001), (1, arm_r(.5), arm_r(.5))], (s, 0, 0))
        add(arm, cb.compound([cap, sleeve]), f"{side}Arm_Upper_Sleeve", TOP)
        cuff = section_loft(sh + (el - sh) * .465, sh + (el - sh) * .515, [(0, .0585 * ck, .0595 * ck), (1, .0595 * ck, .0605 * ck)], (s, 0, 0))
        if fit:
            cuff = section_loft(sh + (el - sh) * .468, sh + (el - sh) * .508, [(0, arm_r(.468) + .0032, arm_r(.468) + .0032), (1, arm_r(.508) + .0032, arm_r(.508) + .0032)], (s, 0, 0))
        add(arm, cuff, f"{side}Arm_Upper_Trim", TRIM, coarse=not fit)
        bare = [*((t, q) for t, q in upper if t >= .30), (.985, .031 * ak)] if fit else [(.30, .037 * ak), (.55, .038 * ak), (.8, .034 * ak), (.985, .031 * ak)]
        fore = [(.02, .031 * ak), (.25, .0365 * ak), (.65, .0285 * ak), (.99, .0215 * ak)]
        add(arm, bone(sh, el, .30, .985, bare, s), f"{side}Arm_Upper_Wood", st["body"])
        # The elbow, wrist and knee are carved in one with the limb below; the puppet's balls sit over them.
        fused = lambda shape, *balls: cb.compound([shape, *(sphere(q, at) for q, at in balls)])
        add(arm, fused(bone(el, wr, .02, .99, fore, s), (.0312 * ak, el), (.0216 * ak, wr)), f"{side}Arm_Fore_Wood", st["body"])
        add(arm, sphere(.0385 * ak, el), f"{side}Arm_Fore_Joint", st["joint"])
        add(arm, sphere(.0275 * ak, wr), f"{side}Hand_Joint", st["joint"])
        # Long sleeves: loose at the elbow, over its ball, and closed at the wrist.
        loose = .0425 * ak
        hem = (arm_r(.42) if fit else .054 * ck) + .003
        add(arm, bone(sh, el, .42, .99, [(.42, hem), (.62, max(hem * .94, loose)), (.99, loose)], s), f"{side}Arm_Upper_Jacket", TOP)
        add(arm, fused(bone(el, wr, .01, .93, [(.01, loose), (.28, .0435 * ak), (.65, .0365 * ak), (.93, .0305 * ak)], s), (loose, el)), f"{side}Arm_Fore_Jacket", TOP)
        # The hand is shaped on a handle across the boat, then turned with the pose.
        wr = gr + WRIST
        def around(deg, r):
            t = math.radians(deg)
            return gr + v(0, math.sin(t), -math.cos(t)) * r
        # A palm, and four fingers closed round the handle.
        palm = path_loft([wr + v(0, 0, -.004), wr + v(0, .004, .014), around(52, .034), around(84, .031)],
                         [(.021 * ck, .017), (.031 * ck, .016), (.037 * ck, .0135), (.036 * ck, .010)], X)
        fingers = [path_loft([around(66, .030) + v(x, 0, 0), around(100, .0325) + v(x, 0, 0), around(150, .031) + v(x, 0, 0), around(205, .030) + v(x, 0, 0), around(262 - 10 * abs(i - 1.4), .029) + v(x, 0, 0)],
                             [(.0090 * ck, .008), (.0094 * ck, .0088), (.0092 * ck, .0085), (.0088 * ck, .008), (.0066 * ck, .005)], X)
                   for i, x in enumerate(np.array([-.0285, -.0095, .0095, .0285]) * ck)]
        thumb = path_loft([wr + v(-s * .018, -.004, .012), around(-14, .034) + v(-s * .030, 0, 0), around(-55, .031) + v(-s * .028, 0, 0), around(-86, .030) + v(-s * .024, 0, 0)],
                          [(.013, .012), (.013, .011), (.012, .010), (.007, .005)], X)
        hand = cb.compound([palm, *fingers, thumb])
        add(arm, hand.moved(q["hand"]) if "hand" in q else hand, f"{side}Hand_Wood", st["body"])
        rower.add(arm)

        leg = cq.Assembly(name=f"Rower_{side}Leg")
        hip, kn, an = q["hip"], q["knee"], q["ankle"]
        thigh_axis = (kn - hip) / np.linalg.norm(kn - hip)
        short = section_loft(hip - thigh_axis * .03, hip + (kn - hip) * .58, [(0, .066 * hk, .074), (.2, .078 * hk, .084), (.6, .074 * lk, .078 * lk), (.92, .064 * lk, .067 * lk), (1, .0635 * lk, .0665 * lk)], (s, 0, 0))
        add(leg, short, f"{side}Thigh", SHORTS)
        add(leg, bone(hip, kn, .35, .985, [(.35, .060 * lk), (.6, .057 * lk), (.8, .050 * lk), (.985, .044 * lk)], s), f"{side}Thigh_Wood", st["body"])
        add(leg, fused(bone(kn, an, .015, .97, [(.015, .043 * lk), (.28, .049 * lk), (.55, .041 * lk), (.8, .031 * lk), (.97, .027 * lk)], s), (.0445 * lk, kn)), f"{side}Shin_Wood", st["body"])
        add(leg, sphere(.0525 * lk, kn), f"{side}Knee_Joint", st["joint"])
        # Long trousers, over the knee's ball and down to the shoe.
        knee_r = .0565 * lk
        add(leg, bone(hip, kn, .50, .99, [(.50, .0690 * lk), (.75, .0635 * lk), (.99, knee_r)], s), f"{side}Thigh_Trouser", SHORTS)
        add(leg, fused(bone(kn, an, .01, .95, [(.01, knee_r), (.28, .0575 * lk), (.55, .0510 * lk), (.8, .0440 * lk), (.95, .0420 * lk)], s), (knee_r, kn)), f"{side}Shin_Trouser", SHORTS)
        add(leg, bone(kn, an, .74, .97, [(.74, .0375 * lk), (.80, .0350 * lk), (.97, .0315 * lk)], s), f"{side}Shin_Trim", TRIM, coarse=True)
        shoe, sole, strap = build_shoe(an, s, q.get("toes", (0, .66, .75)))
        add(leg, shoe, f"{side}Foot", SHOE)
        add(leg, sole, f"{side}Foot_Sole", SOLE, coarse=True)
        add(leg, strap, f"{side}Foot_Trim", TRIM, coarse=True)
        rower.add(leg)
    return rower


# --- the scull ---------------------------------------------------------------
HALF_LENGTH = 4.10
SHEER_Y = 0.085


def half_beam(z):
    return max(.140 * (1 - abs(z / HALF_LENGTH) ** 2.3) ** .85, .006)


def keel_y(z):
    # The last half metre sweeps up to a fine stem, clear of the water.
    t = min(max((abs(z) - 3.5) / .6, 0), 1)
    return -.112 + .080 * abs(z / HALF_LENGTH) ** 2.6 + .066 * t * t * (3 - 2 * t)


def loft_wires(make):
    zs = [-4.10, -4.0, -3.9, -3.7, -3.2, -2.5, -1.7, -.85, 0, .85, 1.7, 2.5, 3.2, 3.7, 3.9, 4.0, 4.10]
    return cq.Solid.makeLoft([make(z) for z in zs], False)


def hull_wire(z):
    b, k = half_beam(z), keel_y(z)
    side = [(b * .985, SHEER_Y), (b, SHEER_Y * .45), (b * .93, k * .18), (b * .62, k * .74), (0, k)]
    pts = [cq.Vector(x, y, z) for x, y in side] + [cq.Vector(-x, y, z) for x, y in reversed(side[:-1])]
    return cq.Wire.assembleEdges([cq.Edge.makeSpline(pts), cq.Edge.makeLine(pts[-1], pts[0])])


def deck_wire(z):
    b = half_beam(z) * .985
    crown = SHEER_Y + .004 + .026 * b / .14
    a, m, c = cq.Vector(b, SHEER_Y, z), cq.Vector(0, crown, z), cq.Vector(-b, SHEER_Y, z)
    return cq.Wire.assembleEdges([cq.Edge.makeThreePointArc(a, m, c), cq.Edge.makeLine(c, a)])


def slab(y0, y1):
    return cq.Workplane("XY").box(1, y1 - y0, 9).val().translate((0, (y0 + y1) / 2, 0))


def well(hw, z0, z1, y0, y1, r):
    """A cockpit-shaped prism: square at the stern, drawn to a point toward the bow."""
    return (cq.Workplane("XZ", origin=(0, y1, 0)).moveTo(-hw, z1).lineTo(hw, z1).lineTo(hw, z0 + .18).lineTo(.02, z0)
            .lineTo(-.02, z0).lineTo(-hw, z0 + .18).close().extrude(y1 - y0).edges("|Y").fillet(r).val())


def box(w, h, d, c):
    return cq.Workplane("XY").box(w, h, d).val().translate(tuple(float(q) for q in c))


def strut(a, b, r):
    a, b = np.asarray(a, float), np.asarray(b, float)
    length = float(np.linalg.norm(b - a))
    return cq.Solid.makeCylinder(r, length, cq.Vector(*a), cq.Vector(*((b - a) / length)))


def blade(s):
    """The spoon: the hatchet outline, bent toward the drive face (the stern)."""
    wires = []
    for u in (0, .03, .06, .12, .18, .26, .34, .41, .455, .472, .48):
        top = float(np.interp(u, *zip(*BLADE_TOP)))
        low = float(np.interp(u, *zip(*BLADE_BOTTOM)))
        x = s * (OAR_OUTBOARD - BLADE_LENGTH + u)
        t = .0065 - .003 * u / BLADE_LENGTH
        z = .050 * (u / BLADE_LENGTH) ** 2
        # The edges reach further toward the drive face than the middle: a spoon, not a plate.
        mid, cup = (top + low) / 2, .016 * min(1, u / .2)
        rows = [(top, cup), (mid, 0), (low, cup)]
        pts = [cq.Vector(x, y, z + c + t) for y, c in rows] + [cq.Vector(x, y, z + c - t) for y, c in reversed(rows)]
        wires.append(cq.Wire.makePolygon(pts + [pts[0]]))
    return cq.Solid.makeLoft(wires, True)


def oar(side, s):
    a = cq.Assembly(name=f"{side}Oar")
    ax = lambda x: v(s * x, 0, 0)
    add(a, section_loft(ax(-.66), ax(OAR_OUTBOARD - BLADE_LENGTH * .72), [(0, .0175, .0175), (.35, .0185, .0185), (.8, .0150, .0150), (1, .0105, .0105)], (0, 1, 0)), f"{side}Oar_Shaft", LOOM)
    add(a, section_loft(ax(-OAR_INBOARD), ax(-.65), [(0, .0180, .0180), (.5, .0190, .0190), (1, .0185, .0185)], (0, 1, 0)), f"{side}Oar_Grip", GRIP)
    a.add(blade(s), name=f"{side}Oar_Blade", color=col(BLADE))
    a.add(cb.compound([strut(ax(-.10), ax(.16), .0225), strut(ax(-.040), ax(-.026), .036)]), name=f"{side}Oar_Collar", color=col(BLACK))
    # The gate turns with the oar but does not feather with it.
    parts = [box(.045, .010, .058, (0, -.030, 0)), box(.045, .010, .058, (0, .032, 0)), box(.045, .066, .009, (0, .001, .027)), box(.045, .066, .009, (0, .001, -.027))]
    a.add(cb.compound(parts), name=f"{side}Oar_Gate", color=col(BLACK))
    return a


def scull():
    a = cq.Assembly(name="scull")
    hull = loft_wires(hull_wire)
    opening = well(.108, -.86, 1.17, .012, .20, .012)
    flank = hull.intersect(slab(-.045, .2)).cut(opening)
    a.add(flank, name="Hull", color=col(HULL))
    a.add(hull.intersect(slab(-.3, -.045)), name="Hull_Underside", color=col(UNDER))
    band = hull.intersect(slab(.050, .064)).cut(opening)
    a.add(stretched(band, 1.02, 1, 1), name="Sheer_Trim", color=col(TRIM))
    a.add(loft_wires(deck_wire).cut(opening), name="Deck", color=col(DECK))
    a.add(well(.107, -.85, 1.165, .006, .018, .010), name="Cockpit", color=col("#7A4E2D"))
    # The slide deck, its tracks, and the rolling seat.
    a.add(box(.17, .100, .98, (0, .064, .07)), name="SlideDeck", color=col(DECK))
    for side, sx in (("L", -.075), ("R", .075)):
        a.add(box(.016, .012, .90, (sx, .120, .09)), name=f"Track_{side}", color=col(METAL))
    seat = cq.Assembly(name="Seat")
    pan = cq.Workplane("XZ", origin=(0, .196, 0)).rect(.27, .22).extrude(.024).edges("|Y").fillet(.05).edges("<Y or >Y").fillet(.007).val()
    for sx in (-1, 1):
        pan = pan.cut(ellipsoid(.042, .009, .046, (sx * .058, .197, -.012)))
    add(seat, pan, "Seat_Pan", SEAT)
    seat.add(cb.compound([box(.19, .012, .020, (0, .160, z)) for z in (-.07, .07)] + [strut((sx - .006, .139, z), (sx + .006, .139, z), .014) for sx in (-.075, .075) for z in (-.07, .07)]),
             name="Seat_Carriage", color=col(BLACK))
    a.add(seat)
    # The foot plate under the shoes, on two bars.
    d = v(0, .66, .75) / math.hypot(.66, .75)
    n = v(0, .75, -.66) / math.hypot(.66, .75)
    c = v(0, ANKLE[1] - .050, ANKLE[2] - .022) + d * .115 - n * .037
    a.add(box(.235, .010, .270, (0, 0, 0)).rotate((0, 0, 0), (1, 0, 0), -math.degrees(math.atan2(.66, .75))).translate(tuple(c)), name="FootStretcher", color=col(BLACK))
    a.add(cb.compound([strut((sx, .088, .80), (sx, .190, .925), .006) for sx in (-.112, .112)]), name="Stretcher_Bars", color=col(METAL))
    # The splashboard, a V on the bow deck ahead of the cockpit.
    wings = []
    for s in (-1, 1):
        wings.append(section_loft(v(0, .130, -1.02), v(s * .124, .110, -.66), [(0, .004, .030), (1, .004, .016)], (0, 0, 1)))
    a.add(cb.compound(wings), name="Splashboard_Trim", color=col(TRIM))
    a.add(cq.Workplane("XY").sphere(.024).val().translate((0, .060, -4.11)), name="BowBall", color=col("#F2F2F0"))
    a.add(box(.004, .10, .14, (0, -.135, 2.6)), name="Fin", color=col(BLACK))

    gx, gy, gz = GATE
    for side, s in SIDES:
        rig = cq.Assembly(name=f"{side}Rigger")
        wing = [v(s * gx, gy - .062, gz), v(s * .74, gy - .070, gz - .13), v(s * .58, gy - .086, gz - .42), v(s * .34, gy - .112, -.32), v(s * .14, gy - .124, -.435), v(0, gy - .126, -.45)]
        add(rig, path_loft(wing, [(.014, .010), (.018, .011), (.022, .011), (.024, .011), (.026, .012), (.026, .012)], (0, 0, 1)), f"{side}Rig_Stay1", METAL)
        feet = [strut(v(s * .100, .205, -.43), v(s * .124, .088, -.47), .009), strut(v(s * .16, .212, -.41), v(s * .128, .088, -.33), .009)]
        rig.add(cb.compound(feet), name=f"{side}Rig_Stay2", color=col(METAL))
        rig.add(strut(v(s * gx, gy - .064, gz), v(s * .128, .090, .74), .007), name=f"{side}Rig_Stay3", color=col(METAL))
        rig.add(cb.compound([strut(v(s * gx, gy - .075, gz), v(s * gx, gy - .034, gz), .013), strut(v(s * (gx + .030), gy - .045, gz), v(s * (gx + .030), gy + .055, gz), .006)]), name=f"{side}Gate", color=col(METAL))
        a.add(rig)
        o = oar(side, s)
        o.loc = cq.Location(cq.Vector(s * gx, gy, gz), cq.Vector(0, 0, 1), -s * OAR_DROOP_DEG)
        a.add(o)
    return a


def export(style, out):
    boat = scull()
    boat.add(figure(style))
    root = cq.Assembly(name="scull_root")
    root.add(boat, loc=cq.Location(cq.Vector(0, 0, 0), cq.Vector(1, 0, 0), 90) * cq.Location(cq.Vector(0, 0, 0), cq.Vector(0, 1, 0), 180))
    glb = out / f"scull-puppet-{style}.glb"
    root.export(str(glb), tolerance=.02, angularTolerance=.35)
    print(f"{glb}: {glb.stat().st_size / 1024:.0f} KB")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument("out")
    parser.add_argument("--style", choices=(*STYLES, "all"), default="all")
    parser.add_argument("--joints", action="store_true", help="print the rest joints puppetRig.ts mirrors, and stop")
    args = parser.parse_args()
    if args.joints:
        for side, q in skeleton().items():
            print(side, {k: [round(float(x), 5) for x in p] for k, p in q.items() if k != "s"})
        return
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for style in STYLES if args.style == "all" else (args.style,):
        export(style, out)


if __name__ == "__main__":
    main()
