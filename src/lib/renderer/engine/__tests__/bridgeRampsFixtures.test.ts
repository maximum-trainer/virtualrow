// #1323 test case 6 — every placed bridge span on the recorded courses gets a
// ramp on each bank, and the ramp table is pinned as a snapshot.
// The Charles demo draws two authored c01 spans. The Boston osm/61 fixture
// records buildings only (no bridge ways), so no span is placed there and the
// test pins that no stray ramp appears either.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { attach } from '../attach';
import { resetWebGPUHealth } from '../health';
import { installGPUStub, makeMockAdapter, makeMockCanvas, makeMockGPU } from '../../__tests__/_mockWebGPU';
import { releaseTelemetry, type Rower3DRamp } from '../telemetry';
import { toEngineRoute } from '../../../ui/sceneryRoute';
import { demoRouteCoordinates, DEMO_ROUTE_ID } from '../../../../data/demoRouteCoordinates';
import { routeTotalDistanceMeters } from '../../../utils/geoUtils';
import type { Coordinate, WaterRoute } from '../../../types';

const waterRoute = (id: string, name: string, coordinates: Coordinate[]): WaterRoute => ({
  id,
  name,
  description: '',
  distance: Math.round(routeTotalDistanceMeters(coordinates)) / 1000,
  difficulty: 'easy',
  location: '',
  coordinates,
  elevationGain: 0,
  estimatedTime: 0,
  tags: [],
  createdAt: new Date('2026-01-01'),
});

const boston = JSON.parse(
  readFileSync(join(process.cwd(), 'src/__tests__/fixtures/osm/61.json'), 'utf8'),
) as { route: Coordinate[] };

const COURSES = [
  { label: 'Charles demo (rownative 142)', route: waterRoute(DEMO_ROUTE_ID, 'Charles River', demoRouteCoordinates), spans: 2 },
  { label: 'Boston (osm/61)', route: waterRoute('rownative-61', 'Boston', boston.route), spans: 0 },
];

describe('bridge ramps on recorded courses (#1323 test case 6)', () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    installGPUStub(makeMockGPU(makeMockAdapter()));
    resetWebGPUHealth();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      const path = resolve(process.cwd(), 'public', url.replace(/^.*?\/assets\//, 'assets/').split('?')[0] ?? '');
      return existsSync(path) && /\/assets\//.test(url) ? new Response(readFileSync(path)) : new Response(null, { status: 404 });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    installGPUStub(undefined);
    releaseTelemetry();
  });

  it.each(COURSES)('$label: two ramps per span', async ({ route, spans }) => {
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'medium',
      route: toEngineRoute(route, null, 'medium'),
      routeId: route.id,
    })) as unknown as { _frameOnce: () => void; dispose(): void; _telemetry: { route: { ramps?: Rower3DRamp[] } } };
    renderer._frameOnce();
    const ramps = renderer._telemetry.route.ramps ?? [];
    // planCourseRamps emits each span's two banks together, right then left.
    expect(ramps).toHaveLength(spans * 2);
    for (let i = 0; i < ramps.length; i += 2) {
      const [a, b] = [ramps[i]!, ramps[i + 1]!];
      expect(a.spanId).toBe(b.spanId);
      expect(new Set([a.side, b.side])).toEqual(new Set(['left', 'right']));
      expect(a.kind).not.toBe('abutment-only');
      expect(a.footHeight).toBeLessThan(a.deckHeight);
    }
    const table = ramps.map((r) => ({
      span: r.spanId,
      side: r.side,
      kind: r.kind,
      carriage: r.carriage,
      length: Math.round(r.length),
      gradient: Number(r.gradient.toFixed(3)),
      deck: Number(r.deckHeight.toFixed(2)),
      steepened: r.steepened,
      pieces: r.pieces,
    }));
    expect(table).toMatchSnapshot();
    renderer.dispose();
  }, 30_000);
});
