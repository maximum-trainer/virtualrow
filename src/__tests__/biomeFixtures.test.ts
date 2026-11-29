import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Coordinate } from '../lib/types/index';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';
import { buildWaterMask, type MaskBounds } from '../lib/utils/osmWaterMask';
import { detectRoute } from '../lib/utils/shoreDetection';
import { shoreBiomesAlong, type ShoreBiomeStrip } from '../lib/utils/shoreBiomes';
import { SHORE_CODE } from '../lib/scenery/biomeMap';

/**
 * #712 FR8, AC12 / #725 FR10, AC-R2 — six real rownative courses, one for
 * each shoreline biome (and one mixed river), each fed through the same
 * detection and shoreline probes the enrichment runs. The expected strip is
 * the recorded answer at every 25 m step; each course also has to show the
 * biome it was chosen for, checked against the map by hand:
 *
 *  - 277 Heerenveen canal: farmland and grass both banks -> grass.
 *  - 237 Tiber (Lake Union, Seattle): the reedbeds and marsh of Union Bay -> reed.
 *  - 179 Clyde, Glasgow: the industrial quays downstream -> gravel.
 *  - 175 Stonehaven harbour: the bare rock of the harbour walls and shore -> rock.
 *  - 88 Mission Bay, San Diego: the bay's beaches -> sand.
 *  - 153 Charles River, Boston: parkland with patches of marsh -> mixed.
 */
interface BiomeFixture {
  courseId: number;
  name: string;
  kind: 'grass' | 'reed' | 'gravel' | 'rock' | 'sand' | 'mixed';
  sources: string[];
  expected: ShoreBiomeStrip;
}
interface Input {
  route: Coordinate[];
  bounds: MaskBounds;
  elements: OverpassElement[];
}

const DIR = join(process.cwd(), 'src/__tests__/fixtures');
const fixtures: BiomeFixture[] = readdirSync(join(DIR, 'biomes'))
  .filter((f) => /^\d+\.json$/.test(f))
  .map((f) => JSON.parse(readFileSync(join(DIR, 'biomes', f), 'utf8')) as BiomeFixture);

const inputOf = (fixture: BiomeFixture): Input => {
  const files = fixture.sources.map((s) => JSON.parse(readFileSync(join(DIR, s), 'utf8')));
  const first = files[0];
  const elements = first.water ? [...first.water, ...first.land] : files.flatMap((f) => f.elements);
  return { route: first.route, bounds: first.bounds, elements };
};

const count = (s: string, code: string) => s.split(code).length - 1;

describe('real-route shoreline biomes (#712 FR8, AC12)', () => {
  it('has six courses, one for each biome and a mixed river', () => {
    expect(fixtures.map((f) => f.kind).sort()).toEqual(['grass', 'gravel', 'mixed', 'reed', 'rock', 'sand']);
  });

  it.each(fixtures.map((f) => [f.courseId, f] as const))('course %i gives the recorded biome at every 25 m step', (_id, fixture) => {
    const { route, bounds, elements } = inputOf(fixture);
    const samples = detectRoute(route, buildWaterMask(elements, { coastlineBounds: bounds })).samples;
    const strip = shoreBiomesAlong(route, elements, samples, { routeId: String(fixture.courseId) });
    expect(strip.stepMeters).toBe(25);
    expect(strip.left).toBe(fixture.expected.left);
    expect(strip.right).toBe(fixture.expected.right);
  });

  it.each(fixtures.filter((f) => f.kind !== 'mixed').map((f) => [f.courseId, f.kind, f] as const))(
    'course %i shows its %s',
    (_id, kind, fixture) => {
      const both = fixture.expected.left + fixture.expected.right;
      const code = SHORE_CODE[kind as Exclude<BiomeFixture['kind'], 'mixed'>];
      if (kind === 'grass') expect(count(both, 'g') / both.length).toBeGreaterThan(0.95);
      else expect(count(both, code)).toBeGreaterThanOrEqual(10);
    },
  );

  it('reads the Charles as mostly grass with marsh in places', () => {
    const mixed = fixtures.find((f) => f.kind === 'mixed')!;
    const both = mixed.expected.left + mixed.expected.right;
    expect(count(both, 'g') / both.length).toBeGreaterThan(0.8);
    expect(count(both, 'r')).toBeGreaterThan(0);
  });
});
