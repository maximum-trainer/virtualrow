// #438 Phase 1 (FR10, AC10): the rune store mirrors the port's feed.
import { describe, it, expect } from 'vitest';
import { flushSync } from 'svelte';
import { Effect } from 'effect';
import {
  PresenceService,
  type PresenceAuth,
  type RemoteRower,
} from '../lib/adapters/presenceService';
import { RemoteRowersStore } from '../lib/ui/remoteRowersStore.svelte';

const ROUTE = 'willowbrook';

const anonAuth: PresenceAuth = {
  getAccessToken: () => null,
  getDisplayName: () => null,
};

const row = (overrides: Partial<RemoteRower> = {}): RemoteRower => ({
  playerId: 'intervals:alice',
  displayName: 'Alice',
  routeId: ROUTE,
  distanceM: 100,
  speedMps: 4,
  tClient: 1000,
  tReceived: 0,
  ...overrides,
});

describe('RemoteRowersStore', () => {
  it('starts empty and releases when unbound', () => {
    const store = new RemoteRowersStore();
    expect(store.rowers).toEqual([]);
    store.release();
    expect(store.rowers).toEqual([]);
  });

  it('mirrors the feed snapshots', () => {
    const service = new PresenceService();
    const session = Effect.runSync(service.connect(ROUTE, anonAuth));
    const store = new RemoteRowersStore();

    const teardown = store.bind(service.remoteRowers$(session));
    flushSync();
    expect(store.rowers).toEqual([]);

    session._simulate(row());
    flushSync();
    expect(store.rowers.map((r) => r.playerId)).toEqual(['intervals:alice']);

    session._simulate(row({ playerId: 'intervals:bob', distanceM: 300 }));
    flushSync();
    expect(store.rowers).toHaveLength(2);

    session._simulateLeave('intervals:alice');
    flushSync();
    expect(store.rowers.map((r) => r.playerId)).toEqual(['intervals:bob']);

    teardown();
    expect(store.rowers).toEqual([]);
  });

  it('re-binding switches to the second feed and drops the first', () => {
    const service = new PresenceService();
    const s1 = Effect.runSync(service.connect('route-a', anonAuth));
    const s2 = Effect.runSync(service.connect('route-b', anonAuth));
    const store = new RemoteRowersStore();

    store.bind(service.remoteRowers$(s1));
    store.bind(service.remoteRowers$(s2));

    s1._simulate(row({ routeId: 'route-a' }));
    flushSync();
    // First feed is detached, so the store does NOT see route-a's rower.
    expect(store.rowers).toEqual([]);

    s2._simulate(row({ playerId: 'intervals:bob', routeId: 'route-b' }));
    flushSync();
    expect(store.rowers.map((r) => r.playerId)).toEqual(['intervals:bob']);
  });
});
