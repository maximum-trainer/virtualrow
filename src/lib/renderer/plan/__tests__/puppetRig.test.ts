import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import fs from 'node:fs';
import path from 'node:path';
import { parseGlbJson, readGlbWorldBounds } from '../../../utils/glbBounds';
import { rigToScull, type Vec3 } from '../crewStroke';
import { PUPPET_BLADE_CLEARANCE_M, puppetBladeHeightM, puppetFeatherRad } from '../oarBlade';
import { warpPuppetPhase } from '../driveFraction';
import {
  PUPPET_CATCH_SWEEP, PUPPET_FINISH_SWEEP, PUPPET_GATE, PUPPET_LEFT, PUPPET_RIGHT, PUPPET_SLIDE_M, PUPPET_WATERLINE_Y,
  createPuppetPose, posePuppet, puppetGrip, puppetPartOf, puppetPartTransform, puppetSpoon, puppetSweep,
} from '../puppetRig';
import type { Mat4 } from '../../math/mat4';

const STYLES = ['neutral', 'female', 'male'] as const;
const glb = (style: string) => fs.readFileSync(path.join(process.cwd(), 'public/assets/boat', `scull-puppet-${style}.glb`));
const names = (style: string): string[] =>
  ((parseGlbJson(glb(style)) as { nodes?: { name?: string }[] }).nodes ?? []).flatMap((n) => (n.name ? [n.name] : []));

const move = (m: Mat4, p: Vec3): Vec3 => [
  m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
  m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
  m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
];
const gap = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const at = (phase: number, amp = 1) => posePuppet(createPuppetPose(), puppetSweep(phase, amp), phase, amp);
const phaseArb = fc.double({ min: 0, max: 0.9999, noNaN: true });
const ampArb = fc.double({ min: 0, max: 1, noNaN: true });
const SIDES = [['left', PUPPET_LEFT], ['right', PUPPET_RIGHT]] as const;

describe('the puppet GLBs match the rig', () => {
  it.each(STYLES)('%s: the joints sit where the parts meet', (style) => {
    const file = glb(style);
    const near = (node: string, rig: Vec3, pad: number): boolean => {
      const b = readGlbWorldBounds(file, (n) => n === node);
      const p = rigToScull(rig);
      return !!b && ([0, 1, 2] as const).every((i) => p[i] >= b.min[i]! - pad && p[i] <= b.max[i]! + pad);
    };
    for (const [side, prefix, j] of [['left', 'Left', PUPPET_LEFT], ['right', 'Right', PUPPET_RIGHT]] as const) {
      // Carved in one with the limb, and a ball over it for the puppet.
      for (const node of [`${prefix}Arm_Fore_Wood`, `${prefix}Arm_Fore_Joint`, `${prefix}Arm_Fore_Jacket`]) expect(near(node, j.elbow, 0), node).toBe(true);
      for (const node of [`${prefix}Arm_Fore_Wood`, `${prefix}Hand_Joint`]) expect(near(node, j.wrist, 0), node).toBe(true);
      expect(near(`${prefix}Hand_Wood`, j.grip, 0.005), `${side} grip`).toBe(true);
      for (const node of [`${prefix}Shin_Wood`, `${prefix}Knee_Joint`, `${prefix}Shin_Trouser`]) expect(near(node, j.knee, 0), node).toBe(true);
      expect(near(`${prefix}Shin_Wood`, j.ankle, 0.06), `${side} ankle`).toBe(true);
    }
  });

  it.each(STYLES)('%s: has a face and every hairstyle, and all of it moves with the head', (style) => {
    const all = names(style);
    const hair = all.filter((n) => n.startsWith('Hair_') && n !== 'Hair_Brows');
    expect(new Set(hair.map((n) => n.split('_')[1]))).toEqual(new Set(['Short', 'Long', 'Buzz', 'Bun']));
    for (const n of [...hair, 'Hair_Brows', 'Head_Mouth', 'Head_Eyes']) {
      expect(all, n).toContain(n);
      expect(puppetPartOf(n), n).toBe('head');
    }
  });

  it.each(STYLES)('%s: moves every part it names, the long kit with the limb it is on', (style) => {
    const all = names(style);
    const parts = { Seat_Pan: 'seat', Pelvis: 'pelvis', Torso_Spine: 'chest', Head_Wood: 'head', LeftHand_Wood: 'left:hand', LeftHand_Joint: 'left:fore', RightThigh: 'right:thigh', LeftArm_Upper_Jacket: 'left:upper', LeftArm_Fore_Jacket: 'left:fore', RightThigh_Trouser: 'right:thigh', RightShin_Trouser: 'right:shin', LeftOar_Blade: 'left:oar', RightOar_Gate: 'right:gate' };
    for (const [n, part] of Object.entries(parts)) {
      expect(all, n).toContain(n);
      expect(puppetPartOf(n), n).toBe(part);
    }
    for (const n of ['Hull', 'Deck', 'LeftFoot', 'LeftGate', 'RightRig_Stay1', 'FootStretcher']) expect(puppetPartOf(n), n).toBeNull();
  });
});

