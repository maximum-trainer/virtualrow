// #1761 D3 — the rower's latest body weight from intervals.icu wellness,
// through the same CORS proxy as the zones (WELLNESS:READ is already granted):
//
//   GET {PROXY_BASE}/api/v1/athlete/0/wellness?oldest=<day>&newest=<day>
//
// The last 60 days are asked for; the newest day with a weight wins. One
// refresh-and-retry on a 401. Null when no day in the window has a weight.

import { Data, Effect } from 'effect';
import { PROXY_BASE } from './authService';
import { latestWellnessWeight } from '../domain/wellnessWeight';

export class WellnessAuthExpired extends Data.TaggedError('WellnessAuthExpired')<{ readonly message: string }> {}
export class WellnessUnreachable extends Data.TaggedError('WellnessUnreachable')<{ readonly message: string }> {}
export class WellnessRejected extends Data.TaggedError('WellnessRejected')<{ readonly status: number; readonly message: string }> {}

export type WellnessFetchError = WellnessAuthExpired | WellnessUnreachable | WellnessRejected;

export interface WellnessAuth {
  getAccessToken(): string | null;
  refreshAccessToken(): Promise<boolean>;
}

export const WELLNESS_WINDOW_DAYS = 60;

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const wellnessUrl = (nowMs: number): string => {
  const params = new URLSearchParams({
    oldest: day(nowMs - WELLNESS_WINDOW_DAYS * 86_400_000),
    newest: day(nowMs),
  });
  return `${PROXY_BASE}/api/v1/athlete/0/wellness?${params.toString()}`;
};

const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

type Attempt = { readonly status: number; readonly body: unknown };

export class IntervalsIcuWellnessService {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
    this.fetchImpl = fetchImpl;
  }

  fetchLatestWeight(auth: WellnessAuth, nowMs: number): Effect.Effect<number | null, WellnessFetchError> {
    const url = wellnessUrl(nowMs);
    const fetchImpl = this.fetchImpl;

    const once: Effect.Effect<Attempt, WellnessUnreachable> = Effect.tryPromise({
      try: (): Promise<Attempt> => {
        const token = auth.getAccessToken();
        if (!token) return Promise.resolve({ status: 401, body: null });
        return fetchImpl(url, { headers: { Authorization: ['Bearer', token].join(' ') } }).then((res) =>
          res.ok ? res.json().then((body: unknown) => ({ status: res.status, body })) : { status: res.status, body: null },
        );
      },
      catch: (cause) => new WellnessUnreachable({ message: describe(cause) }),
    });

    const refresh: Effect.Effect<boolean, WellnessUnreachable> = Effect.tryPromise({
      try: () => auth.refreshAccessToken(),
      catch: (cause) => new WellnessUnreachable({ message: describe(cause) }),
    });

    const expired = new WellnessAuthExpired({ message: 'Your intervals.icu session expired — sign in again.' });

    return Effect.gen(function* () {
      let attempt = yield* once;
      if (attempt.status === 401) {
        if (!(yield* refresh)) return yield* Effect.fail(expired);
        attempt = yield* once;
      }
      if (attempt.status === 401) return yield* Effect.fail(expired);
      if (attempt.status < 200 || attempt.status >= 300) {
        return yield* Effect.fail(new WellnessRejected({ status: attempt.status, message: `intervals.icu answered ${attempt.status}` }));
      }
      return latestWellnessWeight(attempt.body);
    });
  }
}

export const intervalsIcuWellnessService = new IntervalsIcuWellnessService();
