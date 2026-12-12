// #1194 FR1 — the coverage report: named features within 300 m and how the scene draws them.
import { describe, expect, it } from 'vitest';
import type { OverpassElement } from '../../adapters/routeEnrichmentService';
import { anchorsForCourse, isDefunct, landmarkCoverage, namedKindOf } from '../landmarkCoverage';

/** A straight 2 km reach running north from (51.5, -0.9). */
const route = Array.from({ length: 41 }, (_, i) => ({ lat: 51.5 + i * 0.00045, lng: -0.9 }));
const LNG_PER_M = 1 / (111_320 * Math.cos((51.5 * Math.PI) / 180));
const LAT_PER_M = 1 / 111_320;

const bridge = (id: number, atM: number, tags: Record<string, string>): OverpassElement => ({
  type: 'way', id, tags: { bridge: 'yes', ...tags },
  geometry: [
    { lat: 51.5 + atM * LAT_PER_M, lon: -0.9 - 40 * LNG_PER_M },
    { lat: 51.5 + atM * LAT_PER_M, lon: -0.9 + 40 * LNG_PER_M },
  ],
});
const box = (id: number, atM: number, offM: number, tags: Record<string, string>): OverpassElement => {
  const lat = 51.5 + atM * LAT_PER_M;
  const lon = -0.9 + offM * LNG_PER_M;
  const d = 8;
  return {
    type: 'way', id, tags,
    geometry: [
      { lat: lat - d * LAT_PER_M, lon: lon - d * LNG_PER_M },
      { lat: lat - d * LAT_PER_M, lon: lon + d * LNG_PER_M },
      { lat: lat + d * LAT_PER_M, lon: lon + d * LNG_PER_M },
      { lat: lat + d * LAT_PER_M, lon: lon - d * LNG_PER_M },
    ],
  };
};
const node = (id: number, atM: number, offM: number, tags: Record<string, string>): OverpassElement => ({
  type: 'node', id, lat: 51.5 + atM * LAT_PER_M, lon: -0.9 + offM * LNG_PER_M, tags,
});

describe('landmarkCoverage', () => {
  it('reports zero on a course with no OSM features and does not fail (test case 5)', () => {
    expect(landmarkCoverage(route, [])).toEqual({ features: [], counts: { authored: 0, typed: 0, generic: 0, missing: 0 } });
    expect(landmarkCoverage([], []).features).toEqual([]);
  });

  it('grades bridges: authored span, typed by tags, generic untagged road', () => {
    const anchors = [{ modelId: 'r-1-old-bridge', lat: 51.5 + 300 * LAT_PER_M, lng: -0.9, kind: 'span' as const }];
    const { features } = landmarkCoverage(route, [
      bridge(1, 300, { name: 'Old Bridge', highway: 'primary' }),
      bridge(2, 900, { 'bridge:structure': 'suspension', highway: 'primary' }),
      bridge(3, 1500, { highway: 'primary' }),
    ], anchors);
    expect(features.map((f) => [f.kind, f.quality, f.model])).toEqual([
      ['bridge', 'authored', 'r-1-old-bridge'],
      ['bridge', 'typed', 'c09-bridge-suspension-road'],
      ['bridge', 'generic', 'c02-bridge-road-concrete'],
    ]);
    expect(features[0]!.name).toBe('Old Bridge');
    expect(features[0]!.alongMetres).toBeCloseTo(300, -1);
  });

  it('grades buildings and points, and leaves out what is too far or defunct', () => {
    const { features, counts } = landmarkCoverage(route, [
      box(10, 200, 60, { building: 'boathouse', sport: 'rowing', name: 'City RC' }),
      box(11, 700, 80, { building: 'church', amenity: 'place_of_worship', name: 'St Mary' }),
      box(12, 1100, 120, { building: 'yes', height: '45' }),
      node(13, 1300, 50, { man_made: 'chimney' }),
      node(14, 1600, 500, { historic: 'monument' }),
      box(15, 1800, 60, { 'disused:building': 'boathouse', building: 'boathouse' }),
      node(16, 200, 62, { sport: 'rowing', name: 'City RC' }),
    ]);
    expect(features.map((f) => [f.kind, f.quality])).toEqual([
      ['rowing-club', 'generic'],
      ['worship', 'typed'],
      ['tall-building', 'typed'],
      ['tower', 'missing'],
    ]);
    expect(counts).toEqual({ authored: 0, typed: 2, generic: 1, missing: 1 });
    // A tagged 45 m is drawn 45 m (#1194 FR3); a 100 m tower tops out at 26 × 3 = 78 m.
    expect(features[2]!.heightErrorMetres).toBe(0);
  });

  it('counts a building the bundle trimmed as missing', () => {
    const { features } = landmarkCoverage(route, [box(20, 400, 50, { building: 'boathouse' })], [], new Set());
    expect(features[0]!.quality).toBe('missing');
  });
});

describe('named kinds and lifecycle', () => {
  it('names what a rower would and nothing else', () => {
    expect(namedKindOf({ man_made: 'lighthouse' })).toBe('tower');
    expect(namedKindOf({ tourism: 'attraction' })).toBe('attraction');
    expect(namedKindOf({ building: 'yes', 'building:levels': '12' })).toBe('tall-building');
    expect(namedKindOf({ building: 'yes', 'building:levels': '3' })).toBeNull();
    expect(namedKindOf({ amenity: 'place_of_worship' })).toBeNull();
  });

  it('treats lifecycle-prefixed features as gone', () => {
    expect(isDefunct({ 'demolished:building': 'yes' })).toBe(true);
    expect(isDefunct({ building: 'yes' })).toBe(false);
  });

  it('collects the anchors of every venue listing the course', () => {
    const registry = {
      venues: {
        a: { courses: ['142'], anchors: [{ modelId: 'r-x', lat: 1, lng: 2, kind: 'bank' as const }] },
        b: { courses: ['1'], anchors: [{ modelId: 'r-y', lat: 1, lng: 2, kind: 'span' as const }] },
      },
    };
    expect(anchorsForCourse(registry, '142').map((a) => a.modelId)).toEqual(['r-x']);
  });
});
