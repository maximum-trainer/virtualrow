// @vitest-environment node
/**
 * Pins `RouteEnrichmentService.enrichRoute` on six recorded OSM reference
 * courses, each under every way the upstreams can answer: both up; scenery
 * down; elevation down; Overpass down with and without elevation; and the
 * same courses read from a landscape bundle, whole, chunked and missing in
 * bundle-only mode. Each result is pinned by a digest (its `fetchedAt`
 * left out, non-integers rounded to six figures), with the phases heard
 * and the calls made. Recorded before `enrichRoute` was split into small
 * steps.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runDetectionInline } from '../lib/adapters/routeDetectionRunner';
import { LANDSCAPE_BUNDLE_SCHEMA_VERSION, coordinatesKey, slimOverpassElements, type LandscapeBundleV1 } from '../lib/adapters/landscapeBundle';
import type { LandscapeBundleResult } from '../lib/adapters/landscapeBundleLoader';
import { ELEVATION_API_URL, RouteEnrichmentService, type OverpassElement } from '../lib/adapters/routeEnrichmentService';
import type { Coordinate, WaterRoute } from '../lib/types/index';

interface OsmFixture {
  courseId: number;
  route: Coordinate[];
  elements: OverpassElement[];
}
const COURSES = [13, 61, 104, 175, 180, 277];
const fixtures = COURSES.map((id) => JSON.parse(readFileSync(join(process.cwd(), `src/__tests__/fixtures/osm/${id}.json`), 'utf8')) as OsmFixture);

const route = (f: OsmFixture): WaterRoute => ({
  id: `rownative-${f.courseId}`,
  name: `Course ${f.courseId}`,
  description: '',
  distance: 2,
  difficulty: 'moderate',
  location: 'Somewhere',
  coordinates: f.route,
  elevationGain: 0,
  estimatedTime: 10,
  tags: ['river'],
  createdAt: new Date('2026-12-01T00:00:00Z'),
  source: 'rownative',
  externalId: String(f.courseId),
});

interface Upstreams {
  water: boolean;
  scenery: boolean;
  elevation: boolean;
}

/** A fetch that answers Overpass with the fixture's elements and Open-Meteo with a gentle slope. */
function fakeFetch(f: OsmFixture, up: Upstreams, calls: string[]): typeof fetch {
  const respond = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.startsWith(ELEVATION_API_URL)) {
      calls.push('elevation');
      if (!up.elevation) throw new TypeError('Failed to fetch');
      const count = new URL(url).searchParams.get('latitude')?.split(',').length ?? 0;
      return respond({ elevation: Array.from({ length: count }, (_, i) => 10 + i * 0.25) });
    }
    const scenery = String(init?.body ?? '').includes(encodeURIComponent('["building"]'));
    calls.push(scenery ? 'scenery' : 'water');
    if (!(scenery ? up.scenery : up.water)) throw new TypeError('Failed to fetch');
    return respond({ elements: f.elements });
  };
  return impl;
}

function bundleOf(f: OsmFixture, chunked: boolean): LandscapeBundleV1 {
  const elements = slimOverpassElements(f.elements);
  return {
    schemaVersion: LANDSCAPE_BUNDLE_SCHEMA_VERSION,
    courseId: String(f.courseId),
    bakedAt: '2026-12-10T00:00:00.000Z',
    sourceSha: '0123456789abcdef',
    waterway: null,
    coordinatesKey: coordinatesKey(f.route),
    water: elements,
    scenery: chunked ? [] : elements,
    elevation: f.route.map((_, i) => 5 + i * 0.5),
    landscape: null,
    ...(chunked ? { chunks: [{ index: 0, fromM: 0, toM: 5000 }, { index: 1, fromM: 5000, toM: 10000 }] } : {}),
  };
}

function digest(value: unknown): string {
  const text = JSON.stringify(value, (key, v: unknown) => (key === 'fetchedAt' ? '<now>' : typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v));
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

async function describeEnrich(service: RouteEnrichmentService, r: WaterRoute, calls: string[], bundleOnly = false): Promise<string> {
  const phases: string[] = [];
  const data = await service.enrichRoute(r, (phase) => phases.push(phase), { bundleOnly });
  return `${data.source} ${data.enrichmentSource ?? '-'} ${data.elevationSource ?? '-'} ${data.waterBodyType} [${phases.join(',')}] [${calls.join(',')}] ${digest(data)}`;
}

const SCENARIOS: readonly [string, Upstreams][] = [
  ['all-up', { water: true, scenery: true, elevation: true }],
  ['scenery-down', { water: true, scenery: false, elevation: true }],
  ['elevation-down', { water: true, scenery: true, elevation: false }],
  ['overpass-down', { water: false, scenery: false, elevation: true }],
  ['all-down', { water: false, scenery: false, elevation: false }],
];

describe('enrichRoute — characterisation', () => {
  it('gives the recorded enrichment for every course under every upstream answer', async () => {
    const lines: string[] = [];
    for (const f of fixtures) {
      for (const [name, up] of SCENARIOS) {
        const calls: string[] = [];
        const service = new RouteEnrichmentService(fakeFetch(f, up, calls), null, runDetectionInline);
        lines.push(`${f.courseId} ${name} ${await describeEnrich(service, route(f), calls)}`);
      }
      const bundleCases: readonly [string, LandscapeBundleResult, boolean][] = [
        ['bundle', { bundle: bundleOf(f, false), status: 'bundle' }, false],
        ['bundle-only-missing', { bundle: null, status: 'missing' }, true],
      ];
      for (const [name, result, bundleOnly] of bundleCases) {
        const calls: string[] = [];
        const bundles = { load: async () => result };
        const service = new RouteEnrichmentService(fakeFetch(f, SCENARIOS[4]![1], calls), null, runDetectionInline, undefined, bundles);
        lines.push(`${f.courseId} ${name} ${await describeEnrich(service, route(f), calls, bundleOnly)}`);
      }
      const chunked = bundleOf(f, true);
      const calls: string[] = [];
      const chunkSource = {
        load: async (): Promise<LandscapeBundleResult> => ({ bundle: chunked, status: 'bundle' }),
        readyChunks: () => [null, null],
        loadChunk: async () => ({ schemaVersion: 1 as const, courseId: String(f.courseId), coordinatesKey: chunked.coordinatesKey, index: 0, fromM: 0, toM: 5000, scenery: slimOverpassElements(f.elements) }),
      };
      const service = new RouteEnrichmentService(fakeFetch(f, SCENARIOS[4]![1], calls), null, runDetectionInline, undefined, chunkSource);
      lines.push(`${f.courseId} chunked ${await describeEnrich(service, route(f), calls)}`);
    }
    const emptyCalls: string[] = [];
    const empty = new RouteEnrichmentService(fakeFetch(fixtures[0]!, SCENARIOS[0]![1], emptyCalls), null, runDetectionInline);
    lines.push(`empty ${await describeEnrich(empty, { ...route(fixtures[0]!), coordinates: [] }, emptyCalls)}`);
    expect(lines.join('\n')).toMatchSnapshot();
    // 49 enrichments with detection run inline: ~2 s here, longer under CI coverage.
  }, 60_000);
});
