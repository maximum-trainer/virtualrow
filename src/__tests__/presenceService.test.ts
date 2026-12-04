// #438 Phase 1: stub-specific behaviour beyond the port contract.
import { describe, it, expect } from 'vitest';
import { Effect, Either } from 'effect';
import {
  PresenceService,
  type PresenceAuth,
  type RemoteRower,
} from '../lib/adapters/presenceService';

const ROUTE = 'willowbrook';

function connectSync(service: PresenceService, auth: PresenceAuth = anonAuth) {
  return Effect.runSync(service.connect(ROUTE, auth));
}

const anonAuth: PresenceAuth = {
  getAccessToken: () => null,
  getDisplayName: () => null,
};

const signedInAuth: PresenceAuth = {
  getAccessToken: () => 'bearer-abcdef1234567890',
  getDisplayName: () => 'Dan',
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

describe('PresenceService stub', () => {
  it('a signed-in session carries the display name and an intervals player id', () => {
    const service = new PresenceService();
    const session = connectSync(service, signedInAuth);
    expect(session.displayName).toBe('Dan');
    expect(session.playerId.startsWith('intervals:')).toBe(true);
  });

  it('a signed-in rower without a name falls back to Guest', () => {
    const service = new PresenceService();
    const session = connectSync(service, {
      getAccessToken: () => 'bearer-x',
      getDisplayName: () => null,
    });
    expect(session.displayName).toBe('Guest');
  });

  it('replays canned rowers for the matching route on connect', () => {
    const service = new PresenceService({
      cannedRowers: [row({ playerId: 'intervals:bob', distanceM: 200 })],
    });
    const session = connectSync(service);
    const snapshot = service.remoteRowers$(session).getSnapshot();
    expect(snapshot.map((r) => r.playerId)).toEqual(['intervals:bob']);
  });

  it('skips canned rowers on other routes', () => {
    const service = new PresenceService({
      cannedRowers: [row({ playerId: 'intervals:bob', routeId: 'other' })],
    });
    const session = connectSync(service);
    expect(service.remoteRowers$(session).getSnapshot()).toEqual([]);
  });

  it('stamps tReceived with the service clock on simulate', () => {
    let now = 1000;
    const service = new PresenceService({ now: () => now });
    const session = connectSync(service);
    now = 5000;
    session._simulate(row({ tClient: 1 }));
    const snapshot = service.remoteRowers$(session).getSnapshot();
    expect(snapshot[0]?.tReceived).toBe(5000);
  });

  it('ignores a simulated rower whose player id matches the session owner', () => {
    const service = new PresenceService();
    const session = connectSync(service, signedInAuth);
    session._simulate(row({ playerId: session.playerId }));
    expect(service.remoteRowers$(session).getSnapshot()).toEqual([]);
  });

  it('replaces an existing rower when their playerId repeats', () => {
    const service = new PresenceService();
    const session = connectSync(service);
    session._simulate(row({ distanceM: 100 }));
    session._simulate(row({ distanceM: 250 }));
    const snapshot = service.remoteRowers$(session).getSnapshot();
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0]?.distanceM).toBe(250);
  });

  it('publish on a closed session fails with PresenceOffline', async () => {
    const service = new PresenceService();
    const session = connectSync(service);
    session.close();
    const outcome = await Effect.runPromise(
      Effect.either(service.publish(session, { routeId: ROUTE, distanceM: 0, speedMps: 0 })),
    );
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome)) expect(outcome.left._tag).toBe('PresenceOffline');
  });

  it('a listener that throws does not break the fan-out', () => {
    const service = new PresenceService();
    const session = connectSync(service);
    const seen: string[] = [];
    session.subscribe(() => {
      throw new Error('bad listener');
    });
    session.subscribe((rowers) => {
      seen.push(rowers.map((r) => r.playerId).join(','));
    });
    session._simulate(row());
    expect(seen).toEqual(['intervals:alice']);
  });
});
