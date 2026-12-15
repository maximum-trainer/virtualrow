// #438 Phase 4b (FR6, AC5, AC6): the Routes-screen polling store.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { Effect } from 'effect';
import {
  PresenceCountsStore,
  POLL_INTERVAL_MS,
  STALE_THRESHOLD_MS,
} from '../lib/ui/presenceCountsStore.svelte';
import {
  PresenceCountsUnreachable,
  type PresenceCountsError,
} from '../lib/adapters/presenceCountsService';
import type { PresenceCountsPort } from '../lib/ports';

function portEmitting(rows: Array<{ routeId: string; count: number; updatedAtMs: number }>): PresenceCountsPort {
  return {
    fetchCounts: () => Effect.succeed({ serverNowMs: null, rows }),
  };
}

function portFailing(): PresenceCountsPort {
  return {
    fetchCounts: () =>
      Effect.fail<PresenceCountsError>(new PresenceCountsUnreachable({ message: 'down' })),
  };
}

describe('PresenceCountsStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts idle, fetches immediately on bind, exposes counts', async () => {
    const port = portEmitting([{ routeId: 'demo', count: 3, updatedAtMs: 1000 }]);
    const store = new PresenceCountsStore({ port, now: () => 1500 });
    expect(store.status.kind).toBe('idle');
    store.bind();
    await vi.runOnlyPendingTimersAsync();
    flushSync();
    expect(store.status.kind).toBe('ok');
    const entry = store.countFor('demo');
    expect(entry).toEqual({
      routeId: 'demo',
      count: 3,
      updatedAtMs: 1000,
      status: 'fresh',
    });
  });

  it('marks a row older than STALE_THRESHOLD_MS as stale (AC6 "no data" vs "0")', async () => {
    const port = portEmitting([{ routeId: 'demo', count: 0, updatedAtMs: 1000 }]);
    const store = new PresenceCountsStore({ port, now: () => 1000 + STALE_THRESHOLD_MS + 1 });
    store.bind();
    await vi.runOnlyPendingTimersAsync();
    flushSync();
    const entry = store.countFor('demo');
    expect(entry?.count).toBe(0);
    expect(entry?.status).toBe('stale');
  });

  it('#1423 (RR-25) FR3: judges a row\'s age on the server clock, not the browser\'s', async () => {
    const rows = [{ routeId: 'demo', count: 2, updatedAtMs: 1_000 }];
    // The browser runs 5 minutes fast: on its own clock the row would be stale.
    const fast = new PresenceCountsStore({
      port: { fetchCounts: () => Effect.succeed({ serverNowMs: 6_000, rows }) },
      now: () => 6_000 + 300_000,
    });
    fast.bind();
    await vi.runOnlyPendingTimersAsync();
    flushSync();
    expect(fast.countFor('demo')?.status).toBe('fresh');
    fast.release();
    // And a row truly old on the server's clock is stale, whatever the browser says.
    const slow = new PresenceCountsStore({
      port: { fetchCounts: () => Effect.succeed({ serverNowMs: 1_000 + STALE_THRESHOLD_MS + 1, rows }) },
      now: () => 1_000,
    });
    slow.bind();
    await vi.runOnlyPendingTimersAsync();
    flushSync();
    expect(slow.countFor('demo')?.status).toBe('stale');
    slow.release();
  });

  it('a legitimate zero on a fresh row stays fresh (not "no data")', async () => {
    const port = portEmitting([{ routeId: 'quinsig', count: 0, updatedAtMs: 1000 }]);
    const store = new PresenceCountsStore({ port, now: () => 1000 });
    store.bind();
    await vi.runOnlyPendingTimersAsync();
    flushSync();
    expect(store.countFor('quinsig')?.status).toBe('fresh');
  });

  it('polls again every POLL_INTERVAL_MS', async () => {
    const fetchSpy = vi.fn(() => Effect.succeed({ serverNowMs: null, rows: [] }));
    const port: PresenceCountsPort = { fetchCounts: fetchSpy };
    const store = new PresenceCountsStore({ port });
    store.bind();
    // First fetch happens synchronously inside bind() via Effect.runPromise;
    // advance just enough for the microtask queue to drain, no interval tick.
    await Promise.resolve();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    store.release();
  });

  it('surfaces a failed fetch as an error status with the tag', async () => {
    const port = portFailing();
    const store = new PresenceCountsStore({ port });
    store.bind();
    await vi.runOnlyPendingTimersAsync();
    flushSync();
    expect(store.status).toEqual({ kind: 'error', tag: 'PresenceCountsUnreachable' });
    store.release();
  });

  it('recovers from a transient failure (backoff then success)', async () => {
    let shouldFail = true;
    const port: PresenceCountsPort = {
      fetchCounts: () =>
        shouldFail
          ? Effect.fail<PresenceCountsError>(new PresenceCountsUnreachable({ message: 'x' }))
          : Effect.succeed({ serverNowMs: null, rows: [{ routeId: 'r', count: 1, updatedAtMs: 1000 }] }),
    };
    const store = new PresenceCountsStore({ port, now: () => 1000 });
    store.bind();
    await Promise.resolve();
    flushSync();
    expect(store.status.kind).toBe('error');
    shouldFail = false;
    await vi.advanceTimersByTimeAsync(5_000); // first backoff fires at 1 s
    flushSync();
    expect(store.status.kind).toBe('ok');
    expect(store.countFor('r')?.count).toBe(1);
    store.release();
  });

  it('release stops polling and clears status', async () => {
    const fetchSpy = vi.fn(() => Effect.succeed({ serverNowMs: null, rows: [] }));
    const port: PresenceCountsPort = { fetchCounts: fetchSpy };
    const store = new PresenceCountsStore({ port });
    const teardown = store.bind();
    await Promise.resolve();
    teardown();
    expect(store.status.kind).toBe('idle');
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('bind is idempotent while already bound', async () => {
    const fetchSpy = vi.fn(() => Effect.succeed({ serverNowMs: null, rows: [] }));
    const port: PresenceCountsPort = { fetchCounts: fetchSpy };
    const store = new PresenceCountsStore({ port });
    store.bind();
    store.bind();
    await Promise.resolve();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    store.release();
  });
});
