import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { mat4 } from '../../math/mat4';
import {
  FIGURE_CAP_BY_TIER,
  FIGURE_DRAW_AHEAD_M,
  FIGURE_KIT_IDS,
  FIGURE_MAX_DRAWN,
  createFiguresScene,
  figureMeshCapacity,
  jointChild,
  yawChild,
  type FigureRider,
} from '../figuresScene';
import { figurePose } from '../../../scenery/figurePose';
import type { TowpathLookup } from '../../../scenery/towpathFigures';

// A straight 2 km course along −z (the engine's forward).
const straight = (): RouteCurve => new RouteCurve(Array.from({ length: 21 }, (_, i) => vec3(0, 0, -i * 100)));
const bothBanks: TowpathLookup = () => ({ offsetMeters: 22, kind: 'foot' });
const onBank = (_s: number, side: 'left' | 'right', offset: number) => ({ d: side === 'left' ? -offset : offset, y: 0.3 });
const at = (m: Float32Array, i: number): number => m[i] ?? Number.NaN;

describe('figures scene (#1146 FR3)', () => {
  it('every tier, ultra included, fits the figure buffers', () => {
    for (const cap of Object.values(FIGURE_CAP_BY_TIER)) expect(cap).toBeLessThanOrEqual(FIGURE_MAX_DRAWN);
    expect(FIGURE_CAP_BY_TIER.ultra).toBe(FIGURE_CAP_BY_TIER['extra-high']);
  });

  it('Scenario: walkers on a route with a towpath, at tier medium and above', () => {
    const scene = createFiguresScene({ curve: straight(), totalMetres: 2000, routeKey: 'r1', towpathAt: bothBanks, placeOnBank: onBank, tier: 'medium' });
    expect(scene.figures.length).toBeGreaterThan(5);
    const out = scene.update(0, 1 / 60);
    expect(scene.telemetry.drawn).toBeGreaterThan(0);
    expect(scene.telemetry.drawn).toBeLessThanOrEqual(FIGURE_CAP_BY_TIER.medium);
    // Every drawn figure is a whole body: one torso and one head each, two of each limb.
    const count = (id: string) => out.get(id as never)?.length ?? 0;
    const torsos = count(FIGURE_KIT_IDS.torsoWalker) + count(FIGURE_KIT_IDS.torsoRower) + count(FIGURE_KIT_IDS.torsoCyclist);
    expect(torsos).toBe(scene.telemetry.drawn);
    expect(count(FIGURE_KIT_IDS.head)).toBe(scene.telemetry.drawn);
    expect(count(FIGURE_KIT_IDS.arm)).toBe(2 * scene.telemetry.drawn);
    expect(count(FIGURE_KIT_IDS.shin)).toBe(2 * scene.telemetry.drawn);
    expect(count(FIGURE_KIT_IDS.bicycle)).toBe(count(FIGURE_KIT_IDS.torsoCyclist));
    for (const n of scene.telemetry.near) {
      expect(Math.abs(n.d)).toBeGreaterThan(15);
      expect(n.s).toBeLessThanOrEqual(FIGURE_DRAW_AHEAD_M);
    }
  });

  it('draws nobody below tier medium, or without a towpath', () => {
    for (const tier of ['basic', 'low']) {
      const scene = createFiguresScene({ curve: straight(), totalMetres: 2000, routeKey: 'r1', towpathAt: bothBanks, placeOnBank: onBank, tier });
      scene.update(0, 0.1);
      expect(scene.telemetry.drawn).toBe(0);
    }
    const bare = createFiguresScene({ curve: straight(), totalMetres: 2000, routeKey: 'r1', placeOnBank: onBank, tier: 'high' });
    expect(bare.figures).toEqual([]);
  });

  it('the figures move: a walker is somewhere else a few seconds later', () => {
    const scene = createFiguresScene({ curve: straight(), totalMetres: 2000, routeKey: 'r2', towpathAt: bothBanks, placeOnBank: onBank, tier: 'high' });
    const walker = scene.figures.find((f) => f.kind === 'walker')!;
    const s0 = walker.s;
    for (let i = 0; i < 120; i++) scene.update(0, 1 / 30);
    expect(Math.abs(walker.s - s0)).toBeGreaterThan(4);
  });

  it('a venue figure stands at its anchor, and is drawn whatever the towpath', () => {
    const scene = createFiguresScene({ curve: straight(), totalMetres: 2000, routeKey: 'r3', placeOnBank: onBank, tier: 'medium' });
    scene.add([{ kind: 'carrier', side: 'left', s: 10, direction: 1, phase: 0, lane: 0, range: [0, 30], anchor: { d: -14, y: 0.4 } }]);
    const out = scene.update(0, 0.1);
    expect(scene.telemetry.near[0]?.d).toBe(-14);
    expect(out.get(FIGURE_KIT_IDS.scull)?.length).toBe(1);
    // The torso stands on the anchor: hips a leg's length above it.
    const torso = out.get(FIGURE_KIT_IDS.torsoRower)![0]!;
    expect(at(torso, 12)).toBeCloseTo(-14, 3);
    expect(at(torso, 13)).toBeGreaterThan(1.1);
    // Drawn from the kit's millimetres: the torso's up axis is 0.001 long.
    expect(Math.hypot(at(torso, 4), at(torso, 5), at(torso, 6))).toBeCloseTo(0.001, 6);
  });

  it('draws the start venue people at every tier, even where towpath figures are off (FR7)', () => {
    const scene = createFiguresScene({ curve: straight(), totalMetres: 2000, routeKey: 'r4', towpathAt: bothBanks, placeOnBank: onBank, tier: 'basic' });
    scene.add([
      { kind: 'stander', side: 'right', s: 20, direction: 1, phase: 0, lane: 0, range: [20, 20], anchor: { d: 12, y: 0.3 } },
      { kind: 'carrier', side: 'right', s: 10, direction: 1, phase: 0, lane: 0, range: [6, 34], anchor: { d: 14, y: 0.3 } },
    ]);
    scene.update(0, 0.1);
    expect(scene.telemetry.drawn).toBe(2);
    expect(scene.telemetry.near.every((n) => n.kind === 'stander' || n.kind === 'carrier')).toBe(true);
  });

  it('every kit mesh has room for the most figures any tier draws', () => {
    expect(figureMeshCapacity(FIGURE_KIT_IDS.arm)).toBe(2 * figureMeshCapacity(FIGURE_KIT_IDS.head));
  });
});

