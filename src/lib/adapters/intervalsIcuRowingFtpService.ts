// #1762 FR7 — the rower's rowing FTP in intervals.icu, through the same CORS
// proxy as the zones and the calendar:
//
//   GET {PROXY_BASE}/api/v1/athlete/{id}/sport-settings            (read)
//   PUT {PROXY_BASE}/api/v1/athlete/{id}/sport-settings/{settingsId} (save)
//
// Sign-in already asks for SETTINGS:WRITE, so no re-consent. One
// refresh-and-retry on a 401. D3: the summary asks before saving; this
// adapter only does what it is told.

import { Data, Effect } from 'effect';
import { PROXY_BASE } from './authService';
import { rowingFtpFromSportSettings, type RowingFtpSetting } from '../domain/ftpEstimate';

export class RowingFtpAuthExpired extends Data.TaggedError('RowingFtpAuthExpired')<{ readonly message: string }> {}
export class RowingFtpUnreachable extends Data.TaggedError('RowingFtpUnreachable')<{ readonly message: string }> {}
export class RowingFtpRejected extends Data.TaggedError('RowingFtpRejected')<{
  readonly status: number;
  readonly message: string;
}> {}

export type RowingFtpError = RowingFtpAuthExpired | RowingFtpUnreachable | RowingFtpRejected;

export interface RowingFtpAuth {
  getAccessToken(): string | null;
  refreshAccessToken(): Promise<boolean>;
}

type Attempt = { readonly status: number; readonly body: unknown };

const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const settingsUrl = (athleteId: string): string =>
  `${PROXY_BASE}/api/v1/athlete/${encodeURIComponent(athleteId || '0')}/sport-settings`;

export class IntervalsIcuRowingFtpService {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
    this.fetchImpl = fetchImpl;
  }

  /** The Rowing sport settings' id and FTP, or null when the athlete has none. */
  fetchRowingFtp(auth: RowingFtpAuth, athleteId: string): Effect.Effect<RowingFtpSetting | null, RowingFtpError> {
    return Effect.map(this.send(auth, settingsUrl(athleteId), {}), rowingFtpFromSportSettings);
  }

  /** Set the rowing FTP to `watts`. */
  saveRowingFtp(
    auth: RowingFtpAuth,
    athleteId: string,
    settingsId: string,
    watts: number,
  ): Effect.Effect<void, RowingFtpError> {
    const url = `${settingsUrl(athleteId)}/${encodeURIComponent(settingsId)}`;
    const init = { method: 'PUT', body: JSON.stringify({ ftp: Math.round(watts) }), json: true };
    return Effect.asVoid(this.send(auth, url, init));
  }

  private send(
    auth: RowingFtpAuth,
    url: string,
    init: { method?: string; body?: string; json?: boolean },
  ): Effect.Effect<unknown, RowingFtpError> {
    const fetchImpl = this.fetchImpl;
    const once: Effect.Effect<Attempt, RowingFtpUnreachable> = Effect.tryPromise({
      try: (): Promise<Attempt> => {
        const token = auth.getAccessToken();
        if (!token) return Promise.resolve({ status: 401, body: null });
        const headers: Record<string, string> = { Authorization: ['Bearer', token].join(' ') };
        if (init.json) headers['Content-Type'] = 'application/json';
        const request: RequestInit = { headers };
        if (init.method !== undefined) request.method = init.method;
        if (init.body !== undefined) request.body = init.body;
        return fetchImpl(url, request).then((res) =>
          res.ok ? res.json().then((body: unknown) => ({ status: res.status, body })) : { status: res.status, body: null },
        );
      },
      catch: (cause) => new RowingFtpUnreachable({ message: describe(cause) }),
    });
    const refresh: Effect.Effect<boolean, RowingFtpUnreachable> = Effect.tryPromise({
      try: () => auth.refreshAccessToken(),
      catch: (cause) => new RowingFtpUnreachable({ message: describe(cause) }),
    });
    const expired = new RowingFtpAuthExpired({ message: 'Your intervals.icu session expired — sign in again.' });

    return Effect.gen(function* () {
      let attempt = yield* once;
      if (attempt.status === 401) {
        if (!(yield* refresh)) return yield* Effect.fail(expired);
        attempt = yield* once;
      }
      if (attempt.status === 401) return yield* Effect.fail(expired);
      if (attempt.status < 200 || attempt.status >= 300) {
        return yield* Effect.fail(
          new RowingFtpRejected({ status: attempt.status, message: `intervals.icu answered ${attempt.status}` }),
        );
      }
      return attempt.body;
    });
  }
}

export const intervalsIcuRowingFtpService = new IntervalsIcuRowingFtpService();
