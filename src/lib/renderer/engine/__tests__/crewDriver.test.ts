import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mat4, type Mat4 } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import { crewStrokePose, oarSweep, type MutVec3 } from '../../plan/crewStroke';
import { scullPrimitiveTransform } from '../../plan/scullInstances';
import { coachGlbFor, crewGlbFor } from '../assetStreaming';
import { DEFAULT_GRAPHICS_FEATURES, otherPuppetFigure, puppetFigureFor } from '../../../scene/graphicsFeatures';
import { crewDriverFor, type ScullPoseArgs } from '../crewDriver';
import { hullSitFor, sceneryLoaderFeatures } from '../featureOptions';
import { createPlacement, placeBoat, type BoatMotion } from '../characterPlacement';
import { BLADE_WASH_LIFETIME_SEC, OAR_SPLASH_KIND_DROP, OAR_SPLASH_KIND_WASH, createOarSplashState, updateBladeWater } from '../oarSplashParticles';
import { createPuddleDecalState, updatePuddleDecals } from '../puddleDecals';
import { hiddenInCockpit } from '../camera';
import { RouteCurve } from '../../math/curve';
import { WATER_SURFACE_Y } from '../../plan/waterStrip';

const identity = (): Mat4 => { const m = mat4(); m[0] = m[5] = m[10] = m[15] = 1; return m; };
const args = (): ScullPoseArgs => ({ boatTrs: identity(), sweep: 0, stroke: crewStrokePose('male', 0), bladeHeightRad: 0, featherRad: 0 });
const phase = fc.double({ min: 0, max: 0.999, noNaN: true });

describe('crewDriverFor', () => {
  it('the first rig rows exactly as it did', () => {
    fc.assert(fc.property(phase, (p) => {
      const a = crewDriverFor(false).pose(args(), 'female', p, 1);
      expect(a.sweep).toBe(oarSweep('female', p, 1));
      expect(a.stroke).toEqual(crewStrokePose('female', a.sweep));
    }));
  });

  it('two boats with a puppet do not share a pose', () => {
    const driver = crewDriverFor(true);
    const a = driver.pose(args(), 'male', 0, 1);
    const b = driver.pose(args(), 'male', 0.5, 1);
    expect(a.stroke).not.toBe(b.stroke);
    // …and a record keeps the pose it has, so a frame allocates none.
    const kept = a.stroke;
    expect(driver.pose(a, 'male', 0.3, 1).stroke).toBe(kept);
  });

  it('a puppet hull does not move with the stroke; its seat does', () => {
    const driver = crewDriverFor(true);
    const model = (nodeName: string, p: number) => Array.from(scullPrimitiveTransform(mat4(), { nodeName, nodeWorld: identity() }, driver.pose(args(), 'male', p, 1)));
    expect(model('Hull', 0)).toEqual(model('Hull', 0.5));
    expect(model('Seat_Pan', 0)[14]! - model('Seat_Pan', 0.5)[14]!).toBeCloseTo(-0.425, 2);
  });

  it('the spoons are on their own sides', () => {
    const driver = crewDriverFor(true);
    const a = driver.pose(args(), 'male', 0, 1);
    const out: MutVec3 = [0, 0, 0];
    expect(driver.spoon('left', a, out)[0]).toBeGreaterThan(1);
    expect(driver.spoon('right', a, out)[0]).toBeLessThan(-1);
  });
});

describe('the puppet flag', () => {
  const only = (id: string) => ({ ...DEFAULT_GRAPHICS_FEATURES, [id]: true });
  it('brings the puppet crew and its hull', () => {
    expect(puppetFigureFor(undefined)).toBeNull();
    expect(hullSitFor(undefined)).toBeUndefined();
    expect(sceneryLoaderFeatures(only('puppet-rower'))).toMatchObject({ figure: 'neutral' });
    expect(hullSitFor({ ...only('puppet-rower'), 'water-flat-strip': true })).toBeCloseTo(0.04, 9);
  });
  it('the rower chooses the build', () => {
    expect(puppetFigureFor(DEFAULT_GRAPHICS_FEATURES, 'male')).toBeNull();
    expect(sceneryLoaderFeatures(only('puppet-rower'), 'female').figure).toBe('female');
  });

  it('a man and a woman row in one field; the neutral build rows for both crews', () => {
    expect([crewGlbFor('male', 'male'), crewGlbFor('male', 'female')]).toEqual(['scull-puppet-male.glb', 'scull-puppet-female.glb']);
    expect([crewGlbFor('neutral', 'male'), crewGlbFor('neutral', 'female')]).toEqual(['scull-puppet-neutral.glb', 'scull-puppet-neutral.glb']);
    expect([crewGlbFor(null, 'male'), crewGlbFor(undefined, 'female')]).toEqual(['scull-male.glb', 'scull-female.glb']);
    // Below high the same crews come from their light models; the first crews have none.
    for (const tier of ['basic', 'low', 'medium']) expect(crewGlbFor('neutral', 'male', tier)).toBe('scull-puppet-neutral.lod1.glb');
    for (const tier of ['high', 'extra-high', 'ultra', undefined]) expect(crewGlbFor('neutral', 'male', tier)).toBe('scull-puppet-neutral.glb');
    expect(crewGlbFor(null, 'male', 'low')).toBe('scull-male.glb');
    // The coach stands off across the water: light on high as well.
    for (const tier of ['basic', 'low', 'medium', 'high']) expect(coachGlbFor('female', tier)).toBe('coach-launch-female.lod1.glb');
    for (const tier of ['extra-high', 'ultra', undefined]) expect(coachGlbFor('female', tier)).toBe('coach-launch-female.glb');
    expect([otherPuppetFigure('male'), otherPuppetFigure('female'), otherPuppetFigure('neutral')]).toEqual(['female', 'male', null]);
  });

  it('the cockpit view leaves the puppet’s head and trunk out, not its hands', () => {
    for (const n of ['Neck_Wood', 'Hat_Cap_Brim', 'Head_Wood', 'Torso_Collar_Trim']) expect(hiddenInCockpit(n), n).toBe(true);
    for (const n of ['LeftHand_Wood', 'LeftArm_Fore_Wood', 'LeftArm_Fore_Jacket', 'LeftThigh', 'LeftShin_Trouser']) expect(hiddenInCockpit(n), n).toBe(false);
  });
});

