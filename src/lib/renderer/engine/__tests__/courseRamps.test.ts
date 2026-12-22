// #1323 — the course's bridge approach ramps: planned from the same spans the
// scene places, turned into kit instances, and kept clear of other scenery.
import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import type { RoutePlacementsRegistry } from '../../../scenery/routePlacements';
import { planCourseRamps, rampPieceMatrix, NO_RAMPS, type CourseRampsInput } from '../courseRamps';
import { placeCourse } from '../coursePlacement';
import { createTelemetry, releaseTelemetry } from '../telemetry';
import type { RampPiece } from '../../../scenery/bridgeRamps';

const EMPTY_REGISTRY: RoutePlacementsRegistry = { $schemaVersion: 2, placements: {} };
const LENGTH = 2000;
const HALF_WIDTH = 20;
const straight = (): RouteCurve => new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -LENGTH)], false);
/** The river: 20 m either side of the racing line, which runs down -Z. */
const water = { contains: (x: number) => Math.abs(x) < HALF_WIDTH };

const route = (crossings: unknown[]) => ({
  pools: [],
  curvePoints: [[0, 0, 0], [0, 0, -LENGTH]] as [number, number, number][],
  crossings,
});

const input = (over: Partial<CourseRampsInput> = {}): CourseRampsInput => ({
  opts: { route: route([{ progress: 0.5, kind: 'road', carriage: 'road' }]), routeId: 'ramp-test' },
  routeCurve: straight(),
  totalDistanceMeters: LENGTH,
  waterEdgesForProgress: () => ({ left: HALF_WIDTH, right: HALF_WIDTH }),
  reliefForProgress: () => 0,
  water,
  placementsRegistry: EMPTY_REGISTRY,
  ...over,
});

const apply = (m: Float32Array, p: readonly [number, number, number]) => [
  m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
  m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
  m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
];

describe('#1323 rampPieceMatrix', () => {
  const piece = (over: Partial<RampPiece> = {}): RampPiece => ({
    id: 'c20-ramp-road', role: 'deck-slope', position: [10, 5, -3], rotationY: 0,
    scaleX: 1, scaleY: 1, scaleZ: 1, shear: 0, ...over,
  });

  it('maps authored millimetres to metres at the position', () => {
    const [x, y, z] = apply(rampPieceMatrix(piece()), [1000, 2000, 3000]);
    expect(x).toBeCloseTo(11, 5);
    expect(y).toBeCloseTo(7, 5);
    expect(z).toBeCloseTo(0, 5);
  });

  it('turns model +X to (cos, -sin) like every other kit instance', () => {
    const [x, , z] = apply(rampPieceMatrix(piece({ position: [0, 0, 0], rotationY: Math.PI / 2 })), [1000, 0, 0]);
    expect(x).toBeCloseTo(0, 5);
    expect(z).toBeCloseTo(-1, 5);
  });

  it('stretches each axis and shears height along the length', () => {
    const m = rampPieceMatrix(piece({ position: [0, 0, 0], scaleX: 10, scaleY: 2, scaleZ: 0.5, shear: -0.06 }));
    // The far end of a 10 m piece, stretched to 100 m, drops 3 m at 6%.
    const [x, y] = apply(m, [5000, 0, 0]);
    expect(x).toBeCloseTo(50, 4);
    expect(y).toBeCloseTo(-3, 4);
    expect(apply(m, [0, 1000, 0])[1]).toBeCloseTo(2, 5);
    expect(apply(m, [0, 0, 1000])[2]).toBeCloseTo(0.5, 5);
  });
});

