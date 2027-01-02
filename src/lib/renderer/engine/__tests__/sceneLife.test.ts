import { describe, expect, it, vi } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { createSceneLife, type SceneLifeModel } from '../sceneLife';
import { BIRD_KIT_IDS } from '../wildlifeScene';
import { COACH_FIGURE_KIT_IDS, FIGURE_KIT_IDS } from '../figuresScene';
import { COACH_LAUNCH_MESH_ID, LAUNCH_COCKPIT_M } from '../../plan/coachLaunch';
import { COACH_PARTS, coachMeshId } from '../../plan/coachCrew';
import { DEFAULT_CREW_PALETTE } from '../../plan/crewPalette';

const straight = (): RouteCurve => new RouteCurve(Array.from({ length: 21 }, (_, i) => vec3(0, 0, -i * 100)));
const telemetry = () => ({
  wildlife: { total: 0, drawn: 0, scattered: 0, kitFailed: 0, near: [] },
  coachLaunch: { visible: false, s: 0, lateral: 0, gapM: 0, kitFailed: false, coach: { drawn: false, facingErrorDeg: 0 } },
  figures: { total: 0, drawn: 0, parts: 0, kitFailed: 0, near: [], startVenue: null },
});
const model: SceneLifeModel = {
  positions: new Float32Array(9),
  normals: new Float32Array(9),
  indices: new Uint16Array([0, 1, 2]),
  colors: new Float32Array(12),
  baseColor: [1, 1, 1, 1],
};
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('scene life (#1146)', () => {
  it('registers the birds, launch and figure parts, then draws them each frame', async () => {
    const t = telemetry();
    const life = createSceneLife({
      routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'medium', telemetry: t,
      towpathForProgress: (_p, side) => (side === 'right' ? { offsetMeters: 24, kind: 'foot' } : null),
    });
    const register = vi.fn();
    const setInstances = vi.fn();
    life.loadKits(async () => model, { register }, () => false);
    await flush();
    const ids = register.mock.calls.map((c) => (c[0] as { id: string }).id);
    expect(ids).toEqual(expect.arrayContaining([COACH_LAUNCH_MESH_ID, ...Object.values(BIRD_KIT_IDS), ...Object.values(FIGURE_KIT_IDS)]));
    life.update({ time: 0, boatS: 0, direction: 1, structuredWorkout: true, finished: false }, { setInstances });
    life.update({ time: 0.5, boatS: 2, direction: 1, structuredWorkout: true, finished: false }, { setInstances });
    expect(t.coachLaunch.visible).toBe(true);
    expect(t.figures.drawn).toBeGreaterThan(0);
    expect(setInstances).toHaveBeenCalledWith(FIGURE_KIT_IDS.head, expect.any(Array));
  });

  it('a club at the start brings its people and its stage, pontoon, launch and rack', () => {
    const t = telemetry();
    const life = createSceneLife({
      routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'low', telemetry: t,
      waterEdgesForProgress: () => ({ left: 12, right: 12 }),
    });
    const furniture = life.startVenueFurniture([{ modelId: 'r-153-newell-boathouse', progress: 0.01, bankSide: 'left' }]);
    expect(furniture.map((f) => f.id)).toEqual(['a03-pontoon-floating-dock', 'a08-umpire-launch', 'b04-boat-rack-outdoor']);
    expect(t.figures.startVenue).toEqual({ name: 'Newell Boathouse', side: 'left', source: 'venue-kit' });
    expect(t.figures.total).toBe(4);
    expect(life.startVenueFurniture([])).toEqual([]);
  });

  it('a kit that fails to load is counted, and a disposed scene registers nothing', async () => {
    const t = telemetry();
    const life = createSceneLife({ routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'medium', telemetry: t });
    life.loadKits(() => Promise.reject(new Error('404')), { register: vi.fn() }, () => false);
    await flush();
    expect(t.wildlife.kitFailed).toBe(2);
    expect(t.coachLaunch.kitFailed).toBe(true);
    const register = vi.fn();
    life.loadKits(async () => model, { register }, () => true);
    await flush();
    expect(register).not.toHaveBeenCalled();
  });
});

