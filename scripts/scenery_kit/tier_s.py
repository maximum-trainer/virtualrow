"""Tier S: what stands along a street or a path (`way-furniture`): parked cars, a fingerpost, road signs.

Cars are 4 to 5 m long, seen from a boat 30 m off or more: a body with a
waist, a glazed cabin that narrows upward, wheels set in dark arches, lamps.
Their length runs along X with the nose at +X, wheels on Z=0."""
import cadquery as cq  # noqa: F401
import math

from .config import LOD
from .core import (  # noqa: F401
    box,
    cyl,
)

CAR_GLASS = "#1C242B"
CAR_TYRE = "#1A1A1A"
CAR_SILL = "#2A2A2A"
CAR_HUB = "#8A9096"
CAR_LAMP = "#F2F2F0"
CAR_TAIL = "#A8201E"

SIGN_POST = "#8A9096"
SIGN_WHITE = "#F2F2F0"
SIGN_BLUE = "#1E4F8A"
SIGN_RED = "#A8201E"
FINGER_WOOD = "#6E5A42"
FINGER_ARM = "#D8C48A"


def _prism(profile, width):
    """The (x, z) outline, `width` wide across Y, centred."""
    return cq.Workplane("XZ").polyline(profile).close().extrude(width / 2, both=True)


def _faces(quads):
    """Triangles and quads, wound outward, as one shell."""
    made = []
    for q in quads:
        pts = [v for i, v in enumerate(q) if v != q[i - 1]]
        for i in range(1, len(pts) - 1):
            tri = [cq.Vector(*pts[0]), cq.Vector(*pts[i]), cq.Vector(*pts[i + 1])]
            if (tri[1] - tri[0]).cross(tri[2] - tri[0]).Length > 1:
                made.append(cq.Face.makeFromWires(cq.Wire.makePolygon(tri, close=True)))
    return cq.Compound.makeCompound(made)


def _line(points, x):
    """The height of the polyline `points` (x falling) at x."""
    if x >= points[0][0]:
        return points[0][1]
    for (x0, z0), (x1, z1) in zip(points, points[1:]):
        if x >= x1:
            return z1 if x0 == x1 else z0 + (z1 - z0) * (x0 - x) / (x0 - x1)
    return points[-1][1]


ARCH_R = 385
WHEEL_R = 325
# A car past 120 m (`--lod lod1`): the same shell without arches, pillars or trim.
FAR = LOD == "lod1"


