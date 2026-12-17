// #438 Phase 4 (FR6, AC5, AC6): the counts client parses the endpoint,
// surfaces network failures as tagged errors, and rejects malformed rows.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Effect, Either } from 'effect';
import {
  PresenceCountsService,
  PRESENCE_COUNTS_PATH,
} from '../lib/adapters/presenceCountsService';

const BASE = 'https://virtualrow-api.example.test';

async function run<A, E>(effect: Effect.Effect<A, E>) {
  return Effect.runPromise(Effect.either(effect));
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('PresenceCountsService', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('#1423 (RR-25) FR3: reads { serverNowMs, rows }', async () => {
    fetchMock.mockResolvedValue(jsonRes({ serverNowMs: 9_000, rows: [{ routeId: 'demo', count: 1, updatedAtMs: 8_000 }] }));
    const svc = new PresenceCountsService({ baseUrl: BASE, fetch: fetchMock });
    const outcome = await run(svc.fetchCounts());
    expect(outcome).toEqual(Either.right({ serverNowMs: 9_000, rows: [{ routeId: 'demo', count: 1, updatedAtMs: 8_000 }] }));
  });

  it('still reads the old bare array for one release (serverNowMs null)', async () => {
    fetchMock.mockResolvedValue(
      jsonRes([
        { routeId: 'demo', count: 3, updatedAtMs: 1000 },
        { routeId: 'quinsig', count: 0, updatedAtMs: 1500 },
      ]),
    );
    const svc = new PresenceCountsService({ baseUrl: BASE, fetch: fetchMock });
    const outcome = await run(svc.fetchCounts());
    expect(Either.isRight(outcome)).toBe(true);
    if (Either.isRight(outcome)) {
      expect(outcome.right).toEqual({
        serverNowMs: null,
        rows: [
          { routeId: 'demo', count: 3, updatedAtMs: 1000 },
          { routeId: 'quinsig', count: 0, updatedAtMs: 1500 },
        ],
      });
    }
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}${PRESENCE_COUNTS_PATH}`);
  });

  it('accepts an empty array (no rooms have any rowers)', async () => {
    fetchMock.mockResolvedValue(jsonRes([]));
    const svc = new PresenceCountsService({ baseUrl: BASE, fetch: fetchMock });
    const outcome = await run(svc.fetchCounts());
    expect(outcome).toEqual(Either.right({ serverNowMs: null, rows: [] }));
  });

  it('surfaces a non-2xx response as PresenceCountsUnreachable', async () => {
    fetchMock.mockResolvedValue(new Response('boom', { status: 503 }));
    const svc = new PresenceCountsService({ baseUrl: BASE, fetch: fetchMock });
    const outcome = await run(svc.fetchCounts());
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome)) expect(outcome.left._tag).toBe('PresenceCountsUnreachable');
  });

  it('surfaces a thrown fetch as PresenceCountsUnreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const svc = new PresenceCountsService({ baseUrl: BASE, fetch: fetchMock });
    const outcome = await run(svc.fetchCounts());
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome)) expect(outcome.left._tag).toBe('PresenceCountsUnreachable');
  });

  it('rejects a body that is neither shape as PresenceCountsMalformed', async () => {
    fetchMock.mockResolvedValue(jsonRes({ not: 'an array' }));
    const svc = new PresenceCountsService({ baseUrl: BASE, fetch: fetchMock });
    const outcome = await run(svc.fetchCounts());
    if (Either.isLeft(outcome)) expect(outcome.left._tag).toBe('PresenceCountsMalformed');
    else throw new Error('expected failure');
  });

  it('rejects a row with a negative count', async () => {
    fetchMock.mockResolvedValue(jsonRes([{ routeId: 'r', count: -1, updatedAtMs: 1 }]));
    const svc = new PresenceCountsService({ baseUrl: BASE, fetch: fetchMock });
    const outcome = await run(svc.fetchCounts());
    if (Either.isLeft(outcome)) expect(outcome.left._tag).toBe('PresenceCountsMalformed');
    else throw new Error('expected failure');
  });

  it('rejects a row missing routeId', async () => {
    fetchMock.mockResolvedValue(jsonRes([{ count: 2, updatedAtMs: 1 }]));
    const svc = new PresenceCountsService({ baseUrl: BASE, fetch: fetchMock });
    const outcome = await run(svc.fetchCounts());
    if (Either.isLeft(outcome)) expect(outcome.left._tag).toBe('PresenceCountsMalformed');
    else throw new Error('expected failure');
  });

  it('trims a trailing slash from the base URL', async () => {
    fetchMock.mockResolvedValue(jsonRes([]));
    const svc = new PresenceCountsService({ baseUrl: `${BASE}/`, fetch: fetchMock });
    await run(svc.fetchCounts());
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}${PRESENCE_COUNTS_PATH}`);
  });
});
