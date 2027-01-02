import { describe, expect, it } from 'vitest';
import {
  BUNDLE_DROPPED_TAG_PREFIXES,
  LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES,
  LANDSCAPE_BUNDLE_MAX_AGE_MS,
  LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  landscapeBundleBaseUrl,
  landscapeBundleBudgetGzBytes,
  landscapeBundleUrl,
  parseLandscapeBundle,
  slimOverpassElements,
  type LandscapeBundleV1,
} from '../lib/adapters/landscapeBundle';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';

const NOW = Date.parse('2026-12-11T00:00:00Z');

const bundle = (over: Partial<Record<keyof LandscapeBundleV1, unknown>> = {}): Record<string, unknown> => ({
  schemaVersion: 1,
  courseId: '142',
  bakedAt: '2026-12-01T00:00:00Z',
  sourceSha: 'bc0675d682d7357a',
  waterway: { gatesKey: '3:abcdef01', path: [{ lat: 42.36, lng: -71.12 }] },
  coordinatesKey: '99:0123abcd',
  water: [],
  scenery: [],
  elevation: [1, null, 3],
  landscape: { key: 'landscape:v1:00000000:2', savedAt: 0 },
  ...over,
});

// #1181 test cases 3 and 4, and FR7.
describe('parseLandscapeBundle (#1181)', () => {
  it('accepts a v1 bundle for the course', () => {
    const parsed = parseLandscapeBundle(bundle(), '142', NOW);
    expect(parsed.ok).toBe(true);
  });

  it('accepts a lake course with no waterway and a bake with no landscape record', () => {
    expect(parseLandscapeBundle(bundle({ waterway: null, landscape: null }), '142', NOW).ok).toBe(true);
  });

  it('ignores a bundle whose schema is newer than the client (case 3)', () => {
    expect(parseLandscapeBundle(bundle({ schemaVersion: LANDSCAPE_BUNDLE_SCHEMA_VERSION + 1 }), '142', NOW)).toEqual({
      ok: false,
      reason: 'schema-newer',
    });
  });

  it.each([
    ['not an object', 'garbage'],
    ['an array', []],
    ['no schema version', bundle({ schemaVersion: undefined })],
    ['an older schema', bundle({ schemaVersion: 0 })],
    ['no elevation', bundle({ elevation: undefined })],
    ['non-numeric elevation', bundle({ elevation: ['x'] })],
    ['a bad bake date', bundle({ bakedAt: 'yesterday' })],
    ['a broken waterway', bundle({ waterway: { gatesKey: 1, path: [] } })],
    ['a landscape with no key', bundle({ landscape: {} })],
    ['no water answer', bundle({ water: null })],
  ])('treats %s as corrupt (case 4)', (_, raw) => {
    expect(parseLandscapeBundle(raw, '142', NOW)).toEqual({ ok: false, reason: 'corrupt' });
  });

  it('ignores a bundle baked for another course', () => {
    expect(parseLandscapeBundle(bundle(), '141', NOW)).toEqual({ ok: false, reason: 'course-mismatch' });
  });

  it('accepts a bundle up to 180 days old and no older (FR7)', () => {
    const bakedAt = new Date(NOW - LANDSCAPE_BUNDLE_MAX_AGE_MS).toISOString();
    expect(parseLandscapeBundle(bundle({ bakedAt }), '142', NOW).ok).toBe(true);
    expect(parseLandscapeBundle(bundle({ bakedAt }), '142', NOW + 1)).toEqual({ ok: false, reason: 'stale' });
  });
});

describe('slimOverpassElements (#1181 test case 6)', () => {
  const way: OverpassElement = {
    type: 'way',
    id: 7,
    bounds: { minlat: 42.123456789, minlon: -71.1, maxlat: 42.2, maxlon: -71.0 },
    geometry: [{ lat: 42.123456789, lon: -71.987654321 }],
    tags: {
      building: 'yes',
      'building:levels': '4',
      height: '12',
      name: 'Newell Boathouse',
      'addr:street': 'N Harvard St',
      'massgis:id': '1',
      wikidata: 'Q1',
      'roof:shape': 'flat',
    },
  };

  it('drops the tags nothing reads and keeps every other one', () => {
    const [slim] = slimOverpassElements([way]);
    expect(slim?.tags).toEqual({
      building: 'yes', 'building:levels': '4', height: '12', name: 'Newell Boathouse', 'roof:shape': 'flat',
    });
  });

  it('keeps roof and sport tags for the building chooser and coverage report (#1194)', () => {
    const [slim] = slimOverpassElements([{ type: 'node', id: 1, lat: 0, lon: 0, tags: { sport: 'rowing', 'roof:shape': 'gabled' } }]);
    expect(slim?.tags).toEqual({ sport: 'rowing', 'roof:shape': 'gabled' });
  });

  it('rounds coordinates to six decimals', () => {
    const [slim] = slimOverpassElements([way]);
    expect(slim?.geometry).toEqual([{ lat: 42.123457, lon: -71.987654 }]);
  });

  it('keeps the box of an element only where it has no points of its own to take it from', () => {
    const [drawn, bare] = slimOverpassElements([way, { ...way, geometry: [] }]);
    expect(drawn).not.toHaveProperty('bounds');
    expect(bare?.bounds).toEqual({ minlat: 42.123457, minlon: -71.1, maxlat: 42.2, maxlon: -71 });
  });

  it('keeps relation members with their roles and geometry', () => {
    const relation: OverpassElement = {
      type: 'relation',
      id: 9,
      tags: { natural: 'water', 'addr:city': 'Boston' },
      members: [{ type: 'way', ref: 1, role: 'outer', geometry: [{ lat: 1.23456789, lon: 2 }] }],
    };
    const [slim] = slimOverpassElements([relation]);
    expect(slim).toEqual({
      type: 'relation',
      id: 9,
      tags: { natural: 'water' },
      members: [{ type: 'way', ref: 1, role: 'outer', geometry: [{ lat: 1.234568, lon: 2 }] }],
    });
  });

  it('never drops a tag key the scene reads', () => {
    for (const key of ['building', 'height', 'name', 'natural', 'waterway', 'water', 'landuse', 'leisure', 'bridge', 'width', 'layer', 'surface', 'leaf_type', 'highway', 'type']) {
      expect(BUNDLE_DROPPED_TAG_PREFIXES.has(key)).toBe(false);
    }
  });
});

describe('landscape bundle URLs (#1181)', () => {
  it('serves the app and dev trees from one folder beside them', () => {
    expect(landscapeBundleBaseUrl('/virtualrow/app/')).toBe('/virtualrow/landscape/v1/');
    expect(landscapeBundleBaseUrl('/virtualrow/dev/')).toBe('/virtualrow/landscape/v1/');
    expect(landscapeBundleUrl('142', '/virtualrow/app/')).toBe('/virtualrow/landscape/v1/142.json');
  });

  it('looks under the root on a root build', () => {
    expect(landscapeBundleUrl('142', '/')).toBe('/landscape/v1/142.json');
  });
});

describe('landscapeBundleBudgetGzBytes (maintainer 12-12: Charles gets 800 kB)', () => {
  it('gives course 142 (Charles) 800 kB gzipped', () => {
    expect(landscapeBundleBudgetGzBytes('142')).toBe(800 * 1024);
  });

  it('keeps every other course on the 400 kB default', () => {
    expect(LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES).toBe(400 * 1024);
    expect(landscapeBundleBudgetGzBytes('1')).toBe(LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES);
    expect(landscapeBundleBudgetGzBytes('1420')).toBe(LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES);
  });
});