def _car(paint, half, belt, roof, glass, pillars, wheels, roof_half, solid=None, bed=None, lift=0):
    """A parked car as one lofted shell, nose at +X.

    `half` is the plan's half width, `belt` the height the windows start at
    (the bonnet and the boot where there is no cabin), both along x from nose
    to tail. `roof` is the cabin's outline from the foot of the windscreen to
    the foot of the rear window; `glass` says for each of its steps whether
    the slope is a window. `pillars` are the x where the side glass is
    interrupted, `solid` a stretch (front, back) without any. `bed` is a pickup's open tray (front, back, depth)."""
    nose, tail = half[0][0], half[-1][0]
    cowl, rear = roof[0][0], roof[-1][0]
    # Arches shape only what is under the shoulder, pillars and roof only what
    # is over it: each half has its own steps, and they share the straight
    # line between them.
    both = {x for x, _ in half} | {x for x, _ in belt}
    under, over = set(both), ({x for x, _ in belt} if FAR else both) | {x for x, _ in roof} | set(solid or ())
    for x in () if FAR else pillars:
        over |= {x - 45, x + 45}
    for w in () if FAR else wheels:
        under |= {w + s * d for s in (-1, 1) for d in (0, 210, ARCH_R - 25, ARCH_R + 4)}
    if bed:
        over |= {bed[0], bed[1]} if FAR else {bed[0], bed[0] - 40, bed[1], bed[1] + 40}

    def ring(x):
        h, b = _line(half, x), _line(belt, x)
        low = 210 + lift
        for w in () if FAR else wheels:
            d = abs(x - w)
            if d <= ARCH_R:
                low = max(low, WHEEL_R + math.sqrt(ARCH_R * ARCH_R - d * d))
        end = max(0, 1 - min(nose - x, x - tail) / 260)
        low = low + 60 * end
        z1 = max(400 + lift, low + 20)
        z2 = max(640 + lift, low + 45)
        z3 = max(b - 70, z2 + 15)
        side = [(h - 60, low), (h - 14, z1), (h, z2), (h - 10, z3), (h - 62, max(b, z3 + 10))]
        b = side[-1][1]
        if bed and bed[1] <= x <= bed[0]:
            deep = 0 if FAR or x in (bed[0], bed[1]) else bed[2]
            top = [(h - 120, b), (h - 122, b - deep), (0, b - deep)]
        elif rear < x < cowl:
            z = _line(roof, x)
            t = max(0.0, min(1.0, (z - b) / 420))
            rh = (h - 80) + (roof_half - (h - 80)) * t
            top = [(rh, max(b, z - 70 * t)), (rh - 75, z - 12 * t), (0, z + 18 * t)]
        else:
            top = [(h - 150, b + 16), (h - 260, b + 24), (0, b + 34)]
        return side + top

    rings = lambda steps: [(x, ring(x)) for x in sorted((x for x in steps if tail <= x <= nose), reverse=True)]
    sheet = {paint: [], CAR_SILL: [], CAR_GLASS: []}
    lower, upper = rings(under), rings(over)
    for ((xa, ra), (xb, rb)), rows in [(p, range(0, 3)) for p in zip(lower, lower[1:])] + [(p, range(3, 7)) for p in zip(upper, upper[1:])]:
        mid = (xa + xb) / 2
        cabin = rear < mid < cowl
        step = next((i for i in range(len(roof) - 1) if roof[i + 1][0] <= mid <= roof[i][0]), None)
        for j in rows:
            up = j + 1
            if FAR and j in (1, 2):
                # The door is one face, and so is a bonnet or a boot.
                if j == 2:
                    continue
                up = 3
            if FAR and j > 4 and not cabin:
                if j == 6:
                    continue
                up = 7
            colour = paint
            if j == 0:
                colour = CAR_SILL
            elif bed and bed[1] < mid < bed[0] and j >= 5:
                colour = CAR_SILL
            elif cabin and j == 4 and not any(abs(mid - x) < 45 for x in pillars) and not (solid and solid[1] <= mid <= solid[0]):
                colour = CAR_GLASS
            elif cabin and j == 6 and step is not None and glass[step]:
                colour = CAR_GLASS
            for s in (-1, 1):
                q = [(xa, s * ra[j][0], ra[j][1]), (xa, s * ra[up][0], ra[up][1]), (xb, s * rb[up][0], rb[up][1]), (xb, s * rb[j][0], rb[j][1])]
                sheet[colour].append(q[::-1] if s > 0 else q)
    parts = [(_faces(q), c) for c, q in sheet.items() if q]
    # The closed ends.
    for (x, r), front in ((lower[0], True), (lower[-1], False)):
        for lo, hi, colour in ((0, 1, CAR_SILL), (1, 7, paint)):
            left = [(x, r[j][0], r[j][1]) for j in range(lo, hi + 1)]
            right = [(x, -y, z) for _, y, z in reversed(left)]
            face = left + right if front else (left + right)[::-1]
            parts.append((_faces([face]), colour))
    fh, bh = half[0][1], half[-1][1]
    fz, bz = _line(belt, nose), _line(belt, tail)
    if FAR:
        disc = lambda w, r, y, s: [(w + r * math.cos(k * math.pi / 4), s * y, WHEEL_R + r * math.sin(k * math.pi / 4)) for k in range(8)][::-s]
        for r, off, colour in ((WHEEL_R, 8, CAR_TYRE), (200, 14, CAR_HUB)):
            parts.append((_faces([disc(w, r, _line(half, w) + off, s) for w in wheels for s in (-1, 1)]), colour))
        lamp = lambda x, y, z, w, h: [(x, y - w, z - h), (x, y + w, z - h), (x, y + w, z + h), (x, y - w, z + h)]
        parts.append((_faces([lamp(nose + 12, s * (fh - 180), fz - 150, 145, 60) for s in (-1, 1)]), CAR_LAMP))
        parts.append((_faces([lamp(tail - 12, s * (bh - 135), bz - 160, 115, 75)[::-1] for s in (-1, 1)]), CAR_TAIL))
        return parts
    # What closes the arches and the floor.
    inner = min(h for _, h in half[1:-1]) - 125
    fore, aft = max(wheels) + ARCH_R + 12, min(wheels) - ARCH_R - 12
    parts.append((box(fore - aft, 2 * inner, 520, ((fore + aft) / 2, 0, 440 + lift)), CAR_SILL))
    # Wheels: tread, wall and a pale rim, outward faces only.
    tread, rim = [], []
    spin = [(math.cos(k * math.pi / 7), math.sin(k * math.pi / 7)) for k in range(14)]
    for w in wheels:
        out = _line(half, w) - 22
        for s in (-1, 1):
            for (c0, s0), (c1, s1) in zip(spin, spin[1:] + spin[:1]):
                at = lambda c, z, r, y: (w + c * r, s * y, WHEEL_R + z * r)
                q = [at(c0, s0, WHEEL_R, out), at(c0, s0, WHEEL_R, out - 190), at(c1, s1, WHEEL_R, out - 190), at(c1, s1, WHEEL_R, out)]
                wall = [at(c0, s0, 205, out + 4), at(c0, s0, WHEEL_R, out), at(c1, s1, WHEEL_R, out), at(c1, s1, 205, out + 4)]
                hub = [at(0, 0, 0, out - 8), at(c0, s0, 205, out + 4), at(c1, s1, 205, out + 4)]
                for face, sheet_ in ((q, tread), (wall, tread), (hub, rim)):
                    sheet_.append(face[::-1] if s > 0 else face)
    parts += [(_faces(tread), CAR_TYRE), (_faces(rim), CAR_HUB)]
    # Lamps, grille and plates at the ends, mirrors by the windscreen.
    parts.append((box(26, 2 * fh - 620, 130, (nose + 4, 0, fz - 165)), CAR_SILL))
    parts.append((box(26, 2 * fh - 160, 110, (nose + 6, 0, 400 + lift)), CAR_SILL))
    parts.append((box(20, 520, 110, (nose + 16, 0, 420 + lift)), CAR_LAMP))
    parts.append((box(20, 520, 110, (tail - 10, 0, 620 + lift)), CAR_LAMP))
    for s in (-1, 1):
        parts.append((box(90, 290, 120, (nose - 32, s * (fh - 180), fz - 150)), CAR_LAMP))
        parts.append((box(80, 230, 150, (tail + 28, s * (bh - 135), bz - 160)), CAR_TAIL))
        parts.append((box(110, 190, 120, (cowl - 330, s * (_line(half, cowl - 330) + 60), _line(belt, cowl - 330) + 50)), paint))
    return parts


