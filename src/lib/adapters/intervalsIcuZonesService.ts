// #1610 D1 — the rower's rowing heart-rate zones from intervals.icu,
// through the same CORS proxy as the calendar:
//
//   GET {PROXY_BASE}/api/v1/athlete/{id}/sport-settings
//
// One refresh-and-retry on a 401, as the calendar does. Null when the
// athlete has no rowing sport settings with usable zones.

import { Data, Effect } from 'effect';
import { PROXY_BASE } from './authService';
import { rowingZonesFromSportSettings } from '../domain/heartRateZones';

export class ZonesAuthExpired extends Data.TaggedError('ZonesAuthExpired')<{ readonly message: string }> {}
export class ZonesUnreachable extends Data.TaggedError('ZonesUnreachable')<{ readonly message: string }> {}
export class ZonesRejected extends Data.TaggedError('ZonesRejected')<{ readonly status: number; readonly message: string }> {}

export type ZonesFetchError = ZonesAuthExpired | ZonesUnreachable | ZonesRejected;

export interface ZonesAuth {
  getAccessToken(): string | null;
  refreshAccessToken(): Promise<boolean>;
}

const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

type Attempt = { readonly status: number; readonly body: unknown };

export class IntervalsIcuZonesService {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
    this.fetchImpl = fetchImpl;
  }

  fetchRowingZones(auth: ZonesAuth, athleteId: string): Effect.Effect<readonly number[] | null, ZonesFetchError> {
    const url = `${PROXY_BASE}/api/v1/athlete/${encodeURIComponent(athleteId || '0')}/sport-settings`;
    const fetchImpl = this.fetchImpl;

    const once: Effect.Effect<Attempt, ZonesUnreachable> = Effect.tryPromise({
      try: (): Promise<Attempt> => {
        const token = auth.getAccessToken();
        if (!token) return Promise.resolve({ status: 401, body: null });
        return fetchImpl(url, { headers: { Authorization: ['Bearer', token].join(' ') } }).then((res) =>
          res.ok ? res.json().then((body: unknown) => ({ status: res.status, body })) : { status: res.status, body: null },
        );
      },
      catch: (cause) => new ZonesUnreachable({ message: describe(cause) }),
    });

    const refresh: Effect.Effect<boolean, ZonesUnreachable> = Effect.tryPromise({
      try: () => auth.refreshAccessToken(),
      catch: (cause) => new ZonesUnreachable({ message: describe(cause) }),
    });

    const expired = new ZonesAuthExpired({ message: 'Your intervals.icu session expired — sign in again.' });

    return Effect.gen(function* () {
      let attempt = yield* once;
      if (attempt.status === 401) {
        if (!(yield* refresh)) return yield* Effect.fail(expired);
        attempt = yield* once;
      }
      if (attempt.status === 401) return yield* Effect.fail(expired);
      if (attempt.status < 200 || attempt.status >= 300) {
        return yield* Effect.fail(new ZonesRejected({ status: attempt.status, message: `intervals.icu answered ${attempt.status}` }));
      }
      return rowingZonesFromSportSettings(attempt.body);
    });
  }
}

export const intervalsIcuZonesService = new IntervalsIcuZonesService();
