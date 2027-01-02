import { describe, expect, it, vi } from 'vitest';
import { Effect, Either } from 'effect';
import { fetchLandscapeIndex, landscapeIndexUrl, readLandscapeIndex } from '../lib/adapters/landscapeBundleIndex';

const INDEX = {
  schemaVersion: 1,
  courses: {
    '1': { bakedAt: '2026-12-12T13:40:20.674Z', waterway: true, landscape: true, elevation: true },
    '53': { waterway: false, landscape: true, elevation: false },
    bad: 'not a row',
  },
};

describe('landscape bundle index (scenery status)', () => {
  it('reads each course row and skips rows that are not objects', () => {
    const entries = readLandscapeIndex(INDEX);
    expect(entries.get('1')).toEqual({ waterway: true, landscape: true, elevation: true });
    expect(entries.get('53')).toEqual({ waterway: false, landscape: true, elevation: false });
    expect(entries.has('bad')).toBe(false);
  });

  it('reads nothing from a body that is not an index', () => {
    expect(readLandscapeIndex(null).size).toBe(0);
    expect(readLandscapeIndex({ courses: [] }).size).toBe(0);
  });

  it('lives beside the bundles', () => {
    expect(landscapeIndexUrl('/virtualrow/app/')).toBe('/virtualrow-data/landscape/v1/index.json');
  });

  it('fetches and parses the index', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(INDEX), { status: 200 }));
    const result = await Effect.runPromise(Effect.either(fetchLandscapeIndex({ url: '/x/index.json', fetch: fetchImpl })));
    expect(fetchImpl).toHaveBeenCalledWith('/x/index.json');
    expect(Either.isRight(result) && result.right.size).toBe(2);
  });

  it('fails tagged on a 404 and on a network error', async () => {
    const notFound = await Effect.runPromise(
      Effect.either(fetchLandscapeIndex({ url: '/x', fetch: async () => new Response('', { status: 404 }) })),
    );
    expect(Either.isLeft(notFound) && notFound.left._tag).toBe('LandscapeIndexUnavailable');
    const offline = await Effect.runPromise(
      Effect.either(
        fetchLandscapeIndex({
          url: '/x',
          fetch: async () => {
            throw new TypeError('fetch failed');
          },
        }),
      ),
    );
    expect(Either.isLeft(offline) && offline.left.message).toBe('fetch failed');
  });
});
