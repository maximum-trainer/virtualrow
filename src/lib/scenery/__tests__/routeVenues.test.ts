import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { parseRoutePlacements } from '../routePlacements';
import {
  BANK_OFFSET_TOLERANCE_M,
  END_SLACK_M,
  SPAN_MAX_OFFSET_M,
  projectOntoCurve,
  resolveAnchorsOnRoute,
  venueOfCourse,
  type VenueAnchor,
} from '../routeVenues';

const R = 6378137;
const origin = { lat: 51.5, lng: -0.1 };
/** A point `east`/`north` metres from the origin. */
const at = (east: number, north: number) => ({
  lat: origin.lat + (north / R) * (180 / Math.PI),
  lng: origin.lng + (east / (R * Math.cos((origin.lat * Math.PI) / 180))) * (180 / Math.PI),
});

/** A straight 1 km course due north, in scene XZ (Z is −north). */
const northward: [number, number, number][] = Array.from({ length: 101 }, (_, i) => [0, 0, -i * 10]);
const southward = [...northward].reverse();

const anchor = (over: Partial<VenueAnchor> & { lat: number; lng: number }): VenueAnchor => ({
  modelId: 'r-1-kit',
  assetPath: '/assets/scenery/tier-r/1/r-1-kit.glb',
  kind: 'bank',
  authoredLateralMeters: 40,
  orientationDegrees: 0,
  scale: 1,
  sourceCourseId: '1',
  ...over,
});

describe('projectOntoCurve', () => {
  it('measures arc length, and + is right of travel', () => {
    const east = projectOntoCurve({ x: 30, z: -500 }, northward)!;
    expect(east.s).toBeCloseTo(500, 6);
    expect(east.offset).toBeCloseTo(30, 6);
    const west = projectOntoCurve({ x: -30, z: -500 }, northward)!;
    expect(west.offset).toBeCloseTo(-30, 6);
  });

  it('reports how far a point sits before the start or past the finish', () => {
    expect(projectOntoCurve({ x: 0, z: 120 }, northward)!.overshoot).toBeCloseTo(-120, 6);
    expect(projectOntoCurve({ x: 0, z: -1300 }, northward)!.overshoot).toBeCloseTo(300, 6);
    expect(projectOntoCurve({ x: 5, z: -400 }, northward)!.overshoot).toBe(0);
  });
});

describe('resolveAnchorsOnRoute', () => {
  const resolve = (anchors: VenueAnchor[], curvePoints = northward, routeMeters = 1000) =>
    resolveAnchorsOnRoute({ anchors, origin, curvePoints, routeMeters });

  it('turns a kit east of a northbound course into a right-bank placement at its distance', () => {
    const [p] = resolve([anchor(at(60, 250))]);
    expect(p!.bankSide).toBe('right');
    expect(p!.distanceAlongRouteMeters).toBeCloseTo(250, 1);
    expect(p!.lateralOffsetMeters).toBeCloseTo(60, 1);
  });

  it('puts the same kit on the left bank, from the other end, when the variation runs the other way', () => {
    const [p] = resolve([anchor(at(60, 250))], southward);
    expect(p!.bankSide).toBe('left');
    expect(p!.distanceAlongRouteMeters).toBeCloseTo(750, 1);
  });

  it('reads distance as progress, so a course whose stated length differs still lands at the same spot', () => {
    const [p] = resolve([anchor(at(60, 250))], northward, 2000);
    expect(p!.distanceAlongRouteMeters).toBeCloseTo(500, 1);
  });

  it('leaves out a span this variation never passes under', () => {
    const bridge = anchor({ ...at(SPAN_MAX_OFFSET_M + 20, 300), kind: 'span', authoredLateralMeters: 0 });
    expect(resolve([bridge])).toEqual([]);
    const onLine = anchor({ ...at(10, 300), kind: 'span', authoredLateralMeters: 0 });
    expect(resolve([onLine])[0]).toMatchObject({ bankSide: 'centre', lateralOffsetMeters: 0 });
  });

  it('leaves out a kit past the finish or before the start of a shorter variation', () => {
    expect(resolve([anchor(at(40, 1000 + END_SLACK_M + 50))])).toEqual([]);
    expect(resolve([anchor(at(40, -END_SLACK_M - 50))])).toEqual([]);
  });

  it('leaves out a bank kit further off this line than its author put it, plus tolerance', () => {
    const far = anchor({ ...at(40 + BANK_OFFSET_TOLERANCE_M + 10, 500), authoredLateralMeters: 40 });
    expect(resolve([far])).toEqual([]);
  });

  it('round-trips: a kit laid on the line comes back at its own point, any side, any distance', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 10, max: 990, noNaN: true }),
        fc.double({ min: -200, max: 200, noNaN: true }).filter((x) => Math.abs(x) > 1),
        (north, east) => {
          const [p] = resolve([anchor({ ...at(east, north), authoredLateralMeters: 200 })]);
          expect(p).toBeDefined();
          expect(p!.bankSide).toBe(east > 0 ? 'right' : 'left');
          expect(p!.distanceAlongRouteMeters).toBeCloseTo(north, 3);
          expect(p!.lateralOffsetMeters).toBeCloseTo(Math.abs(east), 3);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('venues in the registry (schema v3)', () => {
  const v3 = (venues: unknown) => ({ $schemaVersion: 3, placements: {}, venues });
  const goodAnchor = {
    modelId: 'r-61-boathouse',
    assetPath: '/assets/scenery/tier-r/61/r-61-boathouse.glb',
    lat: 42.37,
    lng: -71.12,
    kind: 'bank',
    authoredLateralMeters: 45,
    orientationDegrees: 0,
    scale: 1,
    sourceCourseId: '61',
  };

  it('parses a venue and finds it from any of its courses', () => {
    const r = parseRoutePlacements(v3({ 'v-61': { name: 'Charles', courses: ['61', '153'], anchors: [goodAnchor] } }));
    expect(venueOfCourse(r.venues, '153')?.id).toBe('v-61');
    expect(venueOfCourse(r.venues, '999')).toBeNull();
  });

  it('keeps the OpenStreetMap feature a kit was snapped to', () => {
    const osm = { type: 'way', id: 29822119, name: 'Newell Boat House' };
    const r = parseRoutePlacements(v3({ 'v-61': { name: 'Charles', courses: ['61'], anchors: [{ ...goodAnchor, osm }] } }));
    expect(r.venues?.['v-61']?.anchors[0]?.osm).toEqual(osm);
  });

  it('refuses a course filed under two venues', () => {
    expect(() =>
      parseRoutePlacements(
        v3({ a: { name: 'a', courses: ['61'], anchors: [] }, b: { name: 'b', courses: ['61'], anchors: [] } }),
      ),
    ).toThrow(/61 is in venues a and b/);
  });

  it('refuses an anchor off the globe, with a bad kind, or outside tier-r', () => {
    const with_ = (over: object) => v3({ v: { name: 'v', courses: ['61'], anchors: [{ ...goodAnchor, ...over }] } });
    expect(() => parseRoutePlacements(with_({ lat: 91 }))).toThrow(/out of range/);
    expect(() => parseRoutePlacements(with_({ kind: 'roof' }))).toThrow(/bank\|span/);
    expect(() => parseRoutePlacements(with_({ assetPath: '/assets/scenery/tier-a/x.glb' }))).toThrow(/tier-r/);
    expect(() => parseRoutePlacements(with_({ authoredLateralMeters: -1 }))).toThrow(/≥ 0/);
  });
});