describe('a boat that lies in the water', () => {
  const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, 100), vec3(0, 0, 200)]);
  const frame = { paceSPer500: 120, distanceMeters: 50, cadence: 20, isPlaying: true, holdBoat: false, finished: false, intensityFactor: 1, elapsedSeconds: 25, ghost: null };
  const y = (options: Parameters<typeof placeBoat>[6]) => placeBoat(createPlacement(), curve, frame, 200, 200, 0, options).modelMatrix[13]!;
  const motion: BoatMotion = { surgeOffsetMetres: 0, pitchRad: 0, balanceRollRad: 0, yawDeltaRad: 0, trimRad: 0, heaveMetres: 0.01 };
  it('sits its own height over the still water, or over the drawn surface', () => {
    expect(y({ sitMetres: 0.04 })).toBeCloseTo(WATER_SURFACE_Y + 0.04, 5);
    expect(y({ sitMetres: 0.04, surface: () => ({ y: 0.3, gx: 0, gz: 0 }) })).toBeCloseTo(0.34, 5);
    expect(y({ sitMetres: 0.04, motion })).toBeCloseTo(WATER_SURFACE_Y + 0.05, 5);
  });
  it('without a sit height keeps the old lift', () => {
    expect(y({})).toBeCloseTo(0.2, 5);
  });
});

describe('oar-water', () => {
  const blades = { portX: 3, portZ: 11, stbdX: -3, stbdZ: 12 };
  const particles = (s: ReturnType<typeof createOarSplashState>) =>
    Array.from({ length: s.spawnCount }, (_, i) => Array.from(s.pool.slice(i * 12, i * 12 + 12)));
  const tipOf = (p: number[]) => (p[0]! > 0 ? [3, 11] : [-3, 12]);
  // Heading 0: the bow is +z.
  const cross = (from: number, to: number, amp = 1) => {
    const s = createOarSplashState();
    s.lastPhase = from;
    updateBladeWater(s, blades, 0, to, amp, 0.02);
    return particles(s);
  };

  it('throws small drops off the spoons: toward the bow going in, fewer toward the stern coming out', () => {
    const entry = cross(0.99, 0.01).filter((p) => p[8] === OAR_SPLASH_KIND_DROP);
    const exit = cross(0.49, 0.51).filter((p) => p[8] === OAR_SPLASH_KIND_DROP);
    expect(entry.length).toBeGreaterThan(exit.length);
    expect(exit.length).toBeGreaterThan(0);
    for (const p of [...entry, ...exit]) {
      expect(Math.hypot(p[0]! - tipOf(p)[0]!, p[2]! - tipOf(p)[1]!)).toBeLessThan(0.3);
      expect(p[5]!).toBeLessThan(0.05);
      // It has landed when its life ends.
      expect(p[10]! * p[4]! - 4.9 * p[4]! ** 2).toBeLessThanOrEqual(1e-3);
    }
    expect(entry.every((p) => p[7]! > 0)).toBe(true);
    expect(exit.every((p) => p[7]! < 0)).toBe(true);
  });

  it('lays wash behind the blade on the drive only, and none when nobody rows', () => {
    const wash = (warped: number, amp: number) => {
      const s = createOarSplashState();
      s.lastPhase = warped;
      for (let i = 0; i < 6; i += 1) updateBladeWater(s, blades, 0, warped, amp, 1 / 60);
      return particles(s).filter((p) => p[8] === OAR_SPLASH_KIND_WASH);
    };
    expect(wash(0.25, 1).length).toBeGreaterThanOrEqual(2);
    expect(wash(0.25, 1).every((p) => Math.abs(p[4]! - BLADE_WASH_LIFETIME_SEC) < 1e-6)).toBe(true);
    // A slow frame spreads its patches along the way the blade went, not in one white heap.
    const s = createOarSplashState();
    s.lastPhase = 0.1;
    updateBladeWater(s, blades, 0, 0.1, 1, 0.01);
    updateBladeWater(s, { portX: 3, portZ: 9, stbdX: -3, stbdZ: 10 }, 0, 0.3, 1, 0.2);
    const port = particles(s).filter((p) => p[0]! > 0).map((p) => p[2]!);
    expect(Math.max(...port) - Math.min(...port)).toBeGreaterThan(1);
    expect(wash(0.75, 1)).toEqual([]);
    expect(wash(0.25, 0)).toEqual([]);
    expect(cross(0.99, 0.01, 0)).toEqual([]);
  });

  it('the puddles open where the spoons come out', () => {
    const s = createPuddleDecalState();
    const step = (warpedPhase: number) => updatePuddleDecals(s, { boatKey: 'a', boatWorldX: 100, boatWorldZ: 100, boatHeadingRadians: 0, warpedPhase, strokeAmplitude: 1, dtSeconds: 0, blades });
    step(0.5);
    step(0.6);
    expect(Array.from(s.pool.slice(0, 2))).toEqual([3, 11]);
    expect(Array.from(s.pool.slice(4, 6))).toEqual([-3, 12]);
  });
});
