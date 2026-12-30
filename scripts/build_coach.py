"""
The coach and their launch: the crew's figure on its feet, in a small open
motorboat, calling through a megaphone.

One GLB per build, like the crew's sculls (`build_puppet.py`), and the same
node names, so the crew's palette paints it and picks between the carved puppet
and the person. `plan/coachCrew.ts` moves three groups by name:

    Launch_*                      the boat; origin amidships on the waterline
    everything else               the coach; origin between the feet
    Right*, Megaphone_*           the coach's raised arm, about RightShoulder

    *_Accent   the blades' colour (hat, megaphone, stripe, life jacket)
    *_Deck     the scull's deck: floor, foredeck and bench

Metres, up +Y. Coach and launch face -Z as shipped, like the rower.

    python3 scripts/build_coach.py <out-dir> [--style neutral|male|female|all]
    npm run build:assets                   # compress, palette, light rungs, manifest
"""
import argparse
import math
from pathlib import Path

import cadquery as cq
import numpy as np

import crew_body as cb
from build_puppet import (BLACK, DECK, FACE_C, FOREARM, HIP_HALF, HIP_Y, METAL, SHOULDER, STYLES, TRIM, UPPER_ARM, WRIST,
                          THIGH, SHIN, X, add, box, figure, fitted_hat, strut, torso_band, torso_of, v)
from crew_body import col, path_loft, premesh, section_loft, two_bone

WHITE, SHELL, RUBBER, GLASS, ORANGE = "#F2F2F0", "#E8E4D8", "#1E2A33", "#7E97A6", "#D9622B"
ACCENT = "#C8102E"
# Between the feet, from the middle of the hips; `plan/coachCrew.ts` stands the soles on the launch's floor.
ANKLE_Y = -.600
SOLE_Y = ANKLE_Y - .083
MOUTH = FACE_C + v(0, -.0615, .094)
# The megaphone's grip, under its body.
GRIP = v(0, MOUTH[1] - .106, .236)
# What the unseen half of the crew's kit is called: the coach wears a jacket, trousers and a boonie.
UNSEEN = ("Arm_Upper_Trim", "Shin_Trim", "Arm_Upper_Wood", "Thigh_Wood", "Shin_Wood", "Arm_Fore_Joint", "Knee_Joint")
HAIR = {"neutral": "Short", "male": "Short", "female": "Long"}


def turned(x_axis, z_axis, about):
    """The hand's own frame (handle along x, wrist toward -z) turned to these axes, about the grip."""
    here = cq.Location(cq.Plane(origin=tuple(about), xDir=tuple(x_axis), normal=tuple(z_axis)))
    return here * cq.Location(cq.Vector(*(-about)))


def standing():
    """The coach's joints: feet apart, the right hand at the megaphone, the left at the side."""
    out = {}
    for side, s in (("Left", -1.0), ("Right", 1.0)):
        shoulder = v(s * SHOULDER[0], SHOULDER[1], 0)
        # Columns of the hand's rotation: a grip that stands upright, or a hand that hangs with its palm to the thigh.
        x, z = (v(0, -s, 0), v(0, 0, 1)) if side == "Right" else (v(0, 0, -s), v(0, -1, 0))
        y = np.cross(z, x)
        grip = GRIP if side == "Right" else v(s * .245, .105, .052)
        wrist = grip + x * WRIST[0] + y * WRIST[1] + z * WRIST[2]
        hip, ankle = v(s * HIP_HALF, HIP_Y, 0), v(s * .125, ANKLE_Y, -.01)
        out[side] = dict(s=s, shoulder=shoulder, wrist=wrist, grip=grip, hip=hip, ankle=ankle, toes=(s * .18, 0, 1), hand=turned(x, z, grip),
                         elbow=two_bone(shoulder, wrist, UPPER_ARM, FOREARM, (s * .7, -.9, -.1) if side == "Right" else (s * .5, 0, -1)),
                         knee=two_bone(hip, ankle, THIGH, SHIN, (s * .15, 0, 1)))
    return out


