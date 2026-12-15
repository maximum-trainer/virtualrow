import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { PresenceRosterUnreachable, type RouteRosterRow } from '../lib/adapters/presenceRosterService';
import { RouteRosterStore } from '../lib/ui/routeRosterStore.svelte';

// #1425 (RR-27) FR1 — the route dialog's roster.
const sam: RouteRosterRow = { playerId: 'sam', name: 'Sam W', routeM: 2_300, dir: 1, speedMps: 4, strokeRate: 24 };

describe('RouteRosterStore (#1425 RR-27)', () => {
  it('reads the open route for a signed-in, opted-in rower', async () => {
    const fetchRoster = vi.fn(() => Effect.succeed([sam]));
    const store = new RouteRosterStore({ port: { available: true, fetchRoster }, allowed: () => true });
    await store.load('r1');
    expect(fetchRoster).toHaveBeenCalledWith('r1');
    expect(store.rows).toEqual([sam]);
    await store.load(null);
    expect(store.rows).toEqual([]);
  });

  it('asks nothing when not allowed or with no Worker', async () => {
    const fetchRoster = vi.fn(() => Effect.succeed([sam]));
    await new RouteRosterStore({ port: { available: true, fetchRoster }, allowed: () => false }).load('r1');
    await new RouteRosterStore({ port: { available: false, fetchRoster }, allowed: () => true }).load('r1');
    await new RouteRosterStore({ port: null, allowed: () => true }).load('r1');
    expect(fetchRoster).not.toHaveBeenCalled();
  });

  it('lists nobody on a failure, and drops a late answer for another route', async () => {
    const failing = new RouteRosterStore({
      port: { available: true, fetchRoster: () => Effect.fail(new PresenceRosterUnreachable({ message: 'x' })) },
      allowed: () => true,
    });
    await failing.load('r1');
    expect(failing.rows).toEqual([]);

    const store = new RouteRosterStore({ port: { available: true, fetchRoster: () => Effect.succeed([sam]) }, allowed: () => true });
    const first = store.load('r1');
    void store.load(null);
    await first;
    expect(store.rows).toEqual([]);
  });
});
