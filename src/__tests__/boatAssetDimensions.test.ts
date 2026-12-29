import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { readGlbWorldBounds, readGlbNodeBounds, parseGlbJson, glbTriangleCount } from '../lib/utils/glbBounds';
import { decodeModelGlb } from '../lib/scenery/glbDecodeWorker';

/**
 * The boat is the one model a rower looks at for the whole session, so it is
 * held to the real thing rather than to a label.
 *
 * Figures are the FISA/World Rowing minimums and the settings a single scull is
 * actually rigged to:
 *
 *   hull            8.0-8.2 m long, ~0.28 m beam, minimum weight 14 kg
 *   oarlock span    158-162 cm between pin centres (160 typical)
 *   sculling oar    284-290 cm overall, inboard 87-89 cm
 *   hatchet blade   45-55 cm long, 20-27 cm across (#1142 FR1, AC "Blade
 *                   dimensions"; the pre-#1142 46 x 18 cm rectangle read as
 *                   a flat paddle from the chase camera)
 *
 * Triangle budget (#1142 FR2): the riggers, slide, stretcher and stroke
 * coach are inside these, counted after `compress-scenery.mjs`:
 *
 *   scull.glb (bare rig)      <= 6,500 triangles
 *   scull-{male,female}.glb   <= 45,000 triangles
 *
 * Measured in world space: the oars are modelled about their own gate and
 * placed by node transforms, so reading accessors alone understates the boat by
 * the whole rigger span (issue #232).
 */

const boat = (file: string) =>
  fs.readFileSync(path.join(process.cwd(), 'public/assets/boat', file));

const CREWED = ['scull-male.glb', 'scull-female.glb'];
const ALL = ['scull.glb', ...CREWED];

const worldBounds = (file: string, filter?: (name: string) => boolean) =>
  readGlbWorldBounds(boat(file), filter);

describe('the hull is a single scull', () => {
  it.each(ALL)('%s is 8.0-8.2 m long', (file) => {
    const hull = worldBounds(file, (name) => name === 'Hull');

    expect(hull?.z).toBeGreaterThanOrEqual(8.0);
    expect(hull?.z).toBeLessThanOrEqual(8.2);
  });

  it.each(ALL)('%s carries a racing beam, not a dinghy one', (file) => {
    const hull = worldBounds(file, (name) => name === 'Hull');

    expect(hull?.x).toBeGreaterThanOrEqual(0.25);
    expect(hull?.x).toBeLessThanOrEqual(0.35);
  });
});

describe('the rig matches how a single is set up', () => {
  it.each(ALL)('%s spans 158-162 cm between the gates', (file) => {
    const gates = worldBounds(file, (name) => name.endsWith('Gate'));

    // Gate centres, so the span is the outer measure less one gate's width.
    const span = (gates?.x ?? 0) - 0.06;
    expect(span).toBeGreaterThanOrEqual(1.58);
    expect(span).toBeLessThanOrEqual(1.62);
  });

  it.each(ALL)('%s reaches 5.4-5.7 m across the blades', (file) => {
    // Span plus twice the outboard: the width the boat actually sweeps.
    const whole = worldBounds(file);

    expect(whole?.x).toBeGreaterThanOrEqual(5.4);
    expect(whole?.x).toBeLessThanOrEqual(5.7);
  });

  it.each(ALL)('%s rows an oar of 284-290 cm, not a longer one', (file) => {
    // Handle end to blade tip, along the oar itself: the rig droops it about
    // the gate so the blade reaches the water (#672), which would shorten a
    // measure taken across the boat.
    const oar = readGlbNodeBounds(boat(file), 'RightOar');

    expect(oar?.x).toBeGreaterThanOrEqual(2.84);
    expect(oar?.x).toBeLessThanOrEqual(2.9);
  });

  it.each(ALL)('%s carries hatchet sculling blades (#1142 AC "Blade dimensions")', (file) => {
    const blade = readGlbNodeBounds(boat(file), 'RightOar', (name) => name === 'RightOar_Blade');

    // Axes matter as much as sizes, and this test used to check the wrong ones:
    // it read the blade's length along the boat rather than along the oar, so
    // it passed a spoon lying fore-aft like a fin (#232). Measured in the oar's
    // own frame, x runs along the shaft whatever droop the gate sets (#672).
    expect(blade?.x, 'length, along the oar').toBeGreaterThanOrEqual(0.45);
    expect(blade?.x, 'length, along the oar').toBeLessThanOrEqual(0.55);
    expect(blade?.y, 'width, standing up').toBeGreaterThanOrEqual(0.2);
    expect(blade?.y, 'width, standing up').toBeLessThanOrEqual(0.27);
    expect(blade?.z, 'thickness, fore and aft').toBeLessThanOrEqual(0.03);
  });

  it.each(ALL)('%s shapes the spoon as a hatchet, not a rectangle (#1142 FR1)', (file) => {
    const blade = readGlbNodeBounds(boat(file), 'RightOar', (name) => name === 'RightOar_Blade');
    const shaft = readGlbNodeBounds(boat(file), 'RightOar', (name) => name === 'RightOar_Shaft');

    // Most of a cleaver's face is below the loom, so the shaft sits at the
    // surface when the blade is buried: the blade's centre is under the
    // shaft's, by more than a fifth of its width.
    const bladeMid = (blade!.min[1]! + blade!.max[1]!) / 2;
    const shaftMid = (shaft!.min[1]! + shaft!.max[1]!) / 2;
    expect(shaftMid - bladeMid).toBeGreaterThan(blade!.y / 5);
  });

  it.each(ALL)('%s squares its blades, since nothing feathers them', (file) => {
    const blade = worldBounds(file, (name) => name === 'RightOar_Blade');

    // The scene sweeps each oar about Y and never rolls it, so the blade holds
    // whatever roll it was built with for the whole drive. Squared means the
    // face stands up across the direction of travel: taller than it is thick.
    expect(blade!.y).toBeGreaterThan(blade!.z * 2);
  });

  it.each(ALL)('%s puts the blade at the end of the oar, not past it', (file) => {
    const blade = worldBounds(file, (name) => name === 'RightOar_Blade');
    const oar = worldBounds(file, (name) => name.startsWith('RightOar'));

    // The scull is turned to face the stern (#721), so the right oar's
    // outboard end is world -X.
    expect(blade!.min[0]).toBeCloseTo(oar!.min[0]!, 2);
  });
});

