/**
 * Vitest for venues.mjs: grouping rownative courses into venues and
 * anchoring course-relative tier-r placements at real-world points, the way
 * the migration and the monthly run both do it.
 */
import { describe, expect, it } from 'vitest';

import {
  anchorCoursePlacements,
  anchorFromPlacement,
  dedupeAnchors,
  gateChain,
  metresBetween,
  normaliseIndexEntry,
  syncVenues,
} from '../scenery-generation/venues.mjs';
import { mergeEntries } from '../scenery-generation/run.mjs';

const R = 6378137;
const origin = { lat: 42.35, lng: -71.1 };
const at = (east, north) => ({
  lat: origin.lat + (north / R) * (180 / Math.PI),
  lng: origin.lng + (east / (R * Math.cos((origin.lat * Math.PI) / 180))) * (180 / Math.PI),
});
const gate = (order, p) => ({ order, points: [{ lat: p.lat, lon: p.lng }] });
/** 1 km due north, two gates. */
const course = { id: '7', distance_m: 1000, polygons: [gate(0, at(0, 0)), gate(1, at(0, 1000))] };
const placement = (over = {}) => ({
  modelId: 'r-7-boathouse',
  assetPath: '/assets/scenery/tier-r/7/r-7-boathouse.glb',
  distanceAlongRouteMeters: 400,
  bankSide: 'right',
  lateralOffsetMeters: 50,
  orientationDegrees: 0,
  scale: 1,
  ...over,
});

describe('anchorFromPlacement', () => {
  it('lays a right-bank kit east of a northbound course, at its distance', () => {
    const p = anchorFromPlacement(placement(), gateChain(course), 1000);
    expect(metresBetween(p, at(50, 400))).toBeLessThan(0.05);
  });

  it('puts a left-bank kit west, and a span on the line', () => {
    expect(metresBetween(anchorFromPlacement(placement({ bankSide: 'left' }), gateChain(course), 1000), at(-50, 400))).toBeLessThan(0.05);
    expect(metresBetween(anchorFromPlacement(placement({ bankSide: 'centre', lateralOffsetMeters: 0 }), gateChain(course), 1000), at(0, 400))).toBeLessThan(0.05);
  });

  it('reads distance as progress on the gate chain', () => {
    const p = anchorFromPlacement(placement({ distanceAlongRouteMeters: 1000 }), gateChain(course), 2000);
    expect(metresBetween(p, at(50, 500))).toBeLessThan(0.05);
  });

  it('cannot anchor on a course with one gate', () => {
    expect(anchorFromPlacement(placement(), [at(0, 0)], 1000)).toBeNull();
  });
});

describe('syncVenues', () => {
  const index = [
    { id: '1', name: 'Charles A', lat: 42.36, lng: -71.12, distanceMeters: 4000 },
    { id: '2', name: 'Charles B', lat: 42.365, lng: -71.13, distanceMeters: 3000 },
    { id: '3', name: 'Far away', lat: 52.2, lng: 0.15, distanceMeters: 2000 },
  ];

  it('groups courses whose centres are close and leaves a lone course out', () => {
    const { venues, added } = syncVenues({}, index);
    expect(venues).toEqual({ 'v-1': { name: 'Charles A', courses: ['1', '2'], anchors: [] } });
    expect(added.map((a) => a.courseId)).toEqual(['1', '2']);
  });

  it('files a new variation under the venue it is on, keeping the venue id', () => {
    const existing = { 'v-1': { name: 'Charles', courses: ['1'], anchors: [{ modelId: 'r-1-x' }] } };
    const { venues, added } = syncVenues(existing, index);
    expect(venues['v-1'].courses).toEqual(['1', '2']);
    expect(venues['v-1'].anchors).toEqual([{ modelId: 'r-1-x' }]);
    expect(added).toEqual([{ courseId: '2', venueId: 'v-1' }]);
    expect(existing['v-1'].courses).toEqual(['1']);
  });

  it('reads the mirror index shape (center_lat / center_lon) as well as the bundled one', () => {
    const mirror = index.map((e) => ({ id: e.id, name: e.name, center_lat: e.lat, center_lon: e.lng, distance_m: e.distanceMeters }));
    expect(normaliseIndexEntry(mirror[0])).toEqual(index[0]);
    expect(syncVenues({}, mirror).venues['v-1'].courses).toEqual(['1', '2']);
  });

  it('changes nothing when every course is already filed', () => {
    const once = syncVenues({}, index).venues;
    expect(syncVenues(once, index).added).toEqual([]);
  });
});

