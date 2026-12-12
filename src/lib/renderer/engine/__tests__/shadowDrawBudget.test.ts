// #1187 FR2/FR3 acceptance: with the static shadow cache, a medium frame at
// the Charles start draws at most 250 shadow draws and 800 draws in all
// (laptop and mock harness before it: ~1,090 shadow draws at medium).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { toEngineRoute } from '../../../ui/sceneryRoute';
import { demoRouteCoordinates } from '../../../../data/demoRouteCoordinates';
import { DEMO_ROUTE_ID } from '../../../../data/demoRouteCoordinates';
import { routeTotalDistanceMeters } from '../../../utils/geoUtils';
import type { WaterRoute } from '../../../types';
import { attach } from '../attach';
import { resetWebGPUHealth } from '../health';
import { installGPUStub, makeMockAdapter, makeMockCanvas, makeMockGPU } from '../../__tests__/_mockWebGPU';
import { releaseTelemetry } from '../telemetry';
import { RENDER_BUDGET } from '../../renderBudget';

type Harness = {
  _frameOnce: () => void;
  _telemetry: {
    renderStats: { drawCalls: number; shadowDraws: number };
    shadows: { staticCascadesDrawn?: number };
  };
  dispose(): void;
};

const originalFetch = globalThis.fetch;
beforeEach(() => {
  installGPUStub(makeMockGPU(makeMockAdapter()));
  resetWebGPUHealth();
  // Serve the kit GLBs from public/, so the scenery really registers.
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


describe('shadow draws are budgeted at the Charles start (#1187)', () => {
  it('Scenario: tier medium at the start draws at most 250 shadow draws and 800 in all', async () => {
    const demoRoute: WaterRoute = {
      id: DEMO_ROUTE_ID,
      name: 'Charles River - DeWolfe to Soldiers Field Rev F',
      description: '',
      distance: routeTotalDistanceMeters(demoRouteCoordinates) / 1000,
      difficulty: 'easy',
      location: 'Charles River, Boston, MA',
      coordinates: demoRouteCoordinates,
      elevationGain: 0,
      estimatedTime: 0,
      tags: [],
      createdAt: new Date('2026-01-01'),
    };
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'medium',
      route: toEngineRoute(demoRoute, null, 'medium'),
      routeId: DEMO_ROUTE_ID,
      getFrame: () => ({
        paceSPer500: 120,
        distanceMeters: 0,
        cadence: 0,
        isPlaying: false,
        holdBoat: true,
        finished: false,
        intensityFactor: 1,
        elapsedSeconds: 0,
        ghost: null,
      }),
    })) as unknown as Harness;
    expect(renderer).not.toBeNull();
    // Let the start's models stream in and register (one a frame).
    for (let i = 0; i < 48; i += 1) {
      renderer._frameOnce();
      await new Promise((r) => setTimeout(r, 0));
    }
    const shadowDraws: number[] = [];
    const drawCalls: number[] = [];
    let staticFrames = 0;
    for (let i = 0; i < 16; i += 1) {
      renderer._frameOnce();
      shadowDraws.push(renderer._telemetry.renderStats.shadowDraws);
      drawCalls.push(renderer._telemetry.renderStats.drawCalls);
      if ((renderer._telemetry.shadows.staticCascadesDrawn ?? 0) > 0) staticFrames += 1;
    }
    expect(staticFrames, 'static casters redrawn with the boat held').toBe(0);
    expect(Math.max(...shadowDraws), `shadow draws: ${shadowDraws.join(', ')}`).toBeLessThanOrEqual(
      RENDER_BUDGET.medium.shadowDrawCalls,
    );
    expect(Math.max(...drawCalls), `draw calls: ${drawCalls.join(', ')}`).toBeLessThanOrEqual(RENDER_BUDGET.medium.drawCalls);
    renderer.dispose();
  }, 120_000);
});