def tube(rows, r_inner=0.0):
    """A turned body along +Z from (z, radius) rows, with its axis at the mouth's height."""
    pts = [(0, rows[0][0]), *[(r, z) for z, r in rows], (0, rows[-1][0])]
    solid = cq.Workplane("XZ").polyline([(r, z) for r, z in pts]).close().revolve(360, (0, 0, 0), (0, 1, 0)).val()
    # The XZ workplane's normal is -Y: its local y is +Z, so the axis is already right.
    return solid.translate((0, float(MOUTH[1]), 0))


def megaphone():
    """A hand-held megaphone: a mouthpiece, a barrel, a flared horn open at the front, a pistol grip."""
    flare = [(.300, .046), (.340, .049), (.380, .056), (.420, .068), (.455, .085), (.480, .102), (.496, .114)]
    horn = tube(flare).cut(tube([(z + .004, max(r - .005, .004)) for z, r in flare] + [(.52, .118)]))
    ring = lambda z0, z1, r0, r1: tube([(z0, r1), (z1, r1)]).cut(tube([(z0 - .01, r0), (z1 + .01, r0)]))
    top = float(MOUTH[1])
    grip = section_loft(v(0, top - .040, .232), v(0, top - .168, .222), [(0, .015, .021), (.4, .0145, .020), (1, .016, .023)], X)
    trigger = box(.010, .036, .010, (0, top - .072, .262))
    return [
        ("Megaphone_Horn", cb.compound([tube([(.156, .044), (.164, .047), (.300, .047)]), horn]), WHITE),
        ("Megaphone_Rim_Accent", cb.compound([ring(.488, .502, .108, .119), ring(.262, .286, .040, .0495)]), ACCENT),
        ("Megaphone_Dark", cb.compound([tube([(.112, .031), (.122, .034), (.158, .030)]), tube([(.330, .030), (.352, .026), (.366, .010)]), grip, trigger]), BLACK),
    ]


def life_jacket(st):
    """A slim life jacket: two lobes down the chest, joined behind the neck, on a belt."""
    profile = torso_of(st)
    ys = [q[0] for q in profile]
    at = lambda i, y: float(np.interp(y, ys, [(q[i] if len(q) > i else 0.0) for q in profile]))

    def front(x, y, proud=.010):
        return v(x, y, at(3, y) + at(2, y) * math.sqrt(max(1 - (x / at(1, y)) ** 2, .05)) + proud)

    half = lambda s: [front(s * .062, .470), front(s * .066, .520), front(s * .070, .590), front(s * .072, .655, .014), v(s * .078, .728, .064), v(s * .073, .766, .008), v(s * .045, .782, -.052)]
    path = [*half(-1), v(0, .786, -.068), *reversed(half(1))]
    radii = [(.020, .008), (.034, .013), (.036, .015), (.034, .015), (.028, .015), (.022, .014), (.019, .013)]
    belt = torso_band(profile, .440, .472, 1.05)
    return [("Jacket_Life_Accent", path_loft(path, [*radii, (.018, .013), *reversed(radii)], X), ACCENT),
            ("Jacket_Belt", belt, BLACK), ("Jacket_Buckle", box(.040, .030, .012, front(0, .456, .013)), METAL)]


# --- the launch ----------------------------------------------------------------
# Stern to bow: z, half beam at the gunwale, its height, half beam and height of the chine, height of the keel.
STATIONS = ((-2.55, .800, .800, .735, .010, -.17), (-1.5, .845, .800, .780, -.020, -.23), (0, .860, .815, .775, -.010, -.24),
            (1.1, .800, .855, .660, .050, -.21), (1.9, .600, .925, .410, .170, -.10), (2.4, .310, .985, .160, .340, .09), (2.62, .060, 1.020, .030, .520, .34))
FLOOR_Y = .45


def station(z, i):
    return float(np.interp(z, [q[0] for q in STATIONS], [q[i] for q in STATIONS]))


