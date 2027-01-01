/**
 * Pins `detectRoute` on every recorded OSM reference course: each course as
 * recorded, and again reversed with a coarser spacing and a seeded `landAt`
 * probe, so the drift, narrows/island detail passes and land-beyond probes
 * are all exercised. A course's whole detection is pinned as one digest;
 * non-integers are rounded to six significant figures first so Node
 * versions agree. Recorded before `detectRoute` was split into small
 * functions over one detection context.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Coordinate, SceneryProfile } from '../lib/types/index';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';
import { buildWaterMask, type MaskBounds } from '../lib/utils/osmWaterMask';
import { detectRoute } from '../lib/utils/shoreDetection';

interface OsmFixture {
  courseId: number;
  route: Coordinate[];
  bounds: MaskBounds;
  elements: OverpassElement[];
}

const DIR = join(process.cwd(), 'src/__tests__/fixtures/osm');
const fixtures: OsmFixture[] = readdirSync(DIR)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as OsmFixture);

function digest(value: unknown): string {
  const text = JSON.stringify(value, (_key, v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v));
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** A deterministic stand-in for a land-cover lookup. */
const LANDS: readonly SceneryProfile[] = ['forest', 'residential', 'commercial'];
const landAt = (c: Coordinate): SceneryProfile | null => LANDS[Math.abs(Math.floor(c.lat * 1e4 + c.lng * 1e4)) % 4] ?? null;

describe('detectRoute — characterisation', () => {
  it('gives the recorded detection for every reference course', () => {
    const lines = fixtures.map((f) => {
      const mask = buildWaterMask(f.elements, { coastlineBounds: f.bounds });
      const plain = detectRoute(f.route, mask);
      const probed = detectRoute([...f.route].reverse(), mask, { spacingMeters: 80, landAt });
      return `${f.courseId} ${plain.samples.length} ${JSON.stringify(plain.summary)} ${digest(plain)} | ${probed.samples.length} ${digest(probed)}`;
    });
    expect(lines.join('\n')).toMatchSnapshot();
    // Heavy corpus: give CI's coverage run room.
  }, 30_000);
});