describe('jointChild', () => {
  it('Law: a posed limb is still a rigid rotation (unit, orthogonal axes)', () => {
    fc.assert(
      fc.property(fc.double({ min: -4, max: 4, noNaN: true }), fc.double({ min: -4, max: 4, noNaN: true }), (a, b) => {
        const parent = jointChild(mat4(), new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 0, 1, 0, a);
        const m = jointChild(mat4(), parent, 0.1, -0.45, 0.2, b);
        const x = [at(m, 0), at(m, 1), at(m, 2)];
        const y = [at(m, 4), at(m, 5), at(m, 6)];
        expect(Math.hypot(...x)).toBeCloseTo(1, 5);
        expect(Math.hypot(...y)).toBeCloseTo(1, 5);
        expect(x[0]! * y[0]! + x[1]! * y[1]! + x[2]! * y[2]!).toBeCloseTo(0, 5);
      }),
    );
  });

  it('a positive hip angle swings the foot forward (+X)', () => {
    const id = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const thigh = jointChild(mat4(), id, 0, 0, 0, 0.5);
    const knee = jointChild(mat4(), thigh, 0, -0.45, 0, 0);
    expect(at(knee, 12)).toBeGreaterThan(0.2);
    expect(at(knee, 13)).toBeLessThan(-0.35);
  });
});

