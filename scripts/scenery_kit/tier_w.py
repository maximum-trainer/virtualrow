"""Tier W: wildlife and people on and by the water (#1146 RV-27).

Ducks and swans (FR2) and the multi-part rigid-limb figures (FR3, FR7)."""
import cadquery as cq  # noqa: F401
import math  # noqa: F401

from .palette import DECK_TIMB, HULL_WHITE
from .core import box, cyl, ellipsoid

# ============================================================
# TIER W - wildlife and people on and by the water (#1146 RV-27)
# ============================================================
# Forward is +X, Z = 0 the waterline, so a bird floats with its body
# half under. The engine yaws each instance to its swim heading.
DUCK_BODY = "#7A6E5E"; DUCK_BREAST = "#6B3E2A"; DUCK_HEAD = "#1F5A2E"
DUCK_BILL = "#D9B53A"; DUCK_RING = "#F2F2F0"; DUCK_TAIL = "#2A2A2A"
SWAN_WHITE = "#F2F0EA"; SWAN_BILL = "#E0762A"; SWAN_KNOB = "#1A1A1A"


def w01():
    # Mallard drake, ~580 mm long: grey-brown body riding low, chestnut
    # breast, green head on a short neck with the white collar, yellow bill.
    p = []
    p.append((ellipsoid(270, 125, 95, (0, 0, 20)), DUCK_BODY))
    p.append((ellipsoid(110, 105, 85, (170, 0, 40)), DUCK_BREAST))
    p.append((ellipsoid(80, 50, 32, (-270, 0, 75)), DUCK_TAIL))
    p.append((cyl(34, 50, (205, 0, 110)), DUCK_RING))
    p.append((cyl(30, 60, (215, 0, 150)), DUCK_HEAD))
    p.append((ellipsoid(68, 50, 52, (235, 0, 225)), DUCK_HEAD))
    bill = cq.Workplane("YZ").ellipse(26, 12).extrude(70).val().translate((290, 0, 212))
    p.append((bill, DUCK_BILL))
    return "w", "580 x 250 x 280mm (mallard)", p


def w02():
    # Mute swan, ~1.45 m long: white body, S-curved neck held up, orange
    # bill with the black knob.
    p = []
    p.append((ellipsoid(560, 270, 200, (0, 0, 70)), SWAN_WHITE))
    p.append((ellipsoid(220, 180, 160, (-360, 0, 170)), SWAN_WHITE))
    # Neck: one tube swept along an S from the breast to the head.
    pts = [(420, 0, 160), (475, 0, 300), (460, 0, 450), (430, 0, 570), (460, 0, 670), (510, 0, 715)]
    path = cq.Workplane("XZ").spline([(x, z) for x, _, z in pts])
    neck = cq.Workplane(cq.Plane(origin=pts[0], xDir=(1, 0, 0), normal=(0.34, 0, 0.94))).circle(52).sweep(path)
    p.append((neck, SWAN_WHITE))
    p.append((ellipsoid(85, 55, 55, (540, 0, 720)), SWAN_WHITE))
    p.append((ellipsoid(22, 26, 24, (615, 0, 730)), SWAN_KNOB))
    bill = cq.Workplane("YZ").ellipse(28, 16).extrude(100).val().translate((620, 0, 705))
    p.append((bill, SWAN_BILL))
    return "w", "1450 x 540 x 780mm (mute swan)", p




# --- Bank-side figures (#1146 FR3 / FR7): multi-part rigid limbs --------
# the maintainer's call (12-11): a figure is separate rigid parts the engine poses per
# frame (figurePose.ts). Every part's origin is its joint, X forward, Z up:
#   torso  - origin at the hip centre; the neck top is at z=580, the
#            shoulders at (0, +-210, 510), the hips at (0, +-95, 0).
#   head   - origin at the neck top.
#   arm    - origin at the shoulder, hanging to the hand at z=-640.
#   thigh  - origin at the hip, to the knee at z=-450.
#   shin   - origin at the knee, to the sole at z=-430, toe forward.
# Standing height is 880 (leg) + 580 (torso) + 230 (head) = 1.69 m.
SKIN = "#C68E6A"; HAIR = "#3A2A1E"; TROUSER = "#2E3440"; SHOE = "#1C1C1C"
SOLE = "#E6E2D8"; SLEEVE = "#3B4252"; JACKET = "#5B6B3A"; UNISUIT = "#1E3A5F"
HIVIS = "#D8E04A"; BIKE_FRAME = "#9E2A2B"; TYRE = "#1A1A1A"; CHROME = "#B8BCC0"


def _limb(r_top, r_bot, length, colour, z0=0):
    """A tapered limb from z0 down by `length` (a cone frustum)."""
    return (cq.Solid.makeCone(r_bot, r_top, length).translate((0, 0, z0 - length)), colour)


def _torso(shirt, stripe=None):
    p = []
    p.append((box(200, 300, 170, (0, 0, 25)), TROUSER))                 # pelvis
    p.append((cq.Solid.makeCone(150, 175, 360).translate((0, 0, 110)), shirt))  # chest, widening up
    p.append((box(190, 420, 90, (0, 0, 470)), shirt))                   # shoulders
    p.append((cyl(48, 70, (0, 0, 510)), SKIN))                          # neck
    if stripe:
        for y in (-168, 168):
            p.append((box(60, 14, 330, (0, y, 300)), stripe))
    return p


def w03():
    return "w", "420 x 300 x 580mm (figure torso, walker)", _torso(JACKET)