describe('people on the bank keep off the water the scene draws', () => {
  // Seen on the Aarkanaal course (rownative 140): the water drawn beside the
  // boat reached well past the measured shore (another leg's water, bridged
  // to this one), and the walkers on the towpath under it stood on the water.
  // The straight course runs to -Z, so its right bank is +X.
  const walkers = (onDrawnWater?: (x: number, z: number) => boolean) => {
    const t = telemetry();
    const life = createSceneLife({
      routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'extra-high', telemetry: t,
      waterEdgesForProgress: () => ({ left: 10, right: 10 }),
      towpathForProgress: (_p, side) => (side === 'right' ? { offsetMeters: 14, kind: 'foot' } : null),
      ...(onDrawnWater ? { onDrawnWater } : {}),
    });
    const setInstances = vi.fn();
    const near: { s: number; d: number }[] = [];
    for (let boatS = 0; boatS <= 1800; boatS += 150) {
      life.update({ time: boatS, boatS, direction: 1, structuredWorkout: false, finished: false }, { setInstances });
      near.push(...t.figures.near.map(({ s, d }) => ({ s, d })));
    }
    return { near, total: t.figures.total };
  };

  it('stands them on the towpath where the drawn water ends at the measured shore', () => {
    const { near } = walkers(() => false);
    expect(near.length).toBeGreaterThan(0);
    for (const { d } of near) expect(Math.abs(Math.abs(d) - 14)).toBeLessThanOrEqual(0.6 + 1e-6);
  });

  it('Scenario: a wider drawn water covers the towpath, so they stand past its edge, on land', () => {
    const wet = (x: number) => x > -10 && x < 30;
    const { near } = walkers((x) => wet(x));
    expect(near.length).toBeGreaterThan(0);
    for (const { s, d } of near) {
      expect({ s, d, onWater: wet(d) || wet(d - 1) }).toEqual({ s, d, onWater: false });
      expect(d).toBeLessThan(40);
    }
  });

  it('Scenario: with no land near the bank, nobody is drawn there, and nobody walks onto it', () => {
    const { near, total } = walkers((x) => x > -10 && x < 500);
    expect(total).toBe(0);
    expect(near).toEqual([]);
  });

  it('a walker turns back where the towpath goes under the drawn water', () => {
    // Water over the towpath from 1000 m along the course (z < -1000), none to land on.
    const wetAt = (x: number, z: number) => x > -10 && (x < 10 || (z < -1000 && x < 500));
    const { near } = walkers(wetAt);
    expect(near.length).toBeGreaterThan(0);
    for (const { s, d } of near) expect({ s: Math.round(s), d, ok: s < 1000 }).toEqual({ s: Math.round(s), d, ok: true });
  });
});