def launch_hull(grow=0.0):
    wires = []
    for z, hb, sy, cbm, cy, ky in STATIONS:
        side = [(hb + grow, sy + (.2 if grow else 0)), (cbm + grow, cy), (0, ky - grow)]
        if grow:
            side[0] = (hb + grow + (hb - cbm) / (sy - cy) * .2, sy + .2)
        pts = [cq.Vector(x, y, z) for x, y in side] + [cq.Vector(-x, y, z) for x, y in side[:-1][::-1]]
        wires.append(cq.Wire.makePolygon(pts + [pts[0]]))
    return cq.Solid.makeLoft(wires, False)


def between_heights(f0, f1, z0, z1, n=14):
    """A slab across the boat whose bottom and top follow the sheer, `f0` and `f1` below it."""
    wires = []
    for z in np.linspace(z0, z1, n):
        y = station(z, 2)
        wires.append(cq.Wire.makePolygon([cq.Vector(*p) for p in ((-1.2, y - f0, z), (1.2, y - f0, z), (1.2, y - f1, z), (-1.2, y - f1, z), (-1.2, y - f0, z))]))
    return cq.Solid.makeLoft(wires, True)


def launch():
    a = cq.Assembly(name="Launch")
    put = lambda name, shape, colour: a.add(shape, name=f"Launch_{name}", color=col(colour))
    hull = launch_hull()
    skin = launch_hull(.007).cut(launch_hull(.0005))
    # The cockpit: square aft, drawn in toward the foredeck.
    cockpit = (cq.Workplane("XZ", origin=(0, 2.0, 0)).moveTo(-.66, -2.12).lineTo(.66, -2.12).lineTo(.68, .75).lineTo(.55, 1.45).lineTo(-.55, 1.45).lineTo(-.68, .75).close()
               .extrude(2.0 - FLOOR_Y).edges("|Y").fillet(.10).val())
    # No white hull close behind the paint. Far along a course the engine's
    # depths are off by millimetres, and the hull would win triangle by
    # triangle: the boot top is a slice of the hull, the stripe lies over a
    # recess, and the letters stand off the side.
    waterline = cq.Workplane("XY").box(3, .10, 6).val().translate((0, .035, 0))
    stripe = between_heights(.235, .105, -2.54, 2.60)
    put("Hull", hull.cut(cockpit).cut(waterline).cut(stripe.cut(launch_hull(-.025))), SHELL)
    put("Stripe_Accent", skin.intersect(stripe), ACCENT)
    put("Boot", launch_hull(.003).intersect(waterline), RUBBER)
    word = cb.compound([
        cq.Workplane(cq.Plane(origin=(0, .315, -1.15), xDir=(0, 0, -s), normal=(s, 0, 0))).text("COACH", .30, 1.2, kind="bold").val() for s in (-1, 1)])
    put("Name", cb.compound([q for q in launch_hull(.018).cut(launch_hull(.0005)).intersect(word).Solids()]), RUBBER)
    # The rubbing strake along the gunwale, round the stem.
    put("Strake", launch_hull(.030).cut(launch_hull(-.004)).intersect(between_heights(.052, -.004, -2.60, 2.70)), RUBBER)
    # Planked floor, foredeck, side decks and a bench: the scull's deck.
    floor = cq.Workplane("XY").box(1.30, .016, 3.5).val().translate((0, FLOOR_Y + .001, -.34)).intersect(cockpit.translate((0, -.02, 0)))
    planks = between_heights(-.016, .010, -2.45, 2.52).intersect(launch_hull(-.055)).cut(cockpit)
    bench = [box(1.32, .036, .40, (0, .790, -1.30)), box(1.30, .22, .030, (0, .97, -1.51))]
    put("Planks_Deck", cb.compound([floor, planks]), DECK)
    # Its own part, so its grain runs along it, across the boat.
    put("Bench_Deck", cb.compound(bench), DECK)
    put("Bench_Legs", cb.compound([box(.05, .33, .30, (x, .612, -1.30)) for x in (-.5, .5)]), SHELL)
    # The helm: a console with a sloping dash, a wheel, a low curved screen.
    console = (cq.Workplane("YZ", origin=(-.40, 0, 0)).polyline([(FLOOR_Y, 1.12), (1.10, 1.12), (1.24, 1.30), (1.24, 1.44), (FLOOR_Y, 1.44)]).close().extrude(.80).edges("|X").fillet(.03).val())
    put("Console", console, WHITE)
    put("Dash", box(.60, .012, .165, (0, 0, 0)).rotate((0, 0, 0), (1, 0, 0), -37.9).translate((0, 1.177, 1.202)), BLACK)
    screen = [v(x, 1.24, 1.43 - .55 * x * x) for x in np.linspace(-.40, .40, 9)]
    pane = lambda y0, y1, t: cq.Solid.makeLoft([cq.Wire.makePolygon([cq.Vector(*(p + v(0, y - 1.24, (y - 1.24) * -.30 + d))) for p, d in [*((p, t) for p in screen), *((p, -t) for p in reversed(screen)), (screen[0], t)]]) for y in (y0, y1)], True)
    put("Screen", pane(1.24, 1.52, .005), GLASS)
    put("Screen_Frame", pane(1.52, 1.545, .010), METAL)
    wheel = cq.Solid.makeTorus(.150, .013, cq.Vector(0, 0, 0), cq.Vector(0, 0, 1))
    spokes = [strut((0, 0, 0), (.15 * math.cos(t), .15 * math.sin(t), 0), .008) for t in (math.pi / 2, math.pi * 7 / 6, math.pi * 11 / 6)]
    helm = cb.compound([wheel, *spokes, strut((0, 0, -.01), (0, 0, .14), .022)]).rotate(cq.Vector(0, 0, 0), cq.Vector(1, 0, 0), 28).translate(cq.Vector(-.20, 1.10, 1.045))
    put("Wheel", helm, BLACK)
    # The outboard: a rounded cowling with a stripe, its leg and a plate in the water.
    cowl = lambda k, y0, y1: section_loft(v(0, y0, -2.74), v(0, y1, -2.78), [(0, .135 * k, .20 * k), (.12, .168 * k, .250 * k), (.55, .172 * k, .258 * k), (.85, .140 * k, .215 * k), (.97, .090 * k, .14 * k), (1, .05 * k, .08 * k)], X)
    belt = box(1, .045, 1, (0, .965, -2.75))
    whole = cowl(1, .78, 1.24).cut(belt)
    put("Engine", cb.compound([whole, section_loft(v(0, .82, -2.74), v(0, -.10, -2.74), [(0, .085, .12), (.4, .060, .095), (1, .045, .085)], X), box(.20, .018, .36, (0, -.02, -2.76)), box(.24, .28, .10, (0, .70, -2.58))]), "#3E4348")
    put("Engine_Accent", cowl(1.012, .78, 1.24).intersect(belt), ACCENT)
    # A rail round the bow, cleats, a stern staff with a pennant, and a life ring on the foredeck.
    top = lambda x, z, h: v(x, station(z, 2) + h, z)
    hoop = [top(-.52, 1.62, .0), top(-.50, 1.70, .20), top(-.36, 2.10, .25), top(-.14, 2.42, .25), top(.14, 2.42, .25), top(.36, 2.10, .25), top(.50, 1.70, .20), top(.52, 1.62, .0)]
    rails = [path_loft(hoop, [(.013, .013)] * len(hoop), (0, 1, 0)), *[strut(top(s * .36, 2.10, 0), top(s * .36, 2.10, .25), .011) for s in (-1, 1)]]
    cleats = [box(.030, .030, .16, (s * .755, station(z, 2) + .030, z)) for s in (-1, 1) for z in (-2.2, .9)]
    put("Rails", cb.compound([*rails, *cleats, strut((.52, .78, -2.46), (.52, 1.62, -2.56), .011)]), METAL)
    wave = [cq.Wire.makePolygon([cq.Vector(*q) for q in ((.52 + .035 * math.sin(t * 5.2) - .003, 1.60 - .10 * t, z), (.52 + .035 * math.sin(t * 5.2) + .003, 1.60 - .10 * t, z), (.52 + .035 * math.sin(t * 5.2) + .003, 1.34 + .10 * t, z), (.52 + .035 * math.sin(t * 5.2) - .003, 1.34 + .10 * t, z), (.52 + .035 * math.sin(t * 5.2) - .003, 1.60 - .10 * t, z))])
            for t, z in ((t, -2.555 - .42 * t) for t in np.linspace(0, 1, 9))]
    put("Pennant_Accent", cq.Solid.makeLoft(wave, True), ACCENT)
    ring_at = cq.Vector(0, station(1.86, 2) + .062, 1.86)
    tilt = lambda q: q.rotate(cq.Vector(0, 0, 0), cq.Vector(1, 0, 0), -4).translate(ring_at)
    ring = cq.Solid.makeTorus(.215, .052, cq.Vector(0, 0, 0), cq.Vector(0, 1, 0))
    band = cq.Solid.makeTorus(.215, .0545, cq.Vector(0, 0, 0), cq.Vector(0, 1, 0))
    bars = [box(.62, .2, .085, (0, 0, 0)).rotate((0, 0, 0), (0, 1, 0), d) for d in (45, 135)]
    put("Ring", tilt(ring.cut(*bars)), ORANGE)
    put("Ring_Bands", tilt(cb.compound([q for b in bars for q in band.intersect(b).Solids()])), WHITE)
    return a


