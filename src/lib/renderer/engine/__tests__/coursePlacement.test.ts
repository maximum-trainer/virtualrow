// #1141 FR1 — the course placement that moved out of `rideScene.ts`:
// furniture, buoys and route GLB groups turned into instance matrices once
// per scene, with the bridge ceilings and per-instance styles the passes read.
import { CLIFF_ROCK_MODELS } from '../../../scenery/cliffs';
import { ROCK_PAINT } from '../../../scenery/rockSurface';
import type { SceneryRoute } from '../rideSceneTypes';
import { SCENERY_FOOTPRINTS } from '../../../scenery/sceneryFootprints.generated';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import type { RoutePlacementsRegistry } from '../../../scenery/routePlacements';
import { COURSE_FURNITURE_MODELS, placeCourse, raceFinishProgress, type CoursePlacementInput } from '../coursePlacement';
import { createTelemetry, releaseTelemetry } from '../telemetry';

const EMPTY_REGISTRY: RoutePlacementsRegistry = { $schemaVersion: 2, placements: {} };
const NO_WATER = { contains: () => false };

const straight = (metres: number): RouteCurve =>
  new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -metres)], false);

const input = (over: Partial<CoursePlacementInput> = {}): CoursePlacementInput => {
  const telemetry = createTelemetry(() => undefined);
  return {
    opts: { route: undefined, routeId: 'test-route' },
    routeCurve: straight(2000),
    totalDistanceMeters: 2000,
    waterEdgesForProgress: undefined,
    rejectOnWater: NO_WATER,
    basinBuoyPlacements: [],
    placementsRegistry: EMPTY_REGISTRY,
    telemetry,
    rejectedOnWater: 0,
    ...over,
  };
};

/** A scenery route with the fields `isSceneryRoute` checks for. */
const sceneryRoute = (extra: Record<string, unknown>) => ({ pools: [], ...extra });

