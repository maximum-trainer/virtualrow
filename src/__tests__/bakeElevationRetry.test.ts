import { describe, expect, it, vi } from 'vitest';
import { fetchElevationBatch, retryWaitMs, RATE_LIMIT_WAIT_MS } from '../../scripts/elevationRetry';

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