def coach(style):
    st = STYLES[style]
    root = cq.Assembly(name="Coach")
    for child in figure(style, standing(), {"knot": (0, -.040, -.086)}).traverse():
        name, node = child
        if node.obj is None or any(name.endswith(k) for k in UNSEEN):
            continue
        if name.startswith("Hair_") and "Brows" not in name and HAIR[style] not in name:
            continue
        if name.startswith("Hat_"):
            continue
        shape = node.obj
        if name.startswith("Hair_") and "Brows" not in name:
            # The hat fits closer than the hair: only what is below it stays. A ponytail is tied under the brim.
            under = box(.4, .4, .6, (0, .2 + .024, 0)).rotate(cq.Vector(0, 0, 0), cq.Vector(1, 0, 0), -11).translate(cq.Vector(*FACE_C))
            shape = premesh(shape.cut(under))
        root.add(shape, name=name, color=node.color)
    # Only the coach has this hat.
    for shape, nm, colour in zip(fitted_hat("Boonie", st), ("Crown", "Brim", "Belt_Accent", "Patch_Trim"), (WHITE, WHITE, ACCENT, TRIM)):
        add(root, shape, f"Hat_Boonie_{nm}", colour)
    for name, shape, colour in [*life_jacket(st), *megaphone()]:
        add(root, shape, name, colour)
    return root


def export(style, out):
    turn = cq.Location(cq.Vector(0, 0, 0), cq.Vector(1, 0, 0), 90) * cq.Location(cq.Vector(0, 0, 0), cq.Vector(0, 1, 0), 180)
    root = cq.Assembly(name="coach_root")
    root.add(launch(), loc=turn)
    root.add(coach(style), loc=turn * cq.Location(cq.Vector(0, -SOLE_Y, 0)))
    glb = out / f"coach-launch-{style}.glb"
    root.export(str(glb), tolerance=.010, angularTolerance=.55)
    print(f"{glb}: {glb.stat().st_size / 1024:.0f} KB")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument("out")
    parser.add_argument("--style", choices=(*STYLES, "all"), default="all")
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for style in STYLES if args.style == "all" else (args.style,):
        export(style, out)


if __name__ == "__main__":
    main()
