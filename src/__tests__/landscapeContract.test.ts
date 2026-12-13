// @vitest-environment node
// Node, not jsdom: jsdom's AbortSignal is not one undici's fetch accepts, so
// under jsdom every live request throws before it leaves the machine.
import { describe, expect, it } from 'vitest';
import { LandscapeService } from '../lib/adapters/landscapeService';
import { LANDSCAPE_GRID_MIN_SPACING_M } from '../lib/adapters/landscapeArea';
import heerenveen from './fixtures/landscape/277.json';
import { expectLandscapePortContract } from './helpers/landscapePortContract';

/**
 * #762 TDD step 3 — one live call per landscape source (Open-Meteo GLO-90,
 * Overpass), asserting the shape we read and nothing about the content.
 *
 * Network-dependent, so opt-in like the mirror contract: run with
 * `npm run test:contract:landscape`. The cloud sandbox cannot reach either
 * host; run it from a desktop or an Actions runner.
 */
const enabled = process.env['LANDSCAPE_CONTRACT_CHECK'] === '1';

/**
 * Overpass answers 406 to Node's anonymous default user agent; a browser
 * always sends its own. Name the client the way a browser would identify itself.
 */
const namedFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), 'User-Agent': 'virtualrow-landscape-contract/1.0' } });

describe.skipIf(!enabled)('landscape sources contract (live network)', () => {
  const route = (heerenveen as { route: { lat: number; lng: number }[] }).route;

  it('loads every layer from the network in the shape the scene reads', async () => {
    // A generous layer budget: this checks the sources' shape, not the 45 s
    // in-app budget, and Open-Meteo answers a 429 with a Retry-After.
    const landscape = await new LandscapeService({ cache: null, publish: false, layerBudgetMs: 5 * 60_000, fetchImpl: namedFetch }).load(route);

    expect(landscape.elevation.source).toBe('network');
    const grid = landscape.elevation.data!;
    expect(grid.heights).toBeInstanceOf(Float32Array);
    expect(grid.heights.length).toBe(grid.cols * grid.rows);
    expect(grid.spacingM).toBeGreaterThanOrEqual(LANDSCAPE_GRID_MIN_SPACING_M);
    expect(Array.from(grid.heights).some(Number.isFinite)).toBe(true);

    expect(landscape.landCover.source).toBe('network');
    for (const f of landscape.landCover.data!) {
      expect(['polygon', 'line']).toContain(f.shape);
      expect(f.points.every(([x, z]) => Number.isFinite(x) && Number.isFinite(z))).toBe(true);
    }

    expect(landscape.built.source).toBe('network');
    const built = landscape.built.data!;
    expect(Array.isArray(built.footprints)).toBe(true);
    expect(Array.isArray(built.places)).toBe(true);
    expect(Array.isArray(built.landmarks)).toBe(true);

    // #762 AC-R1: the live sources keep the same port contract as every other backend.
    expectLandscapePortContract(landscape, route);
  }, 6 * 60_000);
});
