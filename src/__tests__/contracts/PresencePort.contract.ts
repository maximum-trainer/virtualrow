// #438 Phase 1 (FR10, AC10): the contract every PresencePort adapter must meet.
//
// A PresencePort opens a route room, exposes the current roster through a
// `useSyncExternalStore`-shaped feed, and accepts position publishes. Phase 3's
// real WSS adapter runs against the same contract as the Phase 1 stub.

import { describe, expect, it } from 'vitest';
import { Effect, Either } from 'effect';
import type { PresencePort } from '../../lib/ports/index';
import type {
  PresenceAuth,
  PresenceSession,
  RemoteRower,
} from '../../lib/adapters/presenceService';

const ROUTE = 'contract-route';

const anonymousAuth: PresenceAuth = {
  getAccessToken: () => null,
  getDisplayName: () => null,
};

async function connect(port: PresencePort): Promise<PresenceSession> {
  const outcome = await Effect.runPromise(Effect.either(port.connect(ROUTE, anonymousAuth)));
  if (Either.isLeft(outcome)) {
    throw new Error(`connect failed: ${outcome.left._tag}`);
  }
  return outcome.right;
}

export function describePresencePortContract(
  name: string,
  makePort: () => PresencePort,
  makeRower: (partial: Partial<RemoteRower>) => RemoteRower,
): void {
  describe(`PresencePort contract: ${name}`, () => {
    it('opens a session whose route matches the one it was asked for', async () => {
      const port = makePort();
      const session = await connect(port);
      expect(session.routeId).toBe(ROUTE);
    });

    it('a guest session is labelled Guest and uses an anon player id', async () => {
      const port = makePort();
      const session = await connect(port);
      expect(session.displayName).toBe('Guest');
      expect(session.playerId.startsWith('anon:')).toBe(true);
    });

    it('starts with an empty snapshot and fires the listener on each change', async () => {
      const port = makePort();
      const session = await connect(port);
      const feed = port.remoteRowers$(session);
      expect(feed.getSnapshot()).toEqual([]);

      const snapshots: (readonly RemoteRower[])[] = [];
      const unsub = feed.subscribe((next) => {
        snapshots.push(next);
      });

      const alice = makeRower({ playerId: 'intervals:alice', routeId: ROUTE, distanceM: 100 });
      session._simulate(alice);
      expect(feed.getSnapshot().map((r) => r.playerId)).toEqual(['intervals:alice']);
      expect(snapshots).toHaveLength(1);

      session._simulateLeave('intervals:alice');
      expect(feed.getSnapshot()).toEqual([]);
      expect(snapshots).toHaveLength(2);

      unsub();
    });

    it('publish is an Effect: never throws, returns a tagged failure on a bad route', async () => {
      const port = makePort();
      const session = await connect(port);
      const result = await Effect.runPromise(
        Effect.either(port.publish(session, { routeId: 'other', distanceM: 0, speedMps: 0 })),
      );
      expect(Either.isLeft(result)).toBe(true);
      if (Either.isLeft(result)) {
        expect(result.left._tag).toBe('PresenceOffline');
      }
    });

    it('publish succeeds for a well-formed update', async () => {
      const port = makePort();
      const session = await connect(port);
      const result = await Effect.runPromise(
        Effect.either(port.publish(session, { routeId: ROUTE, distanceM: 42, speedMps: 4 })),
      );
      expect(Either.isRight(result)).toBe(true);
    });

    it('close releases listeners and stops emitting', async () => {
      const port = makePort();
      const session = await connect(port);
      const feed = port.remoteRowers$(session);
      let fired = 0;
      feed.subscribe(() => fired++);
      session.close();
      session._simulate(makeRower({ playerId: 'ghost', routeId: ROUTE, distanceM: 0 }));
      expect(fired).toBe(0);
      expect(feed.getSnapshot()).toEqual([]);
    });
  });
}