describe('placeCourse', () => {
  it('places the extra furniture it is handed, given the composed placements (#1146 FR7)', () => {
    let seen: readonly unknown[] | null = null;
    const course = placeCourse(
      input({
        extraFurniture: (composed) => {
          seen = composed;
          return [{ id: 'b04-boat-rack-outdoor' as never, progress: 0.02, side: 'left', kind: 'furniture' }];
        },
      }),
    );
    expect(seen).not.toBeNull();
    expect(course.sceneryInstanceMats.get('b04-boat-rack-outdoor')?.length).toBe(1);
    releaseTelemetry();
  });

  it('terrain-heightmap — stands furniture beyond the bank on the terrain, and leaves it on the bank otherwise', () => {
    // The rack stands 21 m from the middle: on the bank of a wide shore, beyond the bank of a near one.
    const heightWith = (terrain?: { groundHeightAt: () => number; shoreAt: () => { shoreM: number } }): number => {
      const course = placeCourse(
        input({
          opts: { route: sceneryRoute({ terrain }) as never, routeId: 'test-route' },
          extraFurniture: () => [{ id: 'b04-boat-rack-outdoor' as never, progress: 0.5, side: 'left', kind: 'furniture' }],
        }),
      );
      releaseTelemetry();
      return course.sceneryInstanceMats.get('b04-boat-rack-outdoor')![0]![13]!;
    };
    const land = (shoreM: number) => ({ groundHeightAt: () => 12, shoreAt: () => ({ shoreM }) });
    expect(heightWith(land(100))).toBeCloseTo(12);
    expect(heightWith(land(10))).toBeCloseTo(heightWith());
  });

  it('terrain-cliffs — places no furniture in a cliff’s face', () => {
    const racks = (length: number): number => {
      const cliffs = [-21, 21].map((x) => ({ x, z: 0, yaw: Math.PI / 2, length, depth: 30, base: 0, top: 20 }));
      const terrain = { groundHeightAt: () => 12, shoreAt: () => ({ shoreM: 100 }), cliffs };
      const course = placeCourse(
        input({
          opts: { route: sceneryRoute({ terrain }) as never, routeId: 'test-route' },
          extraFurniture: () => [{ id: 'b04-boat-rack-outdoor' as never, progress: 0.5, side: 'left', kind: 'furniture' }],
        }),
      );
      releaseTelemetry();
      return course.sceneryInstanceMats.get('b04-boat-rack-outdoor')?.length ?? 0;
    };
    expect([racks(1), racks(20_000)]).toEqual([1, 0]);
  });

  it('terrain-heightmap — leaves out the model of a hill where the land shows it, and keeps it on flat land and without the flag', () => {
    const ridges = (groundM?: number): number => {
      const terrain = groundM === undefined ? undefined : { groundHeightAt: () => groundM, shoreAt: () => ({ shoreM: 100 }) };
      const course = placeCourse(
        input({
          opts: { route: sceneryRoute({ terrain }) as never, routeId: 'test-route' },
          extraFurniture: () => [{ id: 'r-13-prygl-wooded-ridge' as never, progress: 0.5, side: 'left', kind: 'furniture' }],
        }),
      );
      releaseTelemetry();
      return course.sceneryInstanceMats.get('r-13-prygl-wooded-ridge')?.length ?? 0;
    };
    expect([ridges(), ridges(1), ridges(40)]).toEqual([1, 1, 0]);
  });

  it('RR-14 — a regatta keeps the moored umpire launch off its start lanes; a free row keeps it', () => {
    const launch = () => [{ id: 'a08-umpire-launch' as never, progress: 40 / 2000, side: 'left' as const, kind: 'furniture' as const }];
    const water = () => ({ left: 30, right: 30 });
    const free = placeCourse(input({ extraFurniture: launch, waterEdgesForProgress: water }));
    expect(free.sceneryInstanceMats.get('a08-umpire-launch')?.length ?? 0).toBe(1);
    releaseTelemetry();
    const raced = placeCourse(
      input({
        extraFurniture: launch,
        waterEdgesForProgress: water,
        opts: { route: undefined, routeId: 'test-route', raceCourse: { distanceM: 500, kind: 'regatta', laneCentresM: [-8, 0, 8] } },
      }),
    );
    expect(raced.sceneryInstanceMats.get('a08-umpire-launch')?.length ?? 0).toBe(0);
    releaseTelemetry();
  });

  // #1459 — Hamburg: reed clumps and moored dinghies 15-18 m out near the
  // finish of a 500 m regatta stood where lanes 1 and 6 (±15.1 m) row and
  // their blades reach. A regatta keeps its lanes' water clear of them; the
  // far bank, the water past the finish and a free row keep theirs.
  it('#1459 — a regatta takes route GLBs off the water its lanes and blades use; a free row keeps them', () => {
    const lanes = [-15.075, -9.045, -3.015, 3.015, 9.045, 15.075];
    const glbs = [
      {
        id: 'e11-reed-bed-clump',
        instances: [
          { position: [-17.2, 0, -550], rotationY: 0, scale: 0.001 },
          { position: [-18.3, 0, -10], rotationY: 0, scale: 0.001 },
          { position: [-24, 0, -300], rotationY: 0, scale: 0.001 },
          { position: [-17.2, 0, -900], rotationY: 0, scale: 0.001 },
        ],
      },
      { id: 'f31-moored-dinghy', instances: [{ position: [15, 0.15, -489], rotationY: 0, scale: 0.001 }] },
    ];
    const opts = (raceCourse?: { distanceM: number; kind: 'regatta' | 'head'; laneCentresM?: number[] }) => ({
      route: sceneryRoute({ sceneryGlbs: glbs }),
      routeId: 'test-route',
      ...(raceCourse ? { raceCourse } : {}),
    });
    const count = (c: ReturnType<typeof placeCourse>, id: string) => c.sceneryInstanceMats.get(id)?.length ?? 0;
    const zs = (c: ReturnType<typeof placeCourse>, id: string) => (c.sceneryInstanceMats.get(id) ?? []).map((m) => m[14]);

    const free = placeCourse(input({ opts: opts() }));
    expect(count(free, 'e11-reed-bed-clump')).toBe(4);
    expect(count(free, 'f31-moored-dinghy')).toBe(1);
    releaseTelemetry();

    const raced = placeCourse(input({ opts: opts({ distanceM: 500, kind: 'regatta', laneCentresM: lanes }) }));
    // Kept: the far bank at 24 m, and the bank 400 m past the finish.
    expect(zs(raced, 'e11-reed-bed-clump').sort((a, b) => a! - b!)).toEqual([-900, -300]);
    expect(count(raced, 'f31-moored-dinghy')).toBe(0);
    releaseTelemetry();

    // A head race has no lanes side by side: nothing is taken out.
    const head = placeCourse(input({ opts: opts({ distanceM: 500, kind: 'head' }) }));
    expect(count(head, 'e11-reed-bed-clump')).toBe(4);
    releaseTelemetry();
  });

  it('registers every course model, and places the finish tower on a plain course', () => {
    const course = placeCourse(input());
    for (const id of COURSE_FURNITURE_MODELS) expect(course.sceneryInstanceMats.has(id)).toBe(true);
    expect(course.sceneryInstanceMats.get('a06-finish-tower')!.length).toBeGreaterThan(0);
    releaseTelemetry();
  });

  it('#1410 (RR-13) — a race marks its own finish at the race distance and buoys its lanes', () => {
    const towersZ = (c: ReturnType<typeof placeCourse>) =>
      c.sceneryInstanceMats.get('a06-finish-tower')!.map((m) => m[14]!);
    const plain = placeCourse(input({ routeCurve: straight(6000), totalDistanceMeters: 6000 }));
    expect(towersZ(plain).every((z) => z < -5000)).toBe(true);
    releaseTelemetry();
    const raced = placeCourse(
      input({
        routeCurve: straight(6000),
        totalDistanceMeters: 6000,
        opts: { route: undefined, routeId: 'test-route', raceCourse: { distanceM: 2000, kind: 'regatta', laneCentresM: [-8, 0, 8] } },
      }),
    );
    expect(towersZ(raced).every((z) => z > -2100 && z < -1900)).toBe(true);
    expect(raced.sceneryInstanceMats.get('a01-buoy-lane-sphere')!.length).toBeGreaterThan(plain.sceneryInstanceMats.get('a01-buoy-lane-sphere')!.length + 300);
    releaseTelemetry();
  });

  it('#1410 (RR-13) — the water paints its finish band at the race distance, never past the route end', () => {
    expect(raceFinishProgress(undefined, 6000)).toBe(1);
    expect(raceFinishProgress({ distanceM: 2000, kind: 'regatta', laneCentresM: [0] }, 6000)).toBeCloseTo(1 / 3);
    expect(raceFinishProgress({ distanceM: 8000, kind: 'head', laneCentresM: [] }, 6000)).toBe(1);
    expect(raceFinishProgress({ distanceM: 2000, kind: 'head', laneCentresM: [] }, 0)).toBe(1);
  });

  it('adds a turn buoy at each stake and in each basin, at the asset scale', () => {
    const base = placeCourse(input()).sceneryInstanceMats.get('a02-buoy-turn-cylinder')!.length;
    const course = placeCourse(
      input({
        opts: { route: sceneryRoute({ turnBuoys: [{ x: 5, z: -100 }] }), routeId: 'test-route' },
        basinBuoyPlacements: [
          [1, 0, 2],
          [3, 0, -1998],
        ],
      }),
    );
    const buoys = course.sceneryInstanceMats.get('a02-buoy-turn-cylinder')!;
    expect(buoys.length).toBe(base + 3);
    const stake = buoys.find((m) => m[12] === 5 && m[14] === -100)!;
    expect(stake[0]).toBeCloseTo(0.001);
    releaseTelemetry();
  });

  it('takes bank furniture standing on the water out, and counts it', () => {
    const telemetry = createTelemetry(() => undefined);
    const dry = placeCourse(input({ telemetry }));
    const wet = placeCourse(input({ telemetry, rejectOnWater: { contains: () => true }, rejectedOnWater: 4 }));
    expect(wet.rejectedOnWater).toBeGreaterThan(4);
    expect(telemetry.route.rejectedOnWater).toBe(wet.rejectedOnWater);
    const count = (c: typeof dry) => [...c.sceneryInstanceMats.values()].reduce((n, m) => n + m.length, 0);
    expect(count(wet)).toBeLessThan(count(dry));
    releaseTelemetry();
  });

  it('turns a route GLB group into one matrix per instance, scaled on its own axes', () => {
    const course = placeCourse(
      input({
        opts: {
          route: sceneryRoute({
            sceneryGlbs: [
              {
                id: 'd-osm-house-small',
                instances: [{ position: [10, 0, -50], rotationY: 0, scale: 1, scaleXZ: [2, 3], scaleY: 4 }],
              },
            ],
          }),
          routeId: 'test-route',
        },
      }),
    );
    const [m] = course.sceneryInstanceMats.get('d-osm-house-small')!;
    expect([m![0], m![5], m![10], m![12], m![14]]).toEqual([2, 4, 3, 10, -50]);
    // #942 — a d-osm kit building carries its own multiplicative tint.
    const [styled] = course.sceneryInstancesFor('d-osm-house-small');
    expect(ArrayBuffer.isView(styled)).toBe(false);
    expect((styled as { tint: readonly number[] }).tint[3]).toBeLessThan(0);
    releaseTelemetry();
  });

  it('slants a rock face along its own x, turned with it (#1663)', () => {
    const face: NonNullable<SceneryRoute['sceneryGlbs']>[number]['instances'][number] = { position: [10, 0, -50], rotationY: Math.PI / 2, scale: 1, scaleXZ: [2, 1], scaleY: 3, climb: 0.25 };
    const course = placeCourse(input({ opts: { route: sceneryRoute({ sceneryGlbs: [{ id: 'f55-rock-face', instances: [face] }] }), routeId: 'test-route' } }));
    const m = course.sceneryInstanceMats.get('f55-rock-face')![0]!;
    // Two metres along for one of the model's, and a quarter of that up.
    expect(Math.hypot(m[0]!, m[2]!)).toBeCloseTo(2);
    expect(m[1]).toBeCloseTo(0.5);
    expect(m[5]).toBeCloseTo(3);
    releaseTelemetry();
  });

  it('gives the rock its own surface in the shader (#1663)', () => {
    const at = { rotationY: 0, scale: 1 };
    const course = placeCourse(
      input({
        opts: {
          route: sceneryRoute({ sceneryGlbs: [...CLIFF_ROCK_MODELS, 'f13-cliff-face'].map((id) => ({ id, instances: [{ ...at, position: [10, 0, -50] }] })) }),
          routeId: 'test-route',
        },
      }),
    );
    expect(CLIFF_ROCK_MODELS.size).toBe(4);
    for (const id of CLIFF_ROCK_MODELS) expect(course.sceneryInstancesFor(id)[0]).toMatchObject({ paint: [0, 0, 0, ROCK_PAINT] });
    expect(course.sceneryInstancesFor('f13-cliff-face')[0]).not.toHaveProperty('paint', [0, 0, 0, ROCK_PAINT]);
    releaseTelemetry();
  });

  it('tints a building with its OSM colour instead of the hashed variant (#1194 FR3)', () => {
    const course = placeCourse(
      input({
        opts: {
          route: sceneryRoute({
            sceneryGlbs: [
              {
                id: 'd-osm-house-small',
                instances: [
                  { position: [10, 0, -50], rotationY: 0, scale: 1, osmTint: [1.5, 0.4, 0.3, 0.8] },
                  { position: [30, 0, -50], rotationY: 0, scale: 1 },
                ],
              },
            ],
          }),
          routeId: 'test-route',
        },
      }),
    );
    const [tagged, hashed] = course.sceneryInstancesFor('d-osm-house-small') as unknown as { tint: readonly number[] }[];
    expect(tagged!.tint).toEqual([1.5, 0.4, 0.3, -0.8]);
    expect(hashed!.tint[0]).not.toBe(1.5);
    releaseTelemetry();
  });

  it('carries a building\'s atlas tiles in its paint lane, and clads a masonry bridge (#1194 FR5)', () => {
    const course = placeCourse(
      input({
        opts: {
          route: sceneryRoute({
            sceneryGlbs: [
              { id: 'd-osm-house-small', instances: [{ position: [10, 0, -50], rotationY: 0, scale: 1, materialCode: 65 }] },
              { id: 'c01-bridge-arch-masonry', instances: [{ position: [0, 0, -300], rotationY: 0, scale: 1 }] },
            ],
          }),
          routeId: 'test-route',
        },
      }),
    );
    const [house] = course.sceneryInstancesFor('d-osm-house-small') as unknown as { paint: readonly number[] }[];
    expect(house!.paint).toEqual([0, 0, 0, 65]);
    const [bridge] = course.sceneryInstancesFor('c01-bridge-arch-masonry') as unknown as { paint: readonly number[] }[];
    expect(bridge!.paint[3]).toBeGreaterThan(0);
    expect(Math.floor(bridge!.paint[3]! / 32)).toBe(0);
    releaseTelemetry();
  });

  it('carries a building\'s regional roof and wall colours in paint.y and paint.z (`regional-buildings`)', () => {
    const course = placeCourse(
      input({
        opts: {
          route: sceneryRoute({
            sceneryGlbs: [
              { id: 'd-osm-house-small', instances: [{ position: [10, 0, -50], rotationY: 0, scale: 1, materialCode: 65, regionPaint: [4242, 9191] }] },
            ],
          }),
          routeId: 'test-route',
        },
      }),
    );
    const [house] = course.sceneryInstancesFor('d-osm-house-small') as unknown as { paint: readonly number[] }[];
    expect(house!.paint).toEqual([0, 4242, 9191, 65]);
    releaseTelemetry();
  });

  it('landmark-clear: drops the OSM stand-in on a venue model\'s footprint, keeps one elsewhere; off, both stay', () => {
    const newell = () => [{ id: 'r-153-newell-boathouse' as never, progress: 0.25, side: 'left' as const, kind: 'furniture' as const }];
    const water = () => ({ left: 30, right: 30 });
    const probe = placeCourse(input({ extraFurniture: newell, waterEdgesForProgress: water }));
    const m = probe.sceneryInstanceMats.get('r-153-newell-boathouse')![0]!;
    releaseTelemetry();
    const glbs = [{
      id: 'd-osm-commercial-medium',
      instances: [
        { position: [m[12]! + 2, 0, m[14]! - 3] as [number, number, number], rotationY: 0, scale: 1 },
        { position: [m[12]! + 200, 0, m[14]!] as [number, number, number], rotationY: 0, scale: 1 },
      ],
    }];
    const place = (landmarkClear: boolean) =>
      placeCourse(input({ extraFurniture: newell, waterEdgesForProgress: water, landmarkClear, opts: { route: sceneryRoute({ sceneryGlbs: glbs }), routeId: 'test-route' } }));
    expect(place(false).sceneryInstanceMats.get('d-osm-commercial-medium')).toHaveLength(2);
    releaseTelemetry();
    const cleared = place(true);
    expect(cleared.sceneryInstanceMats.get('d-osm-commercial-medium')).toHaveLength(1);
    expect(cleared.sceneryInstanceMats.get('r-153-newell-boathouse')).toHaveLength(1);
    releaseTelemetry();
  });

  it('lake-clear: drops a route model standing in the drawn lake, and an OSM building that reaches into it; off, all stay', () => {
    // The drawn lake: everything west of x = -1000, far from the racing strip.
    const drawnLake = (x: number) => x < -1000;
    const r = SCENERY_FOOTPRINTS['d-osm-commercial-medium']!.radius;
    const glbs = [
      { id: 'd-osm-commercial-medium', instances: [
        { position: [-1100, 0, -50] as [number, number, number], rotationY: 0, scale: 0.001 },        // centre in the lake
        { position: [-1000 + r / 2, 0, -50] as [number, number, number], rotationY: 0, scale: 0.001 }, // front in the lake
        { position: [-1000 + r * 3, 0, -50] as [number, number, number], rotationY: 0, scale: 0.001 }, // clear of it
      ] },
      { id: 'e04-english-oak', instances: [
        { position: [-1000 + 1, 0, -50] as [number, number, number], rotationY: 0, scale: 0.001 },     // a shore tree stays
      ] },
    ];
    const place = (on: boolean) =>
      placeCourse(input({ ...(on ? { drawnLake } : {}), opts: { route: sceneryRoute({ sceneryGlbs: glbs }), routeId: 'test-route' } }));
    expect(place(false).sceneryInstanceMats.get('d-osm-commercial-medium')).toHaveLength(3);
    releaseTelemetry();
    const cleared = place(true);
    const kept = cleared.sceneryInstanceMats.get('d-osm-commercial-medium') ?? [];
    expect(kept).toHaveLength(1);
    expect(kept[0]![12]!).toBeCloseTo(-1000 + r * 3, 3);
    expect(cleared.sceneryInstanceMats.get('e04-english-oak')).toHaveLength(1);
    expect(cleared.rejectedOnWater).toBe(2);
    releaseTelemetry();
  });

  it('lake-clear: a roof plant goes with its building (anchorAt), though it stands dry itself', () => {
    const drawnLake = (x: number) => x < -1000;
    const r = SCENERY_FOOTPRINTS['d-osm-commercial-medium']!.radius;
    // The building's front reaches the lake; its plant sits on the dry back of the roof.
    const at: [number, number, number] = [-1000 + r / 2, -50, r];
    // The engine's own instance type (rideSceneTypes) carries the anchor.
    const glbs: NonNullable<SceneryRoute['sceneryGlbs']> = [
      { id: 'd-osm-commercial-medium', instances: [{ position: [at[0], 0, at[1]], rotationY: 0, scale: 0.001 }] },
      { id: 'd-osm-roof-plant-a', instances: [{ position: [at[0] + r * 0.8, 12, at[1]], rotationY: 0, scale: 0.001, anchorAt: at }] },
    ];
    const cleared = placeCourse(input({ drawnLake, opts: { route: sceneryRoute({ sceneryGlbs: glbs }), routeId: 'test-route' } }));
    expect(cleared.sceneryInstanceMats.get('d-osm-commercial-medium') ?? []).toHaveLength(0);
    expect(cleared.sceneryInstanceMats.get('d-osm-roof-plant-a') ?? []).toHaveLength(0);
    releaseTelemetry();
  });

  it('bank-ashore: moves a bank item standing in the drawn water out onto land; off, it is dropped', () => {
    // The measured shore says 30 m; the water drawn reaches 80 m either side.
    const drawn = { contains: (x: number) => Math.abs(x) < 80 };
    const boathouse = () => [{ id: 'r-153-newell-boathouse' as never, progress: 0.5, side: 'left' as const, kind: 'furniture' as const }];
    const place = (bankAshore: boolean) => placeCourse(input({
      extraFurniture: boathouse,
      waterEdgesForProgress: () => ({ left: 30, right: 30 }),
      rejectOnWater: drawn,
      bankAshore,
    }));
    const off = place(false);
    expect(off.sceneryInstanceMats.get('r-153-newell-boathouse') ?? []).toHaveLength(0);
    const droppedOff = off.rejectedOnWater;
    expect(droppedOff).toBeGreaterThan(0);
    releaseTelemetry();
    const on = place(true);
    const [m] = on.sceneryInstanceMats.get('r-153-newell-boathouse') ?? [];
    expect(m).toBeDefined();
    expect(drawn.contains(m![12]!)).toBe(false);
    expect(m![12]!).toBeLessThan(-80);
    expect(m![14]!).toBeCloseTo(-1000, 0);
    // The course's own bank furniture (posts, the finish tower) comes ashore
    // too; only what is not placed on a bank (a waterside or afloat piece)
    // is still dropped.
    expect(on.rejectedOnWater).toBeLessThan(droppedOff - 1);
    releaseTelemetry();
  });

  it('clads an authored kit building in its material with kit-textured, not without', () => {
    const glbs = [{ id: 'd-gb-01-terrace-brick', instances: [{ position: [10, 0, -50] as [number, number, number], rotationY: 0, scale: 1 }] }];
    const plain = placeCourse(input({ opts: { route: sceneryRoute({ sceneryGlbs: glbs }), routeId: 'test-route' } }));
    const [p] = plain.sceneryInstancesFor('d-gb-01-terrace-brick') as unknown as { paint?: readonly number[] }[];
    expect(p!.paint?.[3] ?? 0).toBe(0);
    releaseTelemetry();
    const clad = placeCourse(input({ opts: { route: sceneryRoute({ sceneryGlbs: glbs }), routeId: 'test-route' }, kitTextured: true }));
    const [c] = clad.sceneryInstancesFor('d-gb-01-terrace-brick') as unknown as { paint: readonly number[] }[];
    expect(Math.floor(c!.paint[3]! / 32)).toBeGreaterThan(0);
    releaseTelemetry();
  });

  it('tints each regional town building its own way with bank-mix, never a church', () => {
    const at = (x: number) => ({ position: [x, 0, -50] as [number, number, number], rotationY: 0, scale: 1 });
    const glbs = [
      { id: 'd-gb-07-small-shop', instances: [at(10), at(60), at(110), at(160)] },
      { id: 'd-gb-02-church-square-tower', instances: [at(210)] },
    ];
    const tints = (bankMix: boolean, id: string) => {
      const course = placeCourse(input({ opts: { route: sceneryRoute({ sceneryGlbs: glbs }), routeId: 'test-route' }, kitTextured: true, bankMix }));
      const list = (course.sceneryInstancesFor(id) as unknown as { tint?: readonly number[] }[]).map((i) => i.tint);
      releaseTelemetry();
      return list;
    };
    expect(tints(false, 'd-gb-07-small-shop').every((t) => t === undefined)).toBe(true);
    const shops = tints(true, 'd-gb-07-small-shop');
    expect(shops.every((t) => t !== undefined && t[3]! < 0)).toBe(true);
    expect(new Set(shops.map((t) => t!.slice(0, 3).join())).size).toBeGreaterThan(1);
    expect(tints(true, 'd-gb-02-church-square-tower').every((t) => t === undefined)).toBe(true);
  });

  it('leans a waterline tree toward the side its +Z faces (#1184 FR3)', () => {
    const lean = 0.25;
    const course = placeCourse(
      input({
        opts: {
          route: sceneryRoute({
            sceneryGlbs: [
              {
                id: 'e01-oak-mature-summer',
                instances: [
                  { position: [10, 0, -50], rotationY: Math.PI / 2, scale: 1, leanRad: lean },
                  { position: [10, 0, -60], rotationY: Math.PI / 2, scale: 1 },
                ],
              },
            ],
          }),
          routeId: 'test-route',
        },
      }),
    );
    const [leaning, upright] = course.sceneryInstanceMats.get('e01-oak-mature-summer')!;
    // Column 1 is where the model's +Y ends up. Facing +X (yaw π/2), the
    // leaning tree's top tips toward +X by sin(lean); the upright one stays.
    expect(leaning![4]).toBeCloseTo(Math.sin(lean), 5);
    expect(leaning![5]).toBeCloseTo(Math.cos(lean), 5);
    expect(leaning![6]).toBeCloseTo(0, 5);
    expect([upright![4], upright![5], upright![6]].map((v) => Math.round((v ?? NaN) * 1e5) / 1e5)).toEqual([0, 1, 0]);
    releaseTelemetry();
  });

  // `trees-off-water` — a route GLB is taken out only 3 m inside the water
  // (bank-edge kit overhangs it); a tree's trunk 1-2 m in read as a tree
  // standing in the river (reports/gfx/rv1, bow-crew, cockpit-crews).
  it('trees-off-water: takes a tree out with its trunk anywhere on the water, other kit only 3 m in', () => {
    // Shore distance = metres into the water from x = 0 (the bank) toward +x.
    const water = { contains: (x: number, _z: number, margin = 0.5) => x >= 0 && x >= margin };
    const place = (treesOffWater: boolean) =>
      placeCourse(
        input({
          rejectOnWater: water,
          treesOffWater,
          opts: {
            route: sceneryRoute({
              sceneryGlbs: [
                { id: 'e04-english-oak', instances: [{ position: [1.5, 0, -50], rotationY: 0, scale: 1 }, { position: [-2, 0, -60], rotationY: 0, scale: 1 }] },
                { id: 'b05-quay-wall-stone', instances: [{ position: [1.5, 0, -70], rotationY: 0, scale: 1 }] },
              ],
            }),
            routeId: 'test-route',
          },
        }),
      ).sceneryInstanceMats;
    expect(place(false).get('e04-english-oak')).toHaveLength(2);
    expect(place(true).get('e04-english-oak')).toHaveLength(1);
    expect(place(true).get('b05-quay-wall-stone')).toHaveLength(1);
    releaseTelemetry();
  });

  it('draws a distant silhouette darker, not hazed away', () => {
    const course = placeCourse(
      input({
        opts: {
          route: sceneryRoute({
            sceneryGlbs: [{ id: 'f01-hill-rolling@far', instances: [{ position: [0, 0, -900], rotationY: 0, scale: 1 }] }],
          }),
          routeId: 'test-route',
        },
      }),
    );
    const [styled] = course.sceneryInstancesFor('f01-hill-rolling@far');
    expect((styled as { haze: number }).haze).toBeLessThan(0);
    releaseTelemetry();
  });

  it('keeps a tier-r span as its own landmark model where a kit bridge would stand in (#1344)', () => {
    const telemetry = createTelemetry(() => undefined);
    placeCourse(
      input({
        telemetry,
        opts: { route: sceneryRoute({ courseId: '142' }) as never, routeId: 'charles' },
        // The OSM strip's waterline at the Weeks Footbridge on the Charles demo.
        waterEdgesForProgress: () => ({ left: 53.9, right: 53.9 }) as never,
        placementsRegistry: {
          $schemaVersion: 2,
          placements: {
            '142': [{
              modelId: 'r-142-weeks-footbridge',
              assetPath: '/assets/scenery/tier-r/142/r-142-weeks-footbridge.glb',
              distanceAlongRouteMeters: 1000,
              bankSide: 'centre',
              lateralOffsetMeters: 0,
              orientationDegrees: 0,
              scale: 1.5,
            }],
          },
        } as never,
      }),
    );
    const weeks = telemetry.scenery.composed.find((p) => p.modelId === 'r-142-weeks-footbridge');
    expect(weeks?.kind).toBe('span');
    expect((telemetry.route.spans ?? []).some((s) => s.id === 'r-142-weeks-footbridge')).toBe(true);
    releaseTelemetry();
  });

  it('venue-facing: turns a tier-r bank model half round, so its water side (-Z, as the generator draws it) faces the river', () => {
    const place = (venueFacing: boolean) => {
      const course = placeCourse(
        input({
          venueFacing,
          opts: { route: sceneryRoute({ courseId: '153' }) as never, routeId: 'charles' },
          waterEdgesForProgress: () => ({ left: 40, right: 40 }) as never,
          placementsRegistry: {
            $schemaVersion: 2,
            placements: {
              '153': [{
                modelId: 'r-153-newell-boathouse',
                assetPath: '/assets/scenery/tier-r/153/r-153-newell-boathouse.glb',
                distanceAlongRouteMeters: 500,
                bankSide: 'left',
                lateralOffsetMeters: 60,
                orientationDegrees: 0,
                scale: 1,
              }],
            },
          } as never,
        }),
      );
      const m = course.sceneryInstanceMats.get('r-153-newell-boathouse')![0]!;
      releaseTelemetry();
      return m;
    };
    const plain = place(false);
    const facing = place(true);
    // Same spot, the yaw half a turn on: the rotation's columns change sign.
    expect([facing[12], facing[14]]).toEqual([plain[12], plain[14]]);
    for (const k of [0, 2, 8, 10]) expect(facing[k]!).toBeCloseTo(-plain[k]!, 6);
  });

  it('has no ceiling anywhere on a course without bridges', () => {
    const course = placeCourse(input());
    fc.assert(
      fc.property(fc.double({ min: -500, max: 500, noNaN: true }), fc.double({ min: -2000, max: 0, noNaN: true }), (x, z) => {
        expect(Number.isFinite(course.ceilingAt(x, z))).toBe(false);
      }),
    );
    releaseTelemetry();
  });
});

