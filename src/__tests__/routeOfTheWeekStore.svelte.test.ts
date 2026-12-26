// #1654 FR9 — the Routes screen badge reads which course is this week's.
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { RouteOfTheWeekStore } from '../lib/ui/routeOfTheWeekStore.svelte';
import { RouteOfTheWeekUnreachable, type RouteOfTheWeekCurrent } from '../lib/adapters/routeOfTheWeekService';

const current = { nowMs: 0, current: { routeId: '142' }, next: null } as unknown as RouteOfTheWeekCurrent;

describe('RouteOfTheWeekStore (#1654 FR9)', () => {
  it('marks this week’s course by id or by imported route, after one load', async () => {
    const load = vi.fn(() => Effect.succeed(current));
    const store = new RouteOfTheWeekStore({ load, enabled: () => true });
    expect(store.isCurrent('142')).toBe(false);
    await store.load();
    await store.load();
    expect(load).toHaveBeenCalledTimes(1);
    expect(store.isCurrent('142')).toBe(true);
    expect(store.isCurrent('61')).toBe(false);
    expect(store.isCurrent({ source: 'rownative', externalId: '142' })).toBe(true);
    expect(store.isCurrent({ source: 'imported', externalId: '142' })).toBe(false);
    expect(store.isCurrent(undefined)).toBe(false);
  });

  it('marks nothing when the Worker is off or unreachable', async () => {
    const off = new RouteOfTheWeekStore({ load: vi.fn(() => Effect.succeed(current)), enabled: () => false });
    await off.load();
    expect(off.isCurrent('142')).toBe(false);
    const down = new RouteOfTheWeekStore({ load: () => Effect.fail(new RouteOfTheWeekUnreachable({ message: 'x' })), enabled: () => true });
    await down.load();
    expect(down.isCurrent('142')).toBe(false);
  });
});