def _hatch(paint):
    return _car(paint, half=[(2050, 690), (1930, 800), (1500, 880), (-1500, 880), (-1920, 820), (-2010, 770)],
                belt=[(2050, 700), (1900, 780), (950, 940), (-900, 985), (-2010, 960)],
                roof=[(980, 935), (240, 1415), (-250, 1465), (-1350, 1430), (-1740, 1360), (-1975, 970)], glass=[1, 0, 0, 0, 1],
                pillars=(-330, -1300), wheels=(1270, -1290), roof_half=610)

def _mini(paint):
    return _car(paint, half=[(1790, 670), (1680, 770), (1300, 830), (-1300, 830), (-1690, 780), (-1770, 740)],
                belt=[(1790, 720), (1650, 800), (900, 960), (-900, 1000), (-1770, 980)],
                roof=[(930, 955), (330, 1460), (-200, 1510), (-1150, 1480), (-1440, 1420), (-1720, 990)], glass=[1, 0, 0, 0, 1],
                pillars=(-380, -1120), wheels=(1120, -1130), roof_half=580)

def _estate(paint):
    return _car(paint, half=[(2330, 700), (2200, 820), (1750, 905), (-1850, 905), (-2200, 840), (-2300, 790)],
                belt=[(2330, 700), (2170, 780), (1050, 930), (-1000, 965), (-2300, 960)],
                roof=[(1080, 925), (260, 1400), (-300, 1450), (-1550, 1440), (-2070, 1390), (-2270, 970)], glass=[1, 0, 0, 0, 1],
                pillars=(-340, -1330), wheels=(1430, -1390), roof_half=620)

def _saloon(paint):
    return _car(paint, half=[(2380, 690), (2250, 810), (1800, 905), (-1800, 905), (-2250, 830), (-2340, 770)],
                belt=[(2380, 690), (2220, 770), (1050, 925), (-900, 965), (-1650, 985), (-2340, 950)],
                roof=[(1080, 920), (260, 1385), (-280, 1435), (-820, 1405), (-1640, 990)], glass=[1, 0, 0, 1],
                pillars=(-330, -1120), wheels=(1450, -1400), roof_half=610)