def w04():
    # A club rower on a land run: navy unisuit with the white side stripe.
    return "w", "420 x 300 x 580mm (figure torso, rower)", _torso(UNISUIT, SOLE)


def w05():
    return "w", "420 x 300 x 580mm (figure torso, cyclist)", _torso(HIVIS)


def w06():
    p = []
    p.append((ellipsoid(95, 82, 112, (5, 0, 115)), SKIN))
    p.append((ellipsoid(100, 87, 70, (-12, 0, 165)), HAIR))
    return "w", "200 x 175 x 230mm (figure head)", p


def w07():
    p = [_limb(48, 40, 300, SLEEVE), _limb(36, 30, 280, SKIN, -300)]
    p.append((box(60, 44, 100, (0, 0, -620)), SKIN))                   # hand
    return "w", "100 x 100 x 660mm (figure arm)", p


def w08():
    return "w", "130 x 130 x 450mm (figure thigh)", [_limb(64, 48, 450, TROUSER)]


def w09():
    p = [_limb(46, 36, 400, TROUSER)]
    p.append((box(250, 95, 70, (45, 0, -395)), SHOE))
    p.append((box(260, 100, 20, (45, 0, -420)), SOLE))
    return "w", "260 x 100 x 430mm (figure shin)", p


def w10():
    # A town bike. Origin on the ground under the bottom bracket; the saddle
    # top is at (-200, 0, 880), where the rider's hips sit, and the bars at
    # (380, 0, 1000).
    p = []
    for x in (-560, 500):
        ring = (cq.Solid.makeCylinder(352, 36, cq.Vector(x, -18, 352), cq.Vector(0, 1, 0))
                .cut(cq.Solid.makeCylinder(312, 36, cq.Vector(x, -18, 352), cq.Vector(0, 1, 0))))
        p.append((ring, TYRE))
        p.append((cq.Solid.makeCylinder(30, 60, cq.Vector(x, -30, 352), cq.Vector(0, 1, 0)), CHROME))
    def tube(a, b, r=18):
        ax, az = a; bx, bz = b
        L = math.hypot(bx - ax, bz - az)
        ang = math.degrees(math.atan2(bx - ax, bz - az))
        return cq.Solid.makeCylinder(r, L).rotate((0, 0, 0), (0, 1, 0), ang).translate((ax, 0, az))
    bb = (0, 300); seat = (-170, 800); head = (380, 820); rear = (-560, 352); front = (500, 352)
    for a, b in ((bb, seat), (seat, head), (bb, head), (bb, rear), (seat, rear), (head, front)):
        p.append((tube(a, b), BIKE_FRAME))
    p.append((box(250, 110, 50, (-200, 0, 860)), SHOE))                 # saddle
    p.append((tube((380, 820), (380, 1000), 14), CHROME))               # stem
    p.append((box(40, 520, 30, (380, 0, 1000)), CHROME))                # bars
    return "w", "1250 x 520 x 1010mm (bicycle)", p


def w11():
    # A single scull carried overhead, keel up: origin at the middle of the
    # (now downward) deck, where the carrier's hands hold the gunwales.
    p = []
    hull = ellipsoid(4100, 150, 170, (0, 0, 0))
    deck_cut = box(8400, 400, 200, (0, 0, -100))
    p.append((hull.cut(deck_cut), HULL_WHITE))
    p.append((box(1100, 290, 20, (0, 0, 10)), DECK_TIMB))                # cockpit deck
    return "w", "8200 x 300 x 170mm (carried single scull, keel up)", p


# --- The coach in the coach launch (#1324) ------------------------------
# Same joint frame as the bank-side figures above: the coach is a w12
# torso on the shared w06 head, w07 arms and w08/w09 legs, posed by the
# engine (figurePose 'coach'), standing at the launch's helm.
COACH_JACKET = "#1F2A44"; MEGAPHONE = "#F2F0EA"; MEGAPHONE_BAND = "#C8312B"


def w12():
    # A coach's dark club jacket with a hi-vis band across the chest and
    # the collar turned up, so the figure reads as the coach, not a walker.
    p = _torso(COACH_JACKET)
    p.append((cq.Solid.makeCone(171, 177, 70).translate((0, 0, 330)), HIVIS))   # chest band
    p.append((cyl(62, 50, (0, 0, 505)), COACH_JACKET))                          # collar
    return "w", "420 x 354 x 580mm (figure torso, coach)", p


def w13():
    # A hand-held megaphone. Origin at the grip, where the hand closes on
    # the handle; the body sits above it and the bell points along +X.
    p = []
    p.append((box(34, 30, 110, (0, 0, -15)), "#2A2A2A"))                     # handle
    body = cq.Solid.makeCylinder(42, 220, cq.Vector(-80, 0, 80), cq.Vector(1, 0, 0))
    p.append((body, MEGAPHONE))
    bell = cq.Solid.makeCone(46, 115, 170, cq.Vector(140, 0, 80), cq.Vector(1, 0, 0))
    p.append((bell, MEGAPHONE))
    rim = cq.Solid.makeCylinder(118, 16, cq.Vector(304, 0, 80), cq.Vector(1, 0, 0)).cut(
        cq.Solid.makeCylinder(100, 16, cq.Vector(304, 0, 80), cq.Vector(1, 0, 0)))
    p.append((rim, MEGAPHONE_BAND))
    p.append((cq.Solid.makeCylinder(44, 30, cq.Vector(-20, 0, 80), cq.Vector(1, 0, 0)), MEGAPHONE_BAND))
    return "w", "400 x 236 x 270mm (megaphone)", p
