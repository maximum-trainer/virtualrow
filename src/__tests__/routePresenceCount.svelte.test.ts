// #438 FR6 / AC5 / AC6 — each Routes-screen card shows how many people are
// rowing that route now. A legitimate zero is shown, de-emphasised; an
// unreachable endpoint or a row older than 60 s shows "no data", never "0".
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import RoutePresenceCount from '../lib/ui/RoutePresenceCount.svelte';
import { presenceCountView } from '../lib/ui/presenceCountView';
import { PresenceCountsStore } from '../lib/ui/presenceCountsStore.svelte';
import { PresenceCountsUnreachable } from '../lib/adapters/presenceCountsService';
import type { PresenceCountsStatus } from '../lib/ui/presenceCountsStore.svelte';

const NOW = 1_000_000;
const ok = (rows: Array<[string, number, 'fresh' | 'stale']>): PresenceCountsStatus => ({
  kind: 'ok',
  rows: new Map(rows.map(([routeId, count, status]) => [routeId, { routeId, count, updatedAtMs: NOW, status }])),
});

describe('presenceCountView (#438 FR6)', () => {
  it('a fresh count reads "N rowing"; zero is shown, de-emphasised', () => {
    const status = ok([['a', 3, 'fresh'], ['b', 0, 'fresh']]);
    expect(presenceCountView(status, 'a')).toEqual({ kind: 'count', count: 3, text: '3 rowing' });
    expect(presenceCountView(status, 'b')).toEqual({ kind: 'zero', count: 0, text: '0 rowing' });
    expect(presenceCountView(ok([['a', 1, 'fresh']]), 'a').text).toBe('1 rowing');
  });

  it('a route the roster does not list is a legitimate zero', () => {
    expect(presenceCountView(ok([['a', 3, 'fresh']]), 'zz')).toEqual({ kind: 'zero', count: 0, text: '0 rowing' });
  });

  it('AC6: a stale row or an unreachable endpoint is "no data", not 0', () => {
    expect(presenceCountView(ok([['a', 4, 'stale']]), 'a').kind).toBe('no-data');
    expect(presenceCountView({ kind: 'error', tag: 'PresenceCountsUnreachable' }, 'a')).toEqual({ kind: 'no-data', count: null, text: 'no data' });
  });

  it('shows nothing before the first answer', () => {
    expect(presenceCountView({ kind: 'idle' }, 'a').kind).toBe('hidden');
    expect(presenceCountView({ kind: 'loading' }, 'a').kind).toBe('hidden');
  });
});

describe('RoutePresenceCount (#438 AC5 / AC6)', () => {
  const store = (result: Effect.Effect<readonly { routeId: string; count: number; updatedAtMs: number }[], PresenceCountsUnreachable>) =>
    new PresenceCountsStore({
      port: { fetchCounts: () => result.pipe(Effect.map((rows) => ({ serverNowMs: null, rows }))) },
      now: () => Date.now(),
    });

  it('renders each card\'s live count from the store', async () => {
    const s = store(Effect.succeed([{ routeId: 'routeA', count: 3, updatedAtMs: Date.now() }]));
    const release = s.bind();
    render(RoutePresenceCount, { store: s, routeId: 'routeA' });
    expect(await screen.findByText('3 rowing')).toBeTruthy();
    release();
  });

  it('marks a zero as de-emphasised and "no data" as its own state', async () => {
    const zero = store(Effect.succeed([]));
    const releaseZero = zero.bind();
    const { container } = render(RoutePresenceCount, { store: zero, routeId: 'routeB' });
    const chip = await screen.findByText('0 rowing');
    expect(chip.closest('[data-testid="route-presence-count"]')?.getAttribute('data-state')).toBe('zero');
    releaseZero();
    container.remove();

    const down = store(Effect.fail(new PresenceCountsUnreachable({ message: 'HTTP 503' })));
    const releaseDown = down.bind();
    render(RoutePresenceCount, { store: down, routeId: 'routeA' });
    const noData = await screen.findByText('no data');
    expect(noData.closest('[data-testid="route-presence-count"]')?.getAttribute('data-state')).toBe('no-data');
    releaseDown();
  });
});
