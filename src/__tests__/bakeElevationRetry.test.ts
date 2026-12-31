import { describe, expect, it, vi } from 'vitest';
import { fetchElevationBatch, retryWaitMs, RATE_LIMIT_WAIT_MS, reusablePublishedElevation } from '../../scripts/elevationRetry';

const ok = (elevation: unknown[]) => new Response(JSON.stringify({ elevation }), { status: 200 });

describe('bake elevation retry (Open-Meteo 429s left 65 bundles without hills)', () => {
  it('waits out a 429 and then reads the batch', async () => {
    const fetch = vi
      .fn<(url: string) => Promise<Response>>()
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(ok([12.5, null]));
    const pause = vi.fn(async () => {});
    expect(await fetchElevationBatch('u', { fetch, pause })).toEqual([12.5, null]);
    expect(pause).toHaveBeenCalledWith(RATE_LIMIT_WAIT_MS);
  });

  it('retries a dropped connection', async () => {
    const fetch = vi
      .fn<(url: string) => Promise<Response>>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(ok([3]));
    expect(await fetchElevationBatch('u', { fetch, pause: async () => {} })).toEqual([3]);
  });

  it('honours Retry-After', () => {
    expect(retryWaitMs(429, '7', 1)).toBe(7000);
    expect(retryWaitMs(429, null, 2)).toBe(2 * RATE_LIMIT_WAIT_MS);
    expect(retryWaitMs(503, null, 3)).toBe(15_000);
  });

  it('gives up after the last attempt, and at once on a 400', async () => {
    const always429 = vi.fn(async () => new Response('', { status: 429 }));
    const pause = vi.fn(async () => {});
    expect(await fetchElevationBatch('u', { fetch: always429, pause, attempts: 3 })).toBeNull();
    expect(always429).toHaveBeenCalledTimes(3);
    expect(pause).toHaveBeenCalledTimes(2);
    const bad = vi.fn(async () => new Response('', { status: 400 }));
    expect(await fetchElevationBatch('u', { fetch: bad, pause })).toBeNull();
    expect(bad).toHaveBeenCalledTimes(1);
  });
});

describe('published elevation stands in when Open-Meteo refuses (bake check 12-31: 429 on every attempt)', () => {
  const published = { coordinatesKey: '3:abc', elevation: [4, 5.5, null] };

  it('reuses the published profile for the same line', () => {
    expect(reusablePublishedElevation(published, '3:abc')).toEqual([4, 5.5, null]);
  });

  it('refuses a profile baked for another line', () => {
    expect(reusablePublishedElevation(published, '3:abd')).toBeNull();
  });

  it('refuses a profile with a point missing', () => {
    expect(reusablePublishedElevation({ coordinatesKey: '3:abc', elevation: [4, 5.5] }, '3:abc')).toBeNull();
  });

  it('refuses when nothing is published', () => {
    expect(reusablePublishedElevation(null, '3:abc')).toBeNull();
  });
});
