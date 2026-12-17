/**
 * #1425 (RR-27) FR1 — the route dialog's "Rowing here now": the roster of the
 * route whose dialog is open, read once when it opens. Only for a signed-in
 * rower with "Row with others" on; anything else, or a failure, lists nobody.
 */
import type { Effect } from 'effect';
import { Either } from 'effect';
import { runEither } from '../entry/runEffect';
import type { PresenceRosterError, RouteRosterRow } from '../adapters/presenceRosterService';

export interface RouteRosterPort {
  readonly available: boolean;
  fetchRoster(routeId: string): Effect.Effect<readonly RouteRosterRow[], PresenceRosterError>;
}

export interface RouteRosterStoreOptions {
  readonly port: RouteRosterPort | null;
  /** Signed in and opted in: the roster is theirs to see. */
  readonly allowed: () => boolean;
}

export class RouteRosterStore {
  rows = $state.raw<readonly RouteRosterRow[]>([]);
  readonly #opts: RouteRosterStoreOptions;
  #asked: string | null = null;

  constructor(opts: RouteRosterStoreOptions) {
    this.#opts = opts;
  }

  /** Read `routeId`'s roster, or clear it with null. A late answer for another route is dropped. */
  load(routeId: string | null): Promise<void> {
    this.#asked = routeId;
    this.rows = [];
    const port = this.#opts.port;
    if (routeId === null || !port?.available || !this.#opts.allowed()) return Promise.resolve();
    return runEither(port.fetchRoster(routeId)).then((out) => {
      if (this.#asked === routeId && Either.isRight(out)) this.rows = out.right;
    });
  }
}