describe('figure riders: the coach in the launch (#1324)', () => {
  const coachAt = (x: number, z: number, yaw: number): FigureRider => {
    const root = yawChild(mat4(), mat4(), x, 0.45, z, yaw);
    return { root, kind: 'coach', pose: figurePose('coach', 0.25) };
  };

  it('#1324: a rider (the coach) is drawn whole at every tier, even with nobody on the bank', () => {
    for (const tier of ['basic', 'low', 'medium']) {
      const scene = createFiguresScene({ curve: straight(), totalMetres: 2000, routeKey: 'r1', placeOnBank: onBank, tier });
      const out = scene.update(0, 1 / 60, [coachAt(3, 4, 1)]);
      const count = (id: string) => out.get(id as never)?.length ?? 0;
      expect(count(FIGURE_KIT_IDS.torsoCoach)).toBe(1);
      expect(count(FIGURE_KIT_IDS.head)).toBe(1);
      expect(count(FIGURE_KIT_IDS.arm)).toBe(2);
      expect(count(FIGURE_KIT_IDS.thigh)).toBe(2);
      expect(count(FIGURE_KIT_IDS.shin)).toBe(2);
      expect(count(FIGURE_KIT_IDS.megaphone)).toBe(1);
      expect(count(FIGURE_KIT_IDS.torsoWalker)).toBe(0);
      expect(scene.telemetry.drawn).toBe(0);
    }
  });

  it('#1324: a full bank of figures never pushes the coach out — the meshes hold every body plus the rider', () => {
    for (const id of Object.values(FIGURE_KIT_IDS)) {
      const perBody = id === FIGURE_KIT_IDS.arm || id === FIGURE_KIT_IDS.thigh || id === FIGURE_KIT_IDS.shin ? 2 : 1;
      if (id === FIGURE_KIT_IDS.torsoCoach || id === FIGURE_KIT_IDS.megaphone) expect(figureMeshCapacity(id)).toBe(1);
      else expect(figureMeshCapacity(id)).toBe((FIGURE_MAX_DRAWN + 1) * perBody);
    }
    const scene = createFiguresScene({ curve: straight(), totalMetres: 2000, routeKey: 'busy', towpathAt: bothBanks, placeOnBank: onBank, tier: 'extra-high' });
    const out = scene.update(0, 1 / 60, [coachAt(0, 0, 0)]);
    expect(out.get(FIGURE_KIT_IDS.head)!.length).toBe(scene.telemetry.drawn + 1);
    expect(out.get(FIGURE_KIT_IDS.torsoCoach)!.length).toBe(1);
  });

  it('#1324: the megaphone is in the hand, level, its bell pointing the way the coach faces', () => {
    const yaw = 0.9;
    const scene = createFiguresScene({ curve: straight(), totalMetres: 2000, routeKey: 'r1', placeOnBank: onBank, tier: 'basic' });
    const out = scene.update(0, 1 / 60, [coachAt(1, 0, yaw)]);
    const meg = out.get(FIGURE_KIT_IDS.megaphone)![0]!;
    const k = 1000; // kit mm → m scale undone
    // Bell axis (+X) is horizontal and along the coach's facing (cos yaw, 0, sin yaw).
    expect(at(meg, 0) * k).toBeCloseTo(Math.cos(yaw), 6);
    expect(at(meg, 1) * k).toBeCloseTo(0, 6);
    expect(at(meg, 2) * k).toBeCloseTo(Math.sin(yaw), 6);
    // Held at about chest height or above while raised, and within arm's reach of the coach.
    expect(at(meg, 13)).toBeGreaterThan(0.45 + 1.1);
    expect(Math.hypot(at(meg, 12) - 1, at(meg, 14))).toBeLessThan(0.75);
  });

  it('yawChild turns a body about the vertical, + toward +Z, and keeps it upright', () => {
    fc.assert(
      fc.property(fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), (yaw) => {
        const m = yawChild(mat4(), mat4(), 1, 2, 3, yaw);
        expect(at(m, 0)).toBeCloseTo(Math.cos(yaw), 6);
        expect(at(m, 2)).toBeCloseTo(Math.sin(yaw), 6);
        expect(at(m, 5)).toBeCloseTo(1, 6);
        expect([at(m, 12), at(m, 13), at(m, 14)]).toEqual([1, 2, 3]);
      }),
    );
  });
});