def _suv(paint):
    return _car(paint, half=[(2300, 760), (2180, 870), (1750, 940), (-1750, 940), (-2170, 880), (-2270, 830)],
                belt=[(2300, 880), (2150, 970), (1000, 1090), (-1000, 1130), (-2270, 1120)],
                roof=[(1040, 1085), (330, 1640), (-250, 1705), (-1550, 1690), (-2010, 1620), (-2240, 1130)], glass=[1, 0, 0, 0, 1],
                pillars=(-330, -1330), wheels=(1410, -1370), roof_half=660, lift=70)

def _pickup(paint):
    return _car(paint, half=[(2850, 830), (2720, 940), (2200, 1000), (-2500, 1000), (-2830, 970), (-2880, 950)],
                belt=[(2850, 980), (2700, 1060), (1250, 1170), (-2880, 1190)],
                roof=[(1290, 1165), (640, 1780), (100, 1850), (-850, 1830), (-1080, 1195)], glass=[1, 0, 0, 1],
                pillars=(-60, -900), wheels=(1880, -1830), roof_half=700, bed=(-1150, -2820, 430), lift=110)

def s01_car_hatch_silver():
    return "s", "4100 x 2070 x 1480mm (parked hatchback)", _hatch("#B8BCC0")

def s02_car_hatch_red():
    return "s", "4100 x 2070 x 1480mm (parked hatchback)", _hatch("#7E2320")

def s03_car_estate_grey():
    return "s", "4680 x 2120 x 1460mm (parked estate)", _estate("#4A4E52")

def s04_car_estate_blue():
    return "s", "4680 x 2120 x 1460mm (parked estate)", _estate("#27466B")

def s05_car_saloon_black():
    return "s", "4770 x 2120 x 1450mm (parked saloon)", _saloon("#26282B")

def s06_car_saloon_white():
    return "s", "4770 x 2120 x 1450mm (parked saloon)", _saloon("#E2E2DE")

def s07_van():
    """A delivery van: a short sloping bonnet, a high windscreen, a blank load bay."""
    parts = _car("#E2E2DE", half=[(2500, 800), (2380, 920), (1950, 985), (-2350, 985), (-2460, 960)],
                 belt=[(2500, 800), (2350, 900), (1750, 1190), (-2460, 1230)],
                 roof=[(1780, 1185), (1000, 1880), (600, 1950), (-2300, 1960), (-2440, 1250)], glass=[1, 0, 0, 0],
                 pillars=(), solid=(420, -2440), wheels=(1580, -1520), roof_half=850, lift=30)
    return "s", "5010 x 2280 x 1970mm (parked van)", parts

def s16_car_suv_grey():
    return "s", "4620 x 2190 x 1720mm (parked SUV)", _suv("#4A4E52")

def s17_car_suv_white():
    return "s", "4620 x 2190 x 1720mm (parked SUV)", _suv("#E2E2DE")

def s18_car_pickup_red():
    return "s", "5780 x 2310 x 1860mm (parked pickup)", _pickup("#7E2320")

def s19_car_pickup_silver():
    return "s", "5780 x 2310 x 1860mm (parked pickup)", _pickup("#B8BCC0")

def s20_car_mini_cream():
    return "s", "3610 x 1970 x 1520mm (parked city car)", _mini("#E6DCC0")


def s08_fingerpost():
    """A walkers' fingerpost: a square oak post, two arms at an angle, cream with a pointed end."""
    p = [(box(110, 110, 2350, (0, 0, 1175)), FINGER_WOOD)]
    arm = cq.Workplane("XZ").polyline([(60, -80), (760, -80), (880, 0), (760, 80), (60, 80)]).close().extrude(20, both=True)
    p.append((arm.translate((0, 0, 2180)), FINGER_ARM))
    p.append((arm.rotate((0, 0, 0), (0, 0, 1), 155).translate((0, 0, 1980)), FINGER_ARM))
    return "s", "1700 x 500 x 2350mm (footpath fingerpost)", p


def _post(h):
    return (cyl(32, h, (0, 0, 0)), SIGN_POST)


def _disc(r, y, colour, z):
    return (cq.Workplane("XZ").polygon(16, 2 * r).extrude(8, both=True).translate((0, y, z)), colour)