describe('the clothes fit', () => {
  const width = (style: string, node: string): number => {
    const b = readGlbWorldBounds(glb(style), (n) => n === node);
    return b ? b.max[0]! - b.min[0]! : NaN;
  };

  it.each(['neutral', 'male'])('%s: the cuff lies on the arm, it does not balloon off it', (style) => {
    for (const side of ['Left', 'Right']) {
      expect(width(style, `${side}Arm_Upper_Trim`) / width(style, `${side}Arm_Upper_Wood`), side).toBeLessThan(0.93); // the puffed sleeves: 0.97 and more
    }
  });

  it.each(STYLES)('%s: a puppet\u2019s balls show round the limb, and the long kit covers them', (style) => {
    for (const side of ['Left', 'Right']) {
      const size = (node: string): number => { const b = readGlbWorldBounds(glb(style), (n) => n === node)!; return b.max[0]! - b.min[0]!; };
      expect(size(`${side}Knee_Joint`)).toBeGreaterThan(0.09);
      const ball = readGlbWorldBounds(glb(style), (n) => n === `${side}Knee_Joint`)!;
      const cloth = readGlbWorldBounds(glb(style), (n) => n === `${side}Shin_Trouser`)!;
      for (const i of [0, 1] as const) expect(cloth.max[i]!).toBeGreaterThan(ball.max[i]!);
      const elbow = readGlbWorldBounds(glb(style), (n) => n === `${side}Arm_Fore_Joint`)!;
      const sleeve = readGlbWorldBounds(glb(style), (n) => n === `${side}Arm_Fore_Jacket`)!;
      expect(sleeve.min[1]!).toBeLessThan(elbow.min[1]!);
    }
  });
});

describe('the puppet stroke', () => {
  it('slides a real slide and swings a real arc', () => {
    expect(PUPPET_SLIDE_M).toBeGreaterThan(0.35);
    expect(((PUPPET_FINISH_SWEEP - PUPPET_CATCH_SWEEP) * 180) / Math.PI).toBeGreaterThan(90);
    expect(at(0).hipZ).toBeGreaterThan(at(0.5).hipZ);
  });

  it('law: every limb stays joined, and the hands stay on the handles', () => {
    fc.assert(
      fc.property(phaseArb, ampArb, (phase, amp) => {
        const pose = at(phase, amp);
        const sweep = puppetSweep(phase, amp);
        for (const [side, j] of SIDES) {
          const m = (part: 'upper' | 'fore' | 'hand' | 'thigh' | 'shin') => pose.parts[`${side}:${part}`];
          expect(gap(move(m('upper'), rigToScull(j.elbow)), move(m('fore'), rigToScull(j.elbow)))).toBeLessThan(1e-4);
          expect(gap(move(m('thigh'), rigToScull(j.knee)), move(m('shin'), rigToScull(j.knee)))).toBeLessThan(1e-4);
          expect(gap(move(pose.parts.chest, rigToScull(j.shoulder)), move(m('upper'), rigToScull(j.shoulder)))).toBeLessThan(1e-4);
          // The shoe is screwed to the stretcher; the shin ends there.
          expect(gap(move(m('shin'), rigToScull(j.ankle)), rigToScull(j.ankle))).toBeLessThan(0.012);
          // The fist is on the shaft and the forearm reaches it.
          expect(gap(move(m('hand'), rigToScull(j.grip)), rigToScull(puppetGrip(side, sweep, pose.droopRad)))).toBeLessThan(1e-4);
          expect(gap(move(m('fore'), rigToScull(j.wrist)), move(m('hand'), rigToScull(j.wrist)))).toBeLessThan(0.05);
        }
      }),
    );
  });

  it('law: the handles never pass through each other, the knees or the chest', () => {
    fc.assert(
      fc.property(phaseArb, (phase) => {
        const pose = at(phase);
        const grip = puppetGrip('right', puppetSweep(phase, 1), pose.droopRad);
        // The two fists: 4 cm each side of the middle at least.
        expect(grip[0]).toBeGreaterThan(0.04);
        const chest = move(pose.parts.chest, rigToScull([0, 0.6, 0.11]));
        expect(grip[2]).toBeGreaterThan(-chest[2] - 0.05);
      }),
    );
  });

  it('law: a pose is finite and continuous round the cycle', () => {
    fc.assert(
      fc.property(phaseArb, (phase) => {
        const a = at(phase);
        const b = at((phase + 1e-4) % 1);
        for (const key of Object.keys(a.parts) as (keyof typeof a.parts)[]) {
          a.parts[key].forEach((v, i) => {
            expect(Number.isFinite(v)).toBe(true);
            expect(Math.abs(v - b.parts[key][i]!)).toBeLessThan(0.02);
          });
        }
      }),
    );
  });
});

