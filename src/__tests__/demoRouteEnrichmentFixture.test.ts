import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  loadDemoRouteEnrichmentInputs,
  resetDemoRouteEnrichmentInputsCache,
} from '../lib/adapters/demoRouteEnrichmentFixture';

type Fetch = typeof fetch;

const okJson = (payload: unknown): Response =>
  ({
    ok: true,
    status: 200,
    json: async () => payload,
  } as unknown as Response);

const notFound = (): Response =>
  ({
    ok: false,
    status: 404,
    json: async () => ({}),
  } as unknown as Response);

describe('loadDemoRouteEnrichmentInputs (#1203)', () => {
  let originalFetch: Fetch | undefined;

  beforeEach(() => {
    resetDemoRouteEnrichmentInputsCache();
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    if (originalFetch) globalThis.fetch = originalFetch;
    resetDemoRouteEnrichmentInputsCache();
  });

  it('returns the bundled water / scenery / elevation tuple when every file is present', async () => {
    const water = [{ type: 'way', id: 1, tags: { natural: 'water' } }];
    const scenery = [{ type: 'way', id: 2, tags: { building: 'yes' } }];
    const elevation = [1.5, 2.0, null];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const key = String(url);
      if (key.endsWith('charles-demo-osm-water.json')) {
        return okJson({ elements: water, bakedAt: '2026-12-10T00:00:00Z' });
      }
      if (key.endsWith('charles-demo-osm-scenery.json')) return okJson({ elements: scenery });
      if (key.endsWith('charles-demo-elevation.json')) return okJson({ elevation });
      throw new Error(`unexpected fetch: ${key}`);
    }) as unknown as Fetch;

    const inputs = await loadDemoRouteEnrichmentInputs();

    expect(inputs).not.toBeNull();
    expect(inputs?.water).toEqual(water);
    expect(inputs?.scenery).toEqual(scenery);
    expect(inputs?.elevation).toEqual(elevation);
    expect(inputs?.bakedAt).toBe('2026-12-10T00:00:00Z');
  });

  it('returns null when any bundled file is missing', async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const key = String(url);
      if (key.endsWith('charles-demo-elevation.json')) return notFound();
      if (key.endsWith('charles-demo-osm-water.json')) return okJson({ elements: [] });
      if (key.endsWith('charles-demo-osm-scenery.json')) return okJson({ elements: [] });
      throw new Error(`unexpected fetch: ${key}`);
    }) as unknown as Fetch;

    expect(await loadDemoRouteEnrichmentInputs()).toBeNull();
  });

  it('caches the result so the three JSONs are fetched at most once per page load', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const key = String(url);
      if (key.endsWith('charles-demo-osm-water.json')) return okJson({ elements: [] });
      if (key.endsWith('charles-demo-osm-scenery.json')) return okJson({ elements: [] });
      if (key.endsWith('charles-demo-elevation.json')) return okJson({ elevation: [] });
      throw new Error(`unexpected fetch: ${key}`);
    });
    globalThis.fetch = fetchMock as unknown as Fetch;

    await loadDemoRouteEnrichmentInputs();
    await loadDemoRouteEnrichmentInputs();
    await loadDemoRouteEnrichmentInputs();

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('returns null when fetch itself rejects (offline, no response)', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('offline');
    }) as unknown as Fetch;

    expect(await loadDemoRouteEnrichmentInputs()).toBeNull();
  });
});
