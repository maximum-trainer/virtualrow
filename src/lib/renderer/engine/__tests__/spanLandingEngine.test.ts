// Every bridge the engine draws has land at both ends, and its ramps are
// planned on the same fit: `placeCourse` (coursePlacement.ts) and
// `planCourseRamps` (courseRamps.ts) both land each span against the water
// drawn for every leg. The course is the out-and-back canal whose return leg
// runs over one bank, like the Aarkanaal (rownative 140).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { attach } from '../attach';
import { resetWebGPUHealth } from '../health';
import { installGPUStub, makeMockAdapter, makeMockCanvas, makeMockGPU } from '../../__tests__/_mockWebGPU';
import { releaseTelemetry, type Rower3DRamp } from '../telemetry';
import { spanDeckEnds } from '../../../scenery/spanLanding';
import { drawnWaterOver, layOut, route } from '../../../../__tests__/fixtures/outAndBackBridges';

type Drawn = { id: string; x: number; z: number; rotationY: number; scale: number };

describe('coursePlacement and courseRamps land every span', () => {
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

  it('draws each bridge with dry deck ends and a ramp on each bank of that same bridge', async () => {
    const engineRoute = await layOut('medium');
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'medium',
      route: engineRoute,
      routeId: route.id,
    })) as unknown as { _frameOnce: () => void; dispose(): void; _telemetry: { route: { spans?: Drawn[]; ramps?: Rower3DRamp[] } } };
    renderer._frameOnce();
    const { spans = [], ramps = [] } = renderer._telemetry.route;
    expect(spans.length).toBe(2);
    for (const span of spans) {
      const ends = spanDeckEnds({ id: span.id, position: [span.x, 0, span.z], rotationY: span.rotationY, scale: span.scale });
      expect(ends).not.toBeNull();
      for (const [x, z] of ends!) expect({ span: span.id, water: drawnWaterOver(engineRoute, x, z) }).toEqual({ span: span.id, water: [] });
    }
    expect(ramps).toHaveLength(spans.length * 2);
    expect(ramps.map((r) => r.spanId).sort()).toEqual(spans.flatMap((s) => [s.id, s.id]).sort());
    // Each deck end has room on land for its ramp: none is cut back to an abutment.
    expect(ramps.filter((r) => r.kind === 'abutment-only')).toEqual([]);
    renderer.dispose();
  }, 60_000);
});