describe('the puppet blade', () => {
  it('law: covered on the drive, clear of the water in the middle of the recovery', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 0.499, noNaN: true }), (phase) => {
        expect(puppetBladeHeightM(phase)).toBeLessThanOrEqual(-0.03);
        expect(puppetFeatherRad(phase)).toBe(0);
      }),
    );
    expect(puppetBladeHeightM(0.75)).toBeCloseTo(PUPPET_BLADE_CLEARANCE_M, 6);
    expect(puppetFeatherRad(0.75)).toBeCloseTo(Math.PI / 2, 6);
  });

  it('law: is lifted out before it turns flat, and squared before it goes in', () => {
    fc.assert(
      fc.property(phaseArb, (phase) => {
        // Half turned, the spoon still hangs 12 cm: it must not drag.
        if (puppetFeatherRad(phase) > 0.8) expect(puppetBladeHeightM(phase)).toBeGreaterThan(0.05);
      }),
    );
  });

  it('law: the oar puts the spoon at that height over the waterline', () => {
    fc.assert(
      fc.property(phaseArb, (phase) => {
        const pose = at(phase);
        for (const side of ['left', 'right'] as const) {
          const spoon = puppetSpoon(side, puppetSweep(phase, 1), pose.droopRad);
          expect(spoon[1] - PUPPET_WATERLINE_Y).toBeCloseTo(puppetBladeHeightM(phase), 6);
          // …and that is where the oar's matrix carries the drawn spoon.
          const s = side === 'left' ? -1 : 1;
          const rest = puppetSpoon(side, 0, (10 * Math.PI) / 180);
          const drawn = move(puppetPartTransform(`${side === 'left' ? 'Left' : 'Right'}Oar_Blade`, pose)!, rest);
          expect(gap(drawn, spoon)).toBeLessThan(1e-4);
          expect(Math.sign(-spoon[0])).toBe(s);
        }
      }),
    );
    expect(PUPPET_GATE[1]).toBeGreaterThan(0);
  });

  it('the blade starts toward the bow and finishes toward the stern', () => {
    expect(puppetSpoon('left', PUPPET_CATCH_SWEEP, 0.2)[2]).toBeGreaterThan(puppetSpoon('left', PUPPET_FINISH_SWEEP, 0.2)[2]);
  });
});

describe('warpPuppetPhase', () => {
  it('law: monotonic, with the finish at the drive fraction', () => {
    fc.assert(
      fc.property(phaseArb, phaseArb, fc.double({ min: 0.3, max: 0.5, noNaN: true }), (a, b, df) => {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        expect(warpPuppetPhase(lo, df)).toBeLessThanOrEqual(warpPuppetPhase(hi, df) + 1e-12);
        expect(warpPuppetPhase(df, df)).toBeCloseTo(0.5, 9);
        expect(warpPuppetPhase(0, df)).toBe(0);
      }),
    );
  });
});

describe('headwear fits the head it is on', () => {
  const box = (style: string, node: string) => readGlbWorldBounds(glb(style), (n) => n === node)!;

  it.each(STYLES)('%s: a brim leaves the eyes clear', (style) => {
    const eyes = box(style, 'Head_Eyes');
    for (const hat of ['Cap', 'Visor']) expect(box(style, `Hat_${hat}_Brim`).min[1]!, hat).toBeGreaterThan(eyes.max[1]!);
    expect(box(style, 'Hat_Beanie_Cuff').max[1]!).toBeGreaterThan(eyes.max[1]!);
  });

  it.each(STYLES)('%s: a visor and a cuff lie on the head, they do not stand off it like a halo', (style) => {
    const head = box(style, 'Head_Wood');
    const deep = head.max[2]! - head.min[2]!;
    for (const node of ['Hat_Visor_Band', 'Hat_Beanie_Cuff', 'Hat_Cap_Crown']) {
      const hat = box(style, node);
      expect((hat.max[2]! - hat.min[2]!) / deep, node).toBeLessThan(1.25);
    }
  });

  it.each(STYLES)('%s: no hair stands above a cap or a beanie', (style) => {
    for (const hair of ['Short', 'Long', 'Buzz']) {
      const top = box(style, `Hair_${hair}_Carved`).max[1]!;
      for (const node of ['Hat_Cap_Crown', 'Hat_Beanie_Dome']) expect(box(style, node).max[1]!, `${hair} under ${node}`).toBeGreaterThan(top);
    }
  });
});