def s09_sign_limit():
    """A round limit sign: white in a red ring, facing +Y, on a grey post."""
    return "s", "600 x 90 x 2500mm (round road sign)", [_post(2450), _disc(300, 45, SIGN_RED, 2180), _disc(225, 56, SIGN_WHITE, 2180), (box(60, 30, 40, (0, 20, 2180)), SIGN_POST)]


def s10_sign_parking():
    """A blue parking square with its white P, facing +Y, on a grey post."""
    p = [_post(2500), (box(560, 16, 560, (0, 45, 2200)), SIGN_BLUE)]
    for w, h, x, z in ((70, 380, -85, 2200), (190, 65, 20, 2358), (190, 65, 20, 2190), (65, 190, 95, 2274)):
        p.append((box(w, 12, h, (x, 56, z)), SIGN_WHITE))
    return "s", "560 x 90 x 2500mm (parking sign)", p


def _parasol_set(canopy, valance):
    """A parasol open over a round table and four chairs."""
    p = [(cyl(300, 60, (0, 0, 0)), CAR_SILL), (cyl(24, 2450, (0, 0, 0)), FINGER_WOOD), (cyl(520, 40, (0, 0, 700)), FINGER_WOOD)]
    ring = lambda r, z: cq.Wire.makePolygon([cq.Vector(r * math.cos(k * math.pi / 4), r * math.sin(k * math.pi / 4), z) for k in range(8)], close=True)
    p.append((cq.Solid.makeLoft([ring(1550, 2080), ring(60, 2560)], True), canopy))
    p.append((cq.Solid.makeLoft([ring(1550, 1950), ring(1550, 2080)], True), valance))
    for k in range(4):
        a = k * math.pi / 2 + 0.5
        seat = box(430, 430, 45, (0, 0, 440)).fuse(box(45, 430, 480, (200, 0, 660)))
        for sx in (-1, 1):
            for sy in (-1, 1):
                seat = seat.fuse(box(40, 40, 430, (sx * 190, sy * 190, 215)))
        p.append((seat.translate((900, 0, 0)).rotate((0, 0, 0), (0, 0, 1), math.degrees(a)), FINGER_WOOD))
    return p


def s11_parasol_cream():
    return "s", "3100 x 3100 x 2560mm (parasol, table and chairs)", _parasol_set("#E6DCC0", "#D8C48A")

def s12_parasol_red():
    return "s", "3100 x 3100 x 2560mm (parasol, table and chairs)", _parasol_set("#A8201E", "#7E2320")

def s13_parasol_green():
    return "s", "3100 x 3100 x 2560mm (parasol, table and chairs)", _parasol_set("#3E6B4A", "#2E5A3E")



def s14_terrace_deck():
    """A raised garden terrace, 4 x 3 m, stretched to its house: a stone edge with a pale coping, its deck 0.35 m up."""
    stone, coping, deck = "#8A8272", "#C8BCA4", "#A89E8E"
    p = [(box(3900, 2900, 700, (0, 0, -40)), stone), (box(3640, 2640, 30, (0, 0, 325)), deck)]
    for s in (-1, 1):
        p.append((box(4000, 200, 70, (0, s * 1400, 325)), coping))
        p.append((box(200, 2600, 70, (s * 1900, 0, 325)), coping))
    return "s", "4000 x 3000 x 360mm (raised terrace)", p


def s15_shrub_border():
    """A 3 m run of low rounded shrubs, as planted along the foot of a house wall."""
    greens = ("#3E6B4A", "#2E5A3E", "#5E8A46")
    p = [(box(3000, 900, 120, (0, 0, 20)), CAR_SILL)]
    ring = lambda x, y, r, z, turn: cq.Wire.makePolygon([cq.Vector(x + r * math.cos(k * math.pi * 0.4 + turn), y + r * 0.9 * math.sin(k * math.pi * 0.4 + turn), z) for k in range(5)], close=True)
    for i, (x, y, r, h) in enumerate(((-1180, 20, 380, 720), (-560, -60, 340, 540), (20, 60, 430, 950), (640, -40, 330, 600), (1170, 30, 390, 800))):
        a, b, c = ring(x, y, r * 0.85, 40, i), ring(x, y, r * 1.05, h * 0.55, i), ring(x, y, r * 0.5, h, i)
        for lo, hi in ((a, b), (b, c)):
            p.append((cq.Solid.makeLoft([lo, hi], True), greens[i % 3]))
    return "s", "3000 x 900 x 950mm (shrub border, tiles)", p


