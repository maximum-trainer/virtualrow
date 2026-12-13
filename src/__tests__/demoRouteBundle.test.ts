import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fc from 'fast-check';
import {
  demoCoordinatesKey,
  deserializeLandscapeRecord,
  loadDemoRouteEnrichmentInputs,
  resetDemoRouteBundleCache,
  serializeLandscapeRecord,
} from '../lib/adapters/demoRouteBundle';
import type { LandscapeRecord } from '../lib/adapters/landscapeCache';

type Fetch = typeof fetch;

const okJson = (payload: unknown): Response =>
  ({ ok: true, status: 200, json: async () => payload }) as unknown as Response;

const notFound = (): Response => ({ ok: false, status: 404, json: async () => ({}) }) as unknown as Response;

const LINE = [
  { lat: 42.3528, lng: -71.1078 },
  { lat: 42.3525, lng: -71.1101 },
  { lat: 42.3524, lng: -71.1125 },
];
const KEY = demoCoordinatesKey(LINE);

const serve = (files: { water?: unknown; scenery?: unknown; elevation?: unknown }) =>
  vi.fn(async (url: RequestInfo | URL) => {
    const name = String(url);
    const pick = name.endsWith('charles-demo-osm-water.json')
      ? files.water
      : name.endsWith('charles-demo-osm-scenery.json')
        ? files.scenery
        : name.endsWith('charles-demo-elevation.json')
          ? files.elevation
          : undefined;
    if (pick === undefined) return notFound();
    return okJson(pick);
  });

const bundle = (key = KEY) => ({
  water: { coordinatesKey: key, bakedAt: '2026-12-10T00:00:00Z', elements: [{ type: 'way', id: 1, tags: { natural: 'water' } }] },
  scenery: { coordinatesKey: key, elements: [{ type: 'way', id: 2, tags: { building: 'yes' } }] },
  elevation: { coordinatesKey: key, elevation: [1.5, 2.0, null] },
});

describe('loadDemoRouteEnrichmentInputs (#1203)', () => {
  let originalFetch: Fetch | undefined;

  beforeEach(() => {
    resetDemoRouteBundleCache();
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    if (originalFetch) globalThis.fetch = originalFetch;
    resetDemoRouteBundleCache();
  });

  it('returns the bundled water / scenery / elevation baked for this line', async () => {
    const files = bundle();
    globalThis.fetch = serve(files) as unknown as Fetch;

    const inputs = await loadDemoRouteEnrichmentInputs(LINE);

    expect(inputs?.water).toEqual(files.water.elements);
    expect(inputs?.scenery).toEqual(files.scenery.elements);
    expect(inputs?.elevation).toEqual(files.elevation.elevation);
    expect(inputs?.bakedAt).toBe('2026-12-10T00:00:00Z');
  });

  it('ignores a bundle baked for another line', async () => {
    globalThis.fetch = serve(bundle('3:deadbeef')) as unknown as Fetch;
    expect(await loadDemoRouteEnrichmentInputs(LINE)).toBeNull();
  });

  it('ignores elevations that do not match the line point for point', async () => {
    const files = bundle();
    globalThis.fetch = serve({ ...files, elevation: { coordinatesKey: KEY, elevation: [1, 2] } }) as unknown as Fetch;
    expect(await loadDemoRouteEnrichmentInputs(LINE)).toBeNull();
  });

  it('returns null when any bundled file is missing', async () => {
    const { water, scenery } = bundle();
    globalThis.fetch = serve({ water, scenery }) as unknown as Fetch;
    expect(await loadDemoRouteEnrichmentInputs(LINE)).toBeNull();
  });

  it('fetches the three files at most once per page for one line', async () => {
    const fetchMock = serve(bundle());
    globalThis.fetch = fetchMock as unknown as Fetch;

    await loadDemoRouteEnrichmentInputs(LINE);
    await loadDemoRouteEnrichmentInputs(LINE);
    await loadDemoRouteEnrichmentInputs(LINE);

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('returns null when fetch itself rejects (offline, no response)', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('offline');
    }) as unknown as Fetch;

    expect(await loadDemoRouteEnrichmentInputs(LINE)).toBeNull();
  });
});

describe('demoCoordinatesKey (#1203)', () => {
  it('is the same for the same line and differs when any point moves', () => {
    expect(demoCoordinatesKey(LINE)).toBe(demoCoordinatesKey(LINE.map((c) => ({ ...c }))));
    expect(demoCoordinatesKey(LINE)).not.toBe(demoCoordinatesKey([LINE[0]!, LINE[1]!, { lat: 42.3524, lng: -71.1126 }]));
    expect(demoCoordinatesKey(LINE)).not.toBe(demoCoordinatesKey(LINE.slice(0, 2)));
  });
});

describe('landscape record (de)serialisation (#1203)', () => {
  it('round-trips through JSON, unfetched heights included', () => {
    const height = fc.oneof(fc.float({ noNaN: true, noDefaultInfinity: true }).filter((v) => !Object.is(v, -0)), fc.constant(Number.NaN));
    fc.assert(
      fc.property(fc.array(height, { maxLength: 40 }), fc.array(height, { maxLength: 40 }), (heights, water) => {
        const record = {
          key: 'k',
          savedAt: 1,
          elevation: {
            spacingM: 90,
            lat0Index: 3,
            lng0Index: -4,
            heights: Float32Array.from(heights),
            water: Float32Array.from(water),
          },
        } as unknown as LandscapeRecord;
        const back = deserializeLandscapeRecord(JSON.parse(JSON.stringify(serializeLandscapeRecord(record))));
        expect(Array.from(back.elevation!.heights)).toEqual(Array.from(record.elevation!.heights));
        expect(Array.from(back.elevation!.water)).toEqual(Array.from(record.elevation!.water));
        expect(back.key).toBe('k');
      }),
    );
  });

  it('keeps a record without an elevation grid as it is', () => {
    const record = { key: 'k', savedAt: 2, landCover: [] } as unknown as LandscapeRecord;
    expect(deserializeLandscapeRecord(JSON.parse(JSON.stringify(serializeLandscapeRecord(record))))).toEqual(record);
  });
});
