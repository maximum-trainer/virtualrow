import { afterEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { keepLandedLandscape, publishLandscapeTelemetry, reoriginLandscape, type Landscape } from '../lib/adapters/landscapeService';
import { latLngToMeters } from '../lib/utils/geoUtils';

/**
 * A catalogue course's landscape comes from its bundle, baked for the line
 * the course was imported with. When its waterway walk then traces a new line
 * (108 points to 191 on course 1), the landscape is asked for again; offline,
 * or when the live services fail, that answer has nothing, and it replaced the
 * bundle's terrain, land cover and skyline for the rest of the row (gfx lab,
 * 2026-12-21). The new line starts ~10 m from the old one, so the landscape
 * kept has to move to the new origin.
 */
const A = { lat: 42.246877771309826, lng: -71.74603520817236 };
const B = { lat: 42.24688576657766, lng: -71.74591789333975 };

const unavailable = { source: 'unavailable' as const, ms: 0, count: 0, data: null };
const empty = (origin: typeof A): Landscape => ({ origin, key: 'k2', elevation: unavailable, landCover: unavailable, built: unavailable });
const landed = (origin: typeof A): Landscape => ({
  origin,
  key: 'k1',
  elevation: {
    source: 'bundle',
    ms: 0,
    count: 4,
    data: { originX: -100, originZ: 100, stepX: 50, stepZ: -50, spacingM: 50, cols: 2, rows: 2, heights: new Float32Array([1, 2, 3, 4]), complete: true },
  },
  landCover: { source: 'bundle', ms: 0, count: 1, data: [{ kind: 'wood', shape: 'polygon', points: [[0, 0], [10, 0], [10, 10], [0, 0]] }] },
  built: {
    source: 'bundle',
    ms: 0,
    count: 3,
    data: {
      footprints: [{ kind: 'house', points: [[0, 0], [5, 0], [5, 5], [0, 0]] }],
      places: [{ kind: 'city', x: 0, z: 0 }],
      landmarks: [{ kind: 'tower', x: 0, z: 0 }],
    },
  },
});
/** Where `from` lies in a scene whose origin is `to` (scene z runs south). */
const at = (from: typeof A, to: typeof A): [number, number] => {
  const m = latLngToMeters(from.lat, from.lng, to.lat, to.lng);
  return [m.x, -m.y];
};

describe('reoriginLandscape', () => {
  it('moves every layer to where the same ground lies from the new origin', () => {
    const [dx, dz] = at(A, B);
    expect(Math.hypot(dx, dz)).toBeGreaterThan(5);
    const moved = reoriginLandscape(landed(A), B);
    expect(moved.origin).toEqual(B);
    expect(moved.elevation.data?.originX).toBeCloseTo(-100 + dx, 9);
    expect(moved.elevation.data?.originZ).toBeCloseTo(100 + dz, 9);
    expect(moved.elevation.data?.heights).toEqual(new Float32Array([1, 2, 3, 4]));
    expect(moved.landCover.data?.[0]?.points[1]).toEqual([10 + dx, dz]);
    expect(moved.built.data?.footprints[0]?.points[2]).toEqual([5 + dx, 5 + dz]);
    expect(moved.built.data?.places[0]).toMatchObject({ x: dx, z: dz });
    expect(moved.built.data?.landmarks[0]).toMatchObject({ x: dx, z: dz });
  });

  // The local projection is not exactly reversible: the error grows with the
  // square of the move (0.01 mm at 14 m, 13 cm at 1.4 km). A traced line
  // moves its start by metres to tens of metres, so: up to ~70 m, to 1 mm.
  it('is undone by moving back, and changes nothing at the same origin', () => {
    fc.assert(
      fc.property(fc.double({ min: -0.0005, max: 0.0005, noNaN: true }), fc.double({ min: -0.0005, max: 0.0005, noNaN: true }), (dLat, dLng) => {
        const to = { lat: A.lat + dLat, lng: A.lng + dLng };
        const back = reoriginLandscape(reoriginLandscape(landed(A), to), A);
        const p = back.built.data!.footprints[0]!.points[1]!;
        const same = reoriginLandscape(landed(A), A).landCover.data![0]!.points[1]!;
        return Math.abs(p[0] - 5) < 1e-3 && Math.abs(p[1]) < 1e-3 && same[0] === 10 && same[1] === 0;
      }),
    );
  });
});

describe('keepLandedLandscape', () => {
  it('takes the new landscape when it has any layer', () => {
    const next = landed(B);
    expect(keepLandedLandscape(landed(A), next)).toBe(next);
    expect(keepLandedLandscape(undefined, empty(B))).toEqual(empty(B));
  });

  it('keeps the landed one, moved to the new line, when the new load got nothing', () => {
    const kept = keepLandedLandscape(landed(A), empty(B));
    expect(kept.origin).toEqual(B);
    expect(kept.built.source).toBe('bundle');
    expect(kept.built.data?.places[0]).toMatchObject({ x: at(A, B)[0], z: at(A, B)[1] });
  });

  it('takes the new one when there was nothing to keep', () => {
    const next = empty(B);
    expect(keepLandedLandscape(empty(A), next)).toBe(next);
  });
});

describe('publishLandscapeTelemetry', () => {
  // The service reports every load it answers, so the empty second answer
  // overwrote the report while the bundle's landscape was kept and drawn:
  // the lab read 'unavailable' on courses 1, 13, 61, 171 and 179.
  it('reports the landscape kept, layer by layer', () => {
    publishLandscapeTelemetry(empty(B));
    publishLandscapeTelemetry(keepLandedLandscape(landed(A), empty(B)));
    expect((window as unknown as { __ROWER3D_LANDSCAPE?: unknown }).__ROWER3D_LANDSCAPE).toEqual({
      elevation: { source: 'bundle', ms: 0, count: 4 },
      landCover: { source: 'bundle', ms: 0, count: 1 },
      built: { source: 'bundle', ms: 0, count: landed(A).built.count },
    });
  });

  // #1047 — a diagnostic global: it ships in local, dev and test builds only.
  describe('in a production build', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
      delete (window as unknown as { __ROWER3D_LANDSCAPE?: unknown }).__ROWER3D_LANDSCAPE;
    });
    it('publishes nothing', async () => {
      delete (window as unknown as { __ROWER3D_LANDSCAPE?: unknown }).__ROWER3D_LANDSCAPE;
      vi.resetModules();
      vi.stubEnv('VITE_DEPLOY_ENV', 'production');
      const prod = await import('../lib/adapters/landscapeService');
      prod.publishLandscapeTelemetry(landed(A));
      expect('__ROWER3D_LANDSCAPE' in window).toBe(false);
    });
  });
});
