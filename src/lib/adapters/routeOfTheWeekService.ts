/**
 * #1654 — route of the week, from the browser.
 *
 * Effect at the adapter boundary (#892): every call returns an `Effect` with
 * tagged errors. The week, the archive and the leaderboards are public;
 * posting a time needs the intervals.icu bearer (D4-a). The Worker times the
 * full course from the uploaded 1 Hz stream, so the client sends the samples
 * as they were saved. On a build with no Worker (`VITE_API_BASE_URL` unset)
 * `available` is false and the card stays hidden.
 */
import { Data, Effect } from 'effect';
import type { RouteOfTheWeekEntryBody } from '../domain/routeOfTheWeek';
import { readApiBaseUrl } from './apiBaseUrl';

export interface RouteOfTheWeekWeek {
  readonly weekStart: string;
  readonly weekStartMs: number;
  readonly endsAtMs: number;
  /** The rownative course id. */
  readonly routeId: string;
  readonly routeName: string;
  readonly distanceMeters: number;
}

export interface RouteOfTheWeekEntry {
  readonly rank: number;
  readonly displayName: string;
  readonly seconds: number;
  readonly avgSplitSeconds: number;
  readonly avgRate: number | null;
  readonly avgWatts: number | null;
  readonly strokeCount: number;
  readonly machine: string;
  readonly dragFactor: number | null;
  readonly tier: string | null;
  readonly country: string | null;
  readonly rowedAt: number;
}

export interface RouteOfTheWeekCurrent {
  readonly nowMs: number;
  readonly current: RouteOfTheWeekWeek & { readonly entries: number; readonly leader: RouteOfTheWeekEntry | null };
  readonly next: RouteOfTheWeekWeek | null;
}

export interface RouteOfTheWeekBoard {
  readonly week: RouteOfTheWeekWeek;
  readonly closed: boolean;
  readonly total: number;
  readonly entries: readonly RouteOfTheWeekEntry[];
  readonly mine: RouteOfTheWeekEntry | null;
}

export interface RouteOfTheWeekArchived extends RouteOfTheWeekWeek {
  readonly entries: number;
  readonly winner: { readonly displayName: string; readonly seconds: number } | null;
}

export interface RouteOfTheWeekPosted {
  readonly seconds: number;
  readonly best: RouteOfTheWeekEntry | null;
  readonly improved: boolean;
  readonly total: number;
}

export class RouteOfTheWeekSignedOut extends Data.TaggedError('RouteOfTheWeekSignedOut')<{ readonly message: string }> {}
export class RouteOfTheWeekUnreachable extends Data.TaggedError('RouteOfTheWeekUnreachable')<{ readonly message: string }> {}
/** The Worker said no: `reason` is its error code (e.g. `short-of-course`). */
export class RouteOfTheWeekRejected extends Data.TaggedError('RouteOfTheWeekRejected')<{ readonly status: number; readonly reason: string }> {}
export type RouteOfTheWeekError = RouteOfTheWeekSignedOut | RouteOfTheWeekUnreachable | RouteOfTheWeekRejected;

export interface RouteOfTheWeekServiceOptions {
  readonly baseUrl?: string | null;
  readonly fetch?: typeof fetch;
  readonly getAccessToken?: () => string | null;
}

export class RouteOfTheWeekService {
  private readonly baseUrl: string | null;
  private readonly doFetch: typeof fetch;
  private readonly token: () => string | null;

  constructor(options: RouteOfTheWeekServiceOptions = {}) {
    const base = options.baseUrl === undefined ? readApiBaseUrl() : options.baseUrl;
    this.baseUrl = base ? base.replace(/\/+$/, '') : null;
    this.doFetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.token = options.getAccessToken ?? (() => null);
  }

  get available(): boolean {
    return this.baseUrl !== null;
  }

  /** `auth`: 'required' fails signed out; 'optional' sends the bearer when there is one. */
  private request(path: string, init: RequestInit, auth: 'none' | 'optional' | 'required'): Effect.Effect<Response, RouteOfTheWeekError> {
    if (!this.baseUrl) return Effect.fail(new RouteOfTheWeekUnreachable({ message: 'no API base URL' }));
    const headers = new Headers(init.headers);
    if (auth !== 'none') {
      const token = this.token();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      else if (auth === 'required') return Effect.fail(new RouteOfTheWeekSignedOut({ message: 'Sign in to post your time.' }));
    }
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');
    const url = `${this.baseUrl}${path}`;
    return Effect.tryPromise({
      try: () => this.doFetch(url, { ...init, headers }),
      catch: (err): RouteOfTheWeekError => new RouteOfTheWeekUnreachable({ message: err instanceof Error ? err.message : String(err) }),
    });
  }

  private body<T>(res: Response): Effect.Effect<T, RouteOfTheWeekError> {
    if (!res.ok) {
      return Effect.tryPromise({
        try: (): Promise<{ error?: string }> => res.json(),
        catch: () => new RouteOfTheWeekRejected({ status: res.status, reason: `HTTP ${res.status}` }),
      }).pipe(Effect.flatMap((b) => Effect.fail(new RouteOfTheWeekRejected({ status: res.status, reason: b.error ?? `HTTP ${res.status}` }))));
    }
    return Effect.tryPromise({
      try: (): Promise<T> => res.json(),
      catch: () => new RouteOfTheWeekUnreachable({ message: 'unreadable reply' }),
    });
  }

  current(): Effect.Effect<RouteOfTheWeekCurrent, RouteOfTheWeekError> {
    return this.request('/api/route-of-the-week', { method: 'GET' }, 'none').pipe(Effect.flatMap((res) => this.body<RouteOfTheWeekCurrent>(res)));
  }

  leaderboard(weekStart: string): Effect.Effect<RouteOfTheWeekBoard, RouteOfTheWeekError> {
    return this.request(`/api/route-of-the-week/${encodeURIComponent(weekStart)}/leaderboard`, { method: 'GET' }, 'optional').pipe(
      Effect.flatMap((res) => this.body<RouteOfTheWeekBoard>(res)),
    );
  }

  archive(): Effect.Effect<readonly RouteOfTheWeekArchived[], RouteOfTheWeekError> {
    return this.request('/api/route-of-the-week/weeks', { method: 'GET' }, 'none').pipe(
      Effect.flatMap((res) => this.body<{ weeks: RouteOfTheWeekArchived[] }>(res)),
      Effect.map((b) => b.weeks),
    );
  }

  post(weekStart: string, entry: RouteOfTheWeekEntryBody): Effect.Effect<RouteOfTheWeekPosted, RouteOfTheWeekError> {
    return this.request(`/api/route-of-the-week/${encodeURIComponent(weekStart)}/entries`, { method: 'POST', body: JSON.stringify(entry) }, 'required').pipe(
      Effect.flatMap((res) => this.body<RouteOfTheWeekPosted>(res)),
    );
  }
}
