// #727 VP-09 acceptance: what the scenery costs stays flat along the route.
// Culling by cell (FR1/FR2) keeps the drawn and shadow-cast triangles to
// what is near the boat; unloading what is behind (FR3) keeps the resident
// mesh memory from growing with the distance rowed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
    scenery: { unloaded: number; registered: number };
    renderStats: { shadowTriangles: number; triangles: number; residentMeshes: number; residentMeshBytes: number };
  };
  dispose(): void;
};

const originalFetch = globalThis.fetch;
// The governor reads the frame clock: on a loaded runner it shed a shadow
// cascade for a few frames, and the cascade's full redraw on its return made
// one stop's shadow cost spike past the bound (dev, 2026-12-27). A fixed 60 fps
// clock, advanced only by a frame, keeps every stop's cost on the same path.
let clock = 0;
beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  installGPUStub(makeMockGPU(makeMockAdapter()));
  resetWebGPUHealth();
  // Serve the kit GLBs from public/, so the scenery really registers.
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    const path = resolve(process.cwd(), 'public', url.replace(/^.*?\/assets\//, 'assets/').split('?')[0]!);
    return existsSync(path) && /\/assets\//.test(url) ? new Response(readFileSync(path)) : new Response(null, { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  vi.restoreAllMocks();
  globalThis.fetch = originalFetch;
  installGPUStub(undefined);
  releaseTelemetry();
});

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

/**
 * One redraw of a cached cascade's scenery, which a stop may fall on (71k at
 * 250 m). The boats' full models used to hide it: they cast 281k at the median
 * stop, and 309k at the worst; with `boat-lod` it is 31k and 100k.
 */
const SCENERY_REDRAW_TRIANGLES = 75_000;

describe('flat scenery cost along Charles (#727)', () => {
  it('shadow triangles stay near the median and resident meshes do not grow with distance', async () => {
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
    const total = routeTotalDistanceMeters(demoRouteCoordinates);
    let distance = 0;
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'high',
      route: toEngineRoute(demoRoute, null, 'high'),
      routeId: DEMO_ROUTE_ID,
      getFrame: () => ({
        paceSPer500: 120,
        distanceMeters: distance,
        cadence: 24,
        isPlaying: true,
        holdBoat: false,
        finished: false,
        intensityFactor: 1,
        elapsedSeconds: distance / 4,
        ghost: null,
      }),
    })) as unknown as Harness;
    expect(renderer).not.toBeNull();

    // Let each stop's model loads settle before reading the stats. Sixteen
    // frames (eight until the #725 FR8 density floor added models to stream
    // in, one registered a frame), a whole number of the far cascades'
    // 4-frame cycle (#727 FR2),
    // so every stop is read at the same point in it: the shadow cost of one
    // frame swings with which cascades it redraws.
    // Then on, in whole cycles, until no model registers or unloads for two
    // cycles running: under a loaded full suite sixteen frames sometimes
    // left a stop's loads unsettled, and the peak stop moved run to run.
    const counts = () => `${renderer._telemetry.scenery.registered}/${renderer._telemetry.scenery.unloaded}`;
    const settle = async () => {
      const cycle = async () => {
        for (let i = 0; i < 4; i += 1) {
          clock += 1000 / 60;
          renderer._frameOnce();
          await new Promise((r) => setTimeout(r, 0));
        }
      };
      for (let i = 0; i < 4; i += 1) await cycle();
      let stable = 0;
      for (let guard = 0; stable < 2 && guard < 40; guard += 1) {
        const before = counts();
        await cycle();
        stable = counts() === before ? stable + 1 : 0;
      }
    };
    const shadows: number[] = [];
    const drawn: number[] = [];
    const resident: { at: number; bytes: number }[] = [];
    for (distance = 0; distance <= total; distance += 250) {
      await settle();
      // One whole cascade cycle, read frame by frame: a single frame now and
      // then redraws an extra cascade (626076 against a steady 411692 at
      // 3000 m), wherever in the cycle. The stop's cost is the cycle's median.
      const cycleShadows: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        clock += 1000 / 60;
        renderer._frameOnce();
        await new Promise((r) => setTimeout(r, 0));
        cycleShadows.push(renderer._telemetry.renderStats.shadowTriangles);
      }
      const s = renderer._telemetry.renderStats;
      shadows.push(median(cycleShadows));
      drawn.push(s.triangles);
      resident.push({ at: distance, bytes: s.residentMeshBytes });
    }
    expect(median(shadows)).toBeGreaterThan(0);
    expect(Math.max(...shadows), `shadow triangles every 250 m: ${shadows.join(', ')}`).toBeLessThanOrEqual(
      1.5 * median(shadows) + SCENERY_REDRAW_TRIANGLES,
    );
    // #725 FR7 — denser stations still fit the tier's triangle budget.
    expect(Math.max(...drawn), `triangles every 250 m: ${drawn.join(', ')}`).toBeLessThanOrEqual(
      RENDER_BUDGET.high.triangles,
    );
    // Measured from once the first look-ahead window (at least 600 m, #726
    // FR2) has loaded: with stations every 35 m (#725 FR1) the route's
    // models are still arriving at 500 m.
    const early = resident.find((r) => r.at >= 1000)!;
    const late = resident[resident.length - 1];
    expect(early.bytes).toBeGreaterThan(0);
    expect(late!.bytes, `resident bytes: ${resident.map((r) => `${r.at} m ${r.bytes}`).join(', ')}`).toBeLessThanOrEqual(
      1.25 * early.bytes,
    );
    expect(renderer._telemetry.scenery.unloaded).toBeGreaterThan(0);
    renderer.dispose();
  }, 120_000);
});