describe('the coach in the coach launch (#1324)', () => {
  type M = Float32Array | number[];
  const last = (calls: unknown[][], id: string): M[] | undefined => {
    for (let i = calls.length - 1; i >= 0; i--) if (calls[i]![0] === id) return calls[i]![1] as M[];
    return undefined;
  };
  /** A point (metres, world) in the launch's kit frame, metres. The launch matrix scales mm → m. */
  const inLaunch = (launch: M, p: readonly [number, number, number]): [number, number, number] => {
    const d = [p[0] - launch[12]!, p[1] - launch[13]!, p[2] - launch[14]!];
    const col = (c: number) => (d[0]! * launch[c * 4]! + d[1]! * launch[c * 4 + 1]! + d[2]! * launch[c * 4 + 2]!) / 0.001;
    return [col(0), col(1), col(2)];
  };
  /** A kit point (mm) under a part's instance matrix, in world metres. */
  const apply = (m: M, x: number, y: number, z: number): [number, number, number] => [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];

  const setup = async (tier = 'basic') => {
    const t = telemetry();
    // No towpath: the coach still comes aboard, at any tier.
    const life = createSceneLife({ routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier, telemetry: t });
    const register = vi.fn();
    const setInstances = vi.fn();
    life.loadKits(async () => model, { register }, () => false);
    await flush();
    // The launch comes out on the first workout frame; its coach's parts load then.
    life.update({ time: 0, boatS: 0, direction: 1, structuredWorkout: true, finished: false }, { setInstances });
    await flush();
    return { t, life, register, setInstances };
  };

  it('with nobody on the bank, loads the coach parts only once the launch comes out (#1221 fetch cap)', async () => {
    const t = telemetry();
    const life = createSceneLife({ routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'basic', telemetry: t });
    const register = vi.fn();
    life.loadKits(async () => model, { register }, () => false);
    await flush();
    const idsOf = () => register.mock.calls.map((c) => (c[0] as { id: string }).id);
    expect(idsOf()).not.toContain(FIGURE_KIT_IDS.torsoCoach);
    life.update({ time: 0, boatS: 0, direction: 1, structuredWorkout: false, finished: false }, { setInstances: vi.fn() });
    await flush();
    expect(idsOf()).not.toContain(FIGURE_KIT_IDS.torsoCoach);
    life.update({ time: 0.1, boatS: 0, direction: 1, structuredWorkout: true, finished: false }, { setInstances: vi.fn() });
    life.update({ time: 0.2, boatS: 0, direction: 1, structuredWorkout: true, finished: false }, { setInstances: vi.fn() });
    await flush();
    const ids = idsOf();
    expect(ids).toEqual(expect.arrayContaining([...COACH_FIGURE_KIT_IDS]));
    expect(ids.filter((id) => id === FIGURE_KIT_IDS.torsoCoach)).toHaveLength(1);
    expect(ids).not.toContain(FIGURE_KIT_IDS.bicycle);
  });

  it('Scenario: a coach is aboard, feet on the cockpit floor, and rides with the launch', async () => {
    const { t, life, setInstances } = await setup();
    let boatS = 400;
    const torsoInLaunch: [number, number, number][] = [];
    for (let i = 0; i < 60 * 25; i++) {
      life.update({ time: i / 60, boatS, direction: 1, structuredWorkout: true, finished: false }, { setInstances });
      boatS += 4 / 60;
      if (i % 30 !== 0 || i === 0) continue;
      const launch = last(setInstances.mock.calls, COACH_LAUNCH_MESH_ID)![0]!;
      const torsos = last(setInstances.mock.calls, FIGURE_KIT_IDS.torsoCoach)!;
      expect(torsos).toHaveLength(1);
      const torso = torsos[0]!;
      torsoInLaunch.push(inLaunch(launch, [torso[12]!, torso[13]!, torso[14]!]));
      // Feet: each sole (shin kit z = -430 mm → y = -430) on the cockpit floor.
      const shins = last(setInstances.mock.calls, FIGURE_KIT_IDS.shin)!;
      expect(shins).toHaveLength(2);
      for (const shin of shins) {
        const [, y] = inLaunch(launch, apply(shin, 0, -430, 0));
        expect(Math.abs(y - LAUNCH_COCKPIT_M.floorY)).toBeLessThan(0.05);
      }
      // The megaphone is in the hand.
      expect(last(setInstances.mock.calls, FIGURE_KIT_IDS.megaphone)).toHaveLength(1);
    }
    expect(t.coachLaunch.coach.drawn).toBe(true);
    // Inside the cockpit, and in the same place in the hull every frame, while the launch closes from behind.
    for (const [x, , z] of torsoInLaunch) {
      expect(x).toBeGreaterThan(LAUNCH_COCKPIT_M.xMin);
      expect(x).toBeLessThan(LAUNCH_COCKPIT_M.xMax);
      expect(Math.abs(z)).toBeLessThan(LAUNCH_COCKPIT_M.zHalf);
    }
    const first = torsoInLaunch[0]!;
    for (const p of torsoInLaunch) for (let k = 0; k < 3; k++) expect(Math.abs(p[k]! - first[k]!)).toBeLessThan(0.01);
  });

  it('Scenario: the coach faces the rower, on a forward row and a turned-around one', async () => {
    for (const direction of [1, -1] as const) {
      const { t, life, setInstances } = await setup('medium');
      let boatS = 1000;
      for (let i = 0; i < 60 * 25; i++) {
        life.update({ time: i / 60, boatS, direction, structuredWorkout: true, finished: false }, { setInstances });
        boatS += direction * 4 / 60;
        if (i > 60 * 2) expect(t.coachLaunch.coach.facingErrorDeg).toBeLessThan(30);
      }
      expect(t.coachLaunch.coach.drawn).toBe(true);
    }
  });

  it('Scenario: the coach is hidden with the launch, and is not there on a free row', async () => {
    const { t, life, setInstances } = await setup();
    life.update({ time: 0, boatS: 100, direction: 1, structuredWorkout: false, finished: false }, { setInstances });
    expect(t.coachLaunch.coach.drawn).toBe(false);
    expect(last(setInstances.mock.calls, FIGURE_KIT_IDS.torsoCoach)).toEqual([]);
    let boatS = 100;
    let i = 1;
    for (; i < 60 * 20; i++) {
      life.update({ time: i / 60, boatS, direction: 1, structuredWorkout: true, finished: false }, { setInstances });
      boatS += 4 / 60;
    }
    expect(last(setInstances.mock.calls, FIGURE_KIT_IDS.torsoCoach)).toHaveLength(1);
    for (; i < 60 * 200 && t.coachLaunch.visible; i++) {
      life.update({ time: i / 60, boatS, direction: 1, structuredWorkout: false, finished: false }, { setInstances });
      boatS += 4 / 60;
    }
    expect(t.coachLaunch.visible).toBe(false);
    expect(t.coachLaunch.coach.drawn).toBe(false);
    expect(last(setInstances.mock.calls, FIGURE_KIT_IDS.torsoCoach)).toEqual([]);
  });
});