describe('#1323 planCourseRamps', () => {
  it('plans none on a route that is not a scenery route', () => {
    expect(planCourseRamps(input({ opts: { route: undefined, routeId: 'x' } }))).toBe(NO_RAMPS);
  });

  it('puts a ramp on each bank of an OSM crossing, as kit instances', () => {
    const ramps = planCourseRamps(input());
    expect(ramps.plans.map((p) => p.side).sort()).toEqual(['left', 'right']);
    expect(ramps.instanceMats.get('c20-ramp-road')!.length).toBe(6);
    expect(ramps.instanceMats.get('c25-ramp-abutment')!.length).toBe(2);
    expect(ramps.instanceMats.get('c26-ramp-embankment')!.length).toBe(2);
  });

  it('embankment-scrub: adds the upper-slope scrub as kit instances only when asked, on top of the hedgerow', () => {
    const hedges = planCourseRamps(input({ hedges: true })).instanceMats.get('e09-alder-scrub')!.length;
    const both = planCourseRamps(input({ hedges: true, scrub: true }));
    expect(both.instanceMats.get('e09-alder-scrub')!.length).toBeGreaterThan(hedges);
    const alone = planCourseRamps(input({ scrub: true })).instanceMats.get('e09-alder-scrub')!;
    expect(alone.length).toBeGreaterThan(4);
    for (const m of alone) expect(Math.abs(m[12]!)).toBeGreaterThanOrEqual(HALF_WIDTH);
    expect(planCourseRamps(input()).instanceMats.has('e09-alder-scrub')).toBe(false);
  });

  it('embankment-hedges: plants the hedgerow as kit instances only when asked', () => {
    expect(planCourseRamps(input()).instanceMats.has('e09-alder-scrub')).toBe(false);
    expect(planCourseRamps(input()).instanceMats.has('e06-white-birch')).toBe(false);
    const ramps = planCourseRamps(input({ hedges: true }));
    const mats = [...ramps.instanceMats.get('e09-alder-scrub')!, ...ramps.instanceMats.get('e06-white-birch')!];
    expect(mats.length).toBeGreaterThan(10);
    for (const m of mats) {
      // On land, upright, at the kit's millimetre scale times the shrub's.
      expect(Math.abs(m[12]!)).toBeGreaterThanOrEqual(HALF_WIDTH);
      expect(m[5]! / 0.001).toBeGreaterThan(0.4);
      expect(m[1]).toBe(0);
    }
    // Ramp pieces are unchanged by it.
    expect(ramps.instanceMats.get('c26-ramp-embankment')!.length).toBe(2);
  });

  it('carries the crossing’s mapped approach through to the plan', () => {
    const ramps = planCourseRamps(input({
      opts: {
        route: route([{
          progress: 0.5, kind: 'road', carriage: 'foot',
          approaches: [{ side: 'right', kind: 'steps', turnDegrees: 0, lengthMetres: 20 }],
        }]),
        routeId: 'ramp-test',
      },
    }));
    expect(ramps.plans.find((p) => p.side === 'right')!.kind).toBe('steps');
    expect(ramps.plans.every((p) => p.carriage === 'foot')).toBe(true);
  });

  it('keeps other scenery off the ramps and publishes them', () => {
    const ramps = planCourseRamps(input());
    const right = ramps.plans.find((p) => p.side === 'right')!;
    const [x, z] = [right.footprint.cx, right.footprint.cz];
    expect(ramps.footprint.contains(x, z)).toBe(true);
    const telemetry = createTelemetry(() => undefined);
    const crossingsRoute = route([{ progress: 0.5, kind: 'road', carriage: 'road' }]);
    const course = placeCourse({
      opts: {
        route: {
          ...crossingsRoute,
          sceneryGlbs: [
            { id: 'f37-park-bench', instances: [{ position: [x, 0, z], rotationY: 0, scale: 0.001 }] },
            // Centre 3 m outside the ramp's keep-out, but its own footprint reaches in.
            {
              id: 'b01-boathouse-new-england',
              instances: [{ position: [x, 0, z + right.footprint.halfWidth + 3], rotationY: 0, scale: 0.001 }],
            },
          ],
        },
        routeId: 'ramp-test',
      },
      routeCurve: straight(),
      totalDistanceMeters: LENGTH,
      waterEdgesForProgress: () => ({ left: HALF_WIDTH, right: HALF_WIDTH }),
      rejectOnWater: water,
      basinBuoyPlacements: [],
      placementsRegistry: EMPTY_REGISTRY,
      telemetry,
      rejectedOnWater: 0,
      ramps,
    });
    expect(course.sceneryInstanceMats.get('f37-park-bench') ?? []).toHaveLength(0);
    expect(course.sceneryInstanceMats.get('b01-boathouse-new-england') ?? []).toHaveLength(0);
    expect(course.sceneryInstanceMats.get('c26-ramp-embankment')).toHaveLength(2);
    expect(telemetry.route.rejectedOnRamps).toBe(2);
    expect(telemetry.route.ramps).toHaveLength(2);
    expect(telemetry.route.ramps![0]!.gradient).toBeCloseTo(0.06, 2);
    releaseTelemetry();
  });

  // A curated bridge and the generic kit span built from the same OSM
  // crossing stood 0-1 m apart on the Charles, each with its embankments.
  describe('a generic kit bridge on top of a curated one', () => {
    const glbs = [
      { id: 'r-142-weeks-footbridge', instances: [{ position: [0, 0, -1000] as [number, number, number], rotationY: 0, scale: 0.001 }] },
      { id: 'c02-bridge-road-concrete', instances: [{ position: [0.5, 0, -1000.5] as [number, number, number], rotationY: 0, scale: 0.001 }] },
    ];
    const curated = input({ opts: { route: { ...route([]), sceneryGlbs: glbs }, routeId: 'ramp-test' } });

    it('gets no ramps of its own: the curated bridge has its two', () => {
      expect(planCourseRamps(curated).plans).toHaveLength(2);
    });

    it('is not drawn, and the span telemetry lists the curated bridge alone', () => {
      const telemetry = createTelemetry(() => undefined);
      const course = placeCourse({
        opts: curated.opts,
        routeCurve: straight(),
        totalDistanceMeters: LENGTH,
        waterEdgesForProgress: () => ({ left: HALF_WIDTH, right: HALF_WIDTH }),
        rejectOnWater: water,
        basinBuoyPlacements: [],
        placementsRegistry: EMPTY_REGISTRY,
        telemetry,
        rejectedOnWater: 0,
        ramps: planCourseRamps(curated),
      });
      expect(course.sceneryInstanceMats.get('c02-bridge-road-concrete') ?? []).toHaveLength(0);
      expect(course.sceneryInstanceMats.get('r-142-weeks-footbridge')).toHaveLength(1);
      expect(telemetry.route.spans?.map((sp) => sp.id)).toEqual(['r-142-weeks-footbridge']);
      releaseTelemetry();
    });
  });
});
