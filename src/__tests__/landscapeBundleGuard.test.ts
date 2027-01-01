/**
 * #1744 — the bake refuses a bundle whose walked line leaves the water, or
 * whose line is not the one the app rows when it reads the bundle.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appLineKey, bundleLineProblem, waterwayLandRunMeters } from '../../scripts/landscapeBundleGuard';
import type { LandscapeBundleV1 } from '../lib/adapters/landscapeBundle';
import type { Coordinate } from '../lib/types/index';

const COURSE_RAW = readFileSync(join(process.cwd(), 'src/__tests__/fixtures/rownative/237.json'), 'utf8');
const WATER = (JSON.parse(readFileSync(join(process.cwd(), 'src/__tests__/fixtures/osm/237.json'), 'utf8')) as {
  elements: LandscapeBundleV1['water'];
}).elements;

const centre = (points: { lat: number; lon: number }[]): Coordinate => ({
  lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
  lng: points.reduce((s, p) => s + p.lon, 0) / points.length,
});
/** The gate chain in course order: straight from WP2 to WP3 crosses land by the Montlake Cut. */
const CHAIN = (JSON.parse(COURSE_RAW) as { polygons: { order: number; points: { lat: number; lon: number }[] }[] }).polygons
  .sort((a, b) => a.order - b.order)
  .map((p) => centre(p.points));

const bundle = (path: Coordinate[], key: string) => ({
  courseId: '237',
  waterway: { gatesKey: '5:052d2dba', path },
  water: WATER,
  coordinatesKey: key,
});

describe('landscape bundle guard (#1744)', () => {
  it('measures the land under a walked line', () => {
    expect(waterwayLandRunMeters(bundle(CHAIN, 'x'))).toBeGreaterThan(200);
    expect(waterwayLandRunMeters({ waterway: null, water: WATER })).toBeNull();
  });

  it('refuses a walked line that runs over land', async () => {
    expect(await bundleLineProblem(COURSE_RAW, bundle(CHAIN, 'x'))).toMatch(/runs \d+ m over land/);
  });

  it('refuses a bundle baked for another line than the app rows', async () => {
    const onWater = [CHAIN[0]!, CHAIN[1]!];
    const problem = await bundleLineProblem(COURSE_RAW, { ...bundle(onWater, '2:baked-for-this'), waterway: null });
    expect(problem).toMatch(/the app rows line \d+:\w+, the bundle was baked for 2:baked-for-this/);
  });

  it('passes a bundle whose line the app rows', async () => {
    const plain = { courseId: '237', waterway: null, water: WATER, coordinatesKey: '' };
    const key = await appLineKey(COURSE_RAW, plain);
    expect(await bundleLineProblem(COURSE_RAW, { ...plain, coordinatesKey: key })).toBeNull();
  });
});