describe('dedupeAnchors', () => {
  const a = (modelId, p, sourceGates) => ({ modelId, ...p, sourceGates });

  it('keeps one of a landmark two variations both authored, from the course with more gates', () => {
    const { kept, dropped } = dedupeAnchors([a('r-166-weeks-footbridge', at(0, 0), 2), a('r-142-weeks-footbridge', at(300, 0), 19)]);
    expect(kept.map((k) => k.modelId)).toEqual(['r-142-weeks-footbridge']);
    expect(dropped[0]).toMatchObject({ keptAs: 'r-142-weeks-footbridge' });
  });

  it('keeps two of the same kind of kit when they are far apart', () => {
    const { kept } = dedupeAnchors([a('r-1-poplar-row', at(0, 0), 5), a('r-2-poplar-row', at(0, 4000), 5)]);
    expect(kept).toHaveLength(2);
  });
});

describe('monthly run: new kits land as venue anchors', () => {
  const entries = [placement()];

  it('anchors a new course\'s kits in its venue (v3), so its sibling variations draw them', () => {
    const registry = { $schemaVersion: 3, placements: {}, venues: { 'v-5': { name: 'Charles', courses: ['5', '7'], anchors: [] } } };
    const next = mergeEntries({ registry, courseId: '7', course, entries, indexEntry: { distanceMeters: 1000 } });
    expect(next.placements).toEqual({});
    expect(next.venues['v-5'].anchors).toHaveLength(1);
    expect(next.venues['v-5'].anchors[0]).toMatchObject({ modelId: 'r-7-boathouse', kind: 'bank', sourceCourseId: '7', sourceGates: 2 });
    expect(registry.venues['v-5'].anchors).toEqual([]);
  });

  it('gives a course in no venue one of its own', () => {
    const next = mergeEntries({ registry: { $schemaVersion: 3, placements: {}, venues: {} }, courseId: '7', course, entries });
    expect(next.venues['v-7'].courses).toEqual(['7']);
  });

  it('keeps a kit course-keyed when the course has too few gates to anchor it', () => {
    const oneGate = { ...course, polygons: [course.polygons[0]] };
    const next = mergeEntries({ registry: { $schemaVersion: 3, placements: {}, venues: {} }, courseId: '7', course: oneGate, entries });
    expect(next.placements['7']).toEqual(entries);
  });

  it('keeps the course-keyed shape for a v2 registry', () => {
    const next = mergeEntries({ registry: { $schemaVersion: 2, placements: {} }, courseId: '7', course, entries });
    expect(next.placements['7']).toEqual(entries);
    expect(next.venues).toBeUndefined();
  });

  it('a re-run of the same course replaces its anchors rather than adding twice', () => {
    const registry = { $schemaVersion: 3, placements: {}, venues: { 'v-7': { name: 'x', courses: ['7'], anchors: [] } } };
    const once = mergeEntries({ registry, courseId: '7', course, entries });
    const twice = mergeEntries({ registry: once, courseId: '7', course, entries });
    expect(twice.venues['v-7'].anchors).toHaveLength(1);
  });

  it('anchorCoursePlacements reports what it could not anchor', () => {
    const venues = {};
    const { venueId, unanchored } = anchorCoursePlacements({ venues, courseId: '7', course, placements: entries });
    expect(venueId).toBe('v-7');
    expect(unanchored).toEqual([]);
  });
});