describe('the crew is a person', () => {
  it.each(CREWED)('%s seats a rower of a plausible height', (file) => {
    const rower = worldBounds(file, (name) =>
      /^(Head|Hair|Torso_|LeftArm_|RightArm_|LeftHand|RightHand|LeftThigh|RightThigh|LeftShin|RightShin|LeftFoot|RightFoot)/.test(
        name,
      ),
    );

    // Seated in the boat, heel to crown: around a metre for an adult.
    expect(rower?.y).toBeGreaterThanOrEqual(0.85);
    expect(rower?.y).toBeLessThanOrEqual(1.25);
  });

  it.each(CREWED)('%s has shoulders of adult width', (file) => {
    const shoulders = worldBounds(file, (name) => name === 'Torso_Shoulders');

    expect(shoulders?.x).toBeGreaterThanOrEqual(0.38);
    expect(shoulders?.x).toBeLessThanOrEqual(0.52);
  });

  it.each(CREWED)('%s fits its rower inside the hull length', (file) => {
    const hull = worldBounds(file, (name) => name === 'Hull');
    const rower = worldBounds(file, (name) => name.startsWith('Torso_'));

    expect(rower?.z ?? 0).toBeLessThan(hull?.z ?? 0);
  });
});

describe('the triangle budget (#1142 FR2)', () => {
  const BUDGET: Record<string, number> = {
    'scull.glb': 6_500,
    'scull-male.glb': 45_000,
    'scull-female.glb': 45_000,
  };

  it.each(ALL)('%s stays inside its triangle budget', (file) => {
    expect(glbTriangleCount(boat(file))).toBeLessThanOrEqual(BUDGET[file]!);
  });

  it.each(ALL)('%s carries the wing rigger, slide and stretcher', (file) => {
    const names = new Set(
      (parseGlbJson(boat(file)).nodes ?? []).map((node) => (node as { name?: string }).name).filter(Boolean),
    );
    for (const part of ['Track_L', 'Track_R', 'FootStretcher', 'LeftRig_Stay3', 'RightRig_Stay3']) {
      expect(names, `${file} is missing ${part}`).toContain(part);
    }
    // The wing meets itself over the centreline behind the slide.
    const wing = worldBounds(file, (name) => /^(Left|Right)Rig_Stay3$/.test(name));
    expect(wing!.min[0]).toBeLessThan(0.05);
    expect(wing!.max[0]).toBeGreaterThan(-0.05);
  });

  // the maintainer, 2026-12-20: the stroke-coach box on its stem over the foot plate sat
  // in the hands' path and got in the way of the rower's stroke. No scull
  // carries it any more.
  it.each([...ALL, ...ALL.map((file) => file.replace('.glb', '.lod0_hq.glb'))])(
    '%s carries no stroke-coach box over the foot plate',
    (file) => {
    const names = (parseGlbJson(boat(file)).nodes ?? [])
      .map((node) => (node as { name?: string }).name)
      .filter((name): name is string => typeof name === 'string');
    expect(names.filter((name) => name.startsWith('Monitor'))).toEqual([]);
    },
  );

  // The HQ rung joins parts that share a material, so the coach's stem could
  // hide inside the foot plate's mesh under another name: look for geometry,
  // not names. The coach stood on a stem from the top of the foot plate, over
  // the centreline, 0.28-0.44 m up and 0.94-1.05 m toward the stern.
  it.each([...ALL, ...ALL.map((file) => file.replace('.glb', '.lod0_hq.glb'))])(
    '%s has nothing standing over the foot plate between the hands',
    async (file) => {
      const { primitives } = await decodeModelGlb(new Uint8Array(boat(file)), true);
      const inside: string[] = [];
      for (const p of primitives) {
        const m = p.nodeWorldMatrix!;
        for (let i = 0; i < p.positions.length; i += 3) {
          const [x, y, z] = [p.positions[i]!, p.positions[i + 1]!, p.positions[i + 2]!];
          const wx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
          const wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
          const wz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
          // The shipped scull faces the stern: rig +Z is world -Z.
          if (Math.abs(wx) < 0.08 && wy > 0.28 && wy < 0.46 && -wz > 0.9 && -wz < 1.08) {
            inside.push(p.nodeName ?? '?');
            break;
          }
        }
      }
      expect(inside).toEqual([]);
    },
  );
});

describe('the models are whole', () => {
  it.each(ALL)('%s keeps the nodes the scene animates', (file) => {
    const names = new Set(
      (parseGlbJson(boat(file)).nodes ?? [])
        .map((node) => (node as { name?: string }).name)
        .filter(Boolean),
    );

    for (const required of ['Hull', 'LeftOar', 'RightOar', 'LeftGate', 'RightGate']) {
      expect(names, `${file} is missing ${required}`).toContain(required);
    }
  });
});