LAMP_IRON = "#3E4348"
# What `glbDecodeWorker.ts` lights at dusk.
LAMP_GLASS = "#D8D4CC"


def _turned(profile, sides=8):
    """A post turned from (radius, z) steps, `sides` round."""
    ring = lambda r, z: [(r * math.cos((k + 0.5) * 2 * math.pi / sides), r * math.sin((k + 0.5) * 2 * math.pi / sides), z) for k in range(sides)]
    quads = []
    for (r0, z0), (r1, z1) in zip(profile, profile[1:]):
        lo, hi = ring(r0, z0), ring(r1, z1)
        quads += [[lo[k], lo[(k + 1) % sides], hi[(k + 1) % sides], hi[k]] for k in range(sides)]
    quads.append(ring(*profile[-1]))
    return _faces(quads)


def s21_lamp_mast():
    """A European street light: a slim tapered mast, a short arm and a flat lamp over the road (+Y)."""
    return "s", "240 x 1290 x 6970mm (street light, slim mast)", [
        (_turned([(110, 0), (110, 700), (72, 720), (42, 6900)]), SIGN_POST),
        (box(60, 700, 60, (0, 330, 6900)), SIGN_POST), (box(240, 620, 70, (0, 880, 6935)), LAMP_IRON), (box(190, 500, 24, (0, 880, 6890)), LAMP_GLASS)]

def s22_lamp_cobra():
    """An American cobra head: a tall aluminium pole and a long arm rising to an oval lamp."""
    arm = _faces([q for a, b in (((0, 7300), (900, 7950)), ((900, 7950), (2100, 8150))) for q in (
        [(-35, a[0], a[1]), (-35, b[0], b[1]), (35, b[0], b[1]), (35, a[0], a[1])], [(-35, a[0], a[1] + 70), (35, a[0], a[1] + 70), (35, b[0], b[1] + 70), (-35, b[0], b[1] + 70)],
        [(35, a[0], a[1]), (35, b[0], b[1]), (35, b[0], b[1] + 70), (35, a[0], a[1] + 70)], [(-35, a[0], a[1]), (-35, a[0], a[1] + 70), (-35, b[0], b[1] + 70), (-35, b[0], b[1])])])
    return "s", "350 x 2960 x 8260mm (street light, cobra head)", [
        (_turned([(190, 0), (190, 90), (105, 100), (62, 7600)]), SIGN_POST), (arm, SIGN_POST),
        (box(300, 720, 130, (0, 2420, 8190)), SIGN_POST), (box(230, 460, 60, (0, 2480, 8100)), LAMP_GLASS)]

def s23_lamp_acorn():
    """An American park light: a fluted black post with an acorn globe."""
    return "s", "420 x 420 x 4150mm (park light, acorn globe)", [
        (_turned([(210, 0), (210, 220), (140, 300), (95, 620), (62, 700), (48, 3250), (95, 3300), (130, 3400)]), LAMP_IRON),
        (_turned([(130, 3400), (225, 3620), (205, 3850), (90, 4030)]), LAMP_GLASS), (_turned([(110, 4000), (60, 4070), (12, 4150)]), LAMP_IRON)]

def s24_lamp_globes():
    """A promenade light of the south: an iron post, a crossbar and two white globes."""
    parts = [(_turned([(230, 0), (230, 260), (130, 340), (85, 800), (55, 880), (45, 3500), (80, 3560), (20, 3900)]), LAMP_IRON), (box(1150, 50, 60, (0, 0, 3420)), LAMP_IRON)]
    for s in (-1, 1):
        parts.append((_turned([(70, 3440), (90, 3520)]).translate(cq.Vector(s * 550, 0, 0)), LAMP_IRON))
        parts.append((_turned([(90, 3520), (190, 3610), (225, 3740), (190, 3870), (90, 3950)]).translate(cq.Vector(s * 550, 0, 0)), LAMP_GLASS))
    return "s", "1520 x 430 x 3950mm (promenade light, two globes)", parts

def s25_lamp_mushroom():
    """A central European path light: a plain grey post, a clear drum and a flat hat."""
    return "s", "600 x 600 x 4200mm (path light, flat hat)", [
        (_turned([(80, 0), (80, 500), (48, 520), (42, 3800), (120, 3820)]), LAMP_IRON),
        (_turned([(120, 3820), (170, 4060)]), LAMP_GLASS), (_turned([(170, 4050), (310, 4060), (290, 4120), (60, 4200)], 12), LAMP_IRON)]