// `puppet-rower` — the coach and launch in the crew's style.
describe('the coach in the crew\u2019s style', () => {
  const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const prim = (nodeName: string) => ({ nodeName, nodeWorldMatrix: IDENTITY, positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint16Array([0, 1, 2]), baseColor: [1, 1, 1, 1] as const });
  const setup = (load: () => Promise<{ primitives: ReturnType<typeof prim>[] }>) => {
    const t = telemetry();
    const life = createSceneLife({
      routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'high', telemetry: t,
      coachCrew: { load, palette: () => DEFAULT_CREW_PALETTE },
    });
    const register = vi.fn();
    const setInstances = vi.fn();
    const kit = vi.fn(async () => model);
    life.loadKits(kit, { register }, () => false);
    const frame = (time: number, structuredWorkout: boolean, coachPosed = false, boatS = 400) =>
      life.update({ time, boatS, direction: 1, structuredWorkout, finished: false, coachPosed }, { setInstances });
    const last = (id: string): number[][] => setInstances.mock.calls.filter((c) => c[0] === id).at(-1)?.[1] as number[][];
    return { t, register, setInstances, kit, frame, last };
  };
  const crew = async () => ({ primitives: ['Launch_Hull', 'Torso_Spine', 'Megaphone_Horn'].map(prim) });

  it('is fetched once, when the launch first comes out, in place of the kit\u2019s', async () => {
    const load = vi.fn(crew);
    const s = setup(load);
    s.frame(0, false);
    await flush();
    expect(load).not.toHaveBeenCalled();
    s.frame(0.1, true);
    await flush();
    s.frame(0.2, true);
    s.frame(0.3, true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(s.kit.mock.calls.flat()).not.toContain('a08-umpire-launch');
    expect(s.kit.mock.calls.flat()).not.toContain(FIGURE_KIT_IDS.torsoCoach);
    for (const part of COACH_PARTS) expect(s.last(coachMeshId(part)), part).toHaveLength(1);
    expect(s.t.coachLaunch.coach).toMatchObject({ drawn: true });
    expect(s.last(FIGURE_KIT_IDS.torsoCoach) ?? []).toHaveLength(0);
  });

  it('points the bow up the course, stands the coach on the floor facing the rower, and goes with the launch', async () => {
    const s = setup(crew);
    s.frame(0, true);
    await flush();
    s.frame(0.1, true, true);
    const [launch, body] = [s.last(coachMeshId('launch'))[0]!, s.last(coachMeshId('body'))[0]!];
    // The course runs toward -Z, 400 m along it; the launch waits ahead, to port.
    expect(launch[14]!).toBeCloseTo(-416, 0);
    expect(-launch[10]!).toBeCloseTo(-1, 3);
    expect(body[13]! - launch[13]!).toBeCloseTo(LAUNCH_COCKPIT_M.floorY, 3);
    // Forward is -Z of the model; the boat is at (0, -400).
    const to = [0 - body[12]!, -400 - body[14]!];
    const facing = (-body[8]! * to[0]! - body[10]! * to[1]!) / Math.hypot(to[0]!, to[1]!);
    expect(facing).toBeGreaterThan(0.95);
    for (let i = 1; i < 120 && s.t.coachLaunch.visible; i++) s.frame(i, false, false, 400 + 4 * i);
    expect(s.t.coachLaunch.visible).toBe(false);
    for (const part of COACH_PARTS) expect(s.last(coachMeshId(part)), part).toEqual([]);
  });

  it('counts a failed fetch and draws nobody', async () => {
    const s = setup(() => Promise.reject(new Error('404')));
    s.frame(0, true);
    await flush();
    s.frame(0.1, true);
    expect(s.t.coachLaunch.kitFailed).toBe(true);
    expect(s.t.coachLaunch.coach.drawn).toBe(false);
  });
});

// `life-lod` — figures and birds take their LOD1 past LIFE_LOD1_METRES.
describe('life-lod', () => {
  const withLod: SceneLifeModel = { ...model, lod1: { ...model } };
  const run = async (lifeLod: boolean) => {
    const t = telemetry();
    const life = createSceneLife({
      routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'medium', telemetry: t, lifeLod,
      towpathForProgress: (_p, side) => (side === 'right' ? { offsetMeters: 24, kind: 'foot' } : null),
    });
    const register = vi.fn();
    const setInstances = vi.fn();
    life.loadKits(async () => withLod, { register }, () => false);
    await flush();
    life.update({ time: 0, boatS: 0, direction: 1, structuredWorkout: false, finished: false }, { setInstances });
    life.update({ time: 0.5, boatS: 2, direction: 1, structuredWorkout: false, finished: false }, { setInstances });
    const ids = register.mock.calls.map((c) => (c[0] as { id: string }).id);
    const drawn = (id: string): number => {
      const calls = setInstances.mock.calls.filter((c) => c[0] === id);
      return calls.length ? (calls[calls.length - 1]![1] as unknown[]).length : 0;
    };
    return { ids, drawn };
  };

  it('registers each part and bird LOD1 beside it, and draws the far figures from it', async () => {
    const { ids, drawn } = await run(true);
    expect(ids).toEqual(expect.arrayContaining([`${FIGURE_KIT_IDS.head}.lod1`, `${BIRD_KIT_IDS.duck}.lod1`]));
    // Every figure is still drawn, the far ones from the LOD1.
    expect(drawn(`${FIGURE_KIT_IDS.head}.lod1`)).toBeGreaterThan(0);
    const off = await run(false);
    expect(drawn(FIGURE_KIT_IDS.head) + drawn(`${FIGURE_KIT_IDS.head}.lod1`)).toBe(off.drawn(FIGURE_KIT_IDS.head));
  });

  it('changes nothing with the flag off', async () => {
    const { ids } = await run(false);
    expect(ids.filter((id) => id.endsWith('.lod1'))).toEqual([]);
  });
});

