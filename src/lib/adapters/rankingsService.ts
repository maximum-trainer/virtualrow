/**
 * #1337 (RV-25b) — the Worker's opt-in rankings, from the browser.
 *
 * Effect at the adapter boundary (#892): every call returns an `Effect` with
 * tagged errors. The table is public; opting in, submitting and leaving need
 * the intervals.icu bearer. The Worker recomputes each submitted piece from
 * the uploaded 1 Hz stream (FR3), so the client sends the samples as they
 * were saved.
 */
import { Data, Effect } from 'effect';
import type { PieceId } from '../domain/bestEfforts';
import { readApiBaseUrl } from './apiBaseUrl';

export type RankingSex = 'M' | 'F';
export type RankingWeightClass = 'lightweight' | 'heavyweight';
export const RANKING_AGE_BANDS = ['U19', '19-29', '30-39', '40-49', '50-59', '60-69', '70-79', '80-89', '90+'] as const;
export type RankingAgeBand = (typeof RANKING_AGE_BANDS)[number];

export interface RankingMembership {
  readonly displayName: string;
  readonly birthYear: number;
  readonly sex: RankingSex;
  readonly weightKg: number;
}

export interface RankingTableRow {
  readonly rank: number;
  readonly displayName: string;
  readonly seconds: number;
  readonly metres: number;
  readonly achievedAt: number;
}

export interface RankingTableQuery {
  readonly piece: PieceId;
  readonly sex: RankingSex;
  readonly age: RankingAgeBand;
  readonly weightClass: RankingWeightClass;
}

export interface RankingSubmission {
  readonly pieceId: PieceId;
  readonly seconds: number;
  readonly metres: number;
  readonly achievedAt: number;
}

export class RankingSignedOut extends Data.TaggedError('RankingSignedOut')<{ readonly message: string }> {}
export class RankingUnreachable extends Data.TaggedError('RankingUnreachable')<{ readonly message: string }> {}
/** The Worker said no: `reason` is its error code (e.g. `time-does-not-match-stream`). */
export class RankingRejected extends Data.TaggedError('RankingRejected')<{ readonly status: number; readonly reason: string }> {}
export type RankingError = RankingSignedOut | RankingUnreachable | RankingRejected;

/** The saved samples as the Worker reads them. */
export const streamForRanking = (samples: readonly { t: number; distance: number }[]): { t: number; d: number }[] =>
  samples.map((s) => ({ t: s.t, d: s.distance }));

export interface RankingsServiceOptions {
  readonly baseUrl?: string | null;
  readonly fetch?: typeof fetch;
  readonly getAccessToken?: () => string | null;
}

export class RankingsService {
  private readonly baseUrl: string | null;
  private readonly doFetch: typeof fetch;
  private readonly token: () => string | null;

  constructor(options: RankingsServiceOptions = {}) {
    const base = options.baseUrl === undefined ? readApiBaseUrl() : options.baseUrl;
    this.baseUrl = base ? base.replace(/\/+$/, '') : null;
    this.doFetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.token = options.getAccessToken ?? (() => null);
  }

  /** False on a build without the Worker (no `VITE_API_BASE_URL`): the panel stays hidden. */
  get available(): boolean {
    return this.baseUrl !== null;
  }

  private request(path: string, init: RequestInit, signedIn: boolean): Effect.Effect<Response, RankingError> {
    if (!this.baseUrl) return Effect.fail(new RankingUnreachable({ message: 'no API base URL' }));
    const headers = new Headers(init.headers);
    if (signedIn) {
      const token = this.token();
      if (!token) return Effect.fail(new RankingSignedOut({ message: 'Sign in to take part in rankings.' }));
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');
    const url = `${this.baseUrl}${path}`;
    return Effect.tryPromise({
      try: () => this.doFetch(url, { ...init, headers }),
      catch: (err): RankingError => new RankingUnreachable({ message: err instanceof Error ? err.message : String(err) }),
    });
  }

  private body<T>(res: Response): Effect.Effect<T, RankingError> {
    if (!res.ok) {
      return Effect.tryPromise({
        try: () => res.json() as Promise<{ error?: string }>,
        catch: () => new RankingRejected({ status: res.status, reason: `HTTP ${res.status}` }),
      }).pipe(Effect.flatMap((b) => Effect.fail(new RankingRejected({ status: res.status, reason: b.error ?? `HTTP ${res.status}` }))));
    }
    return Effect.tryPromise({
      try: () => res.json() as Promise<T>,
      catch: () => new RankingUnreachable({ message: 'unreadable reply' }),
    });
  }

  /** The rower's membership, or null when they have not opted in (rankings are off by default). */
  membership(): Effect.Effect<RankingMembership | null, RankingError> {
    return this.request('/api/rankings/me', { method: 'GET' }, true).pipe(
      Effect.flatMap((res) => (res.status === 404 ? Effect.succeed(null) : this.body<RankingMembership>(res))),
    );
  }

  optIn(member: RankingMembership): Effect.Effect<RankingMembership, RankingError> {
    return this.request('/api/rankings/me', { method: 'PUT', body: JSON.stringify(member) }, true).pipe(
      Effect.flatMap((res) => this.body<RankingMembership>(res)),
    );
  }

  /** FR4: leaving removes every entry. */
  leave(): Effect.Effect<void, RankingError> {
    return this.request('/api/rankings/me', { method: 'DELETE' }, true).pipe(
      Effect.flatMap((res) => (res.ok ? Effect.void : this.body<never>(res))),
    );
  }

  submit(effort: RankingSubmission, samples: readonly { t: number; distance: number }[]): Effect.Effect<{ ageBand: RankingAgeBand; weightClass: RankingWeightClass }, RankingError> {
    const body = { ...effort, stream: streamForRanking(samples) };
    return this.request('/api/rankings/entries', { method: 'POST', body: JSON.stringify(body) }, true).pipe(
      Effect.flatMap((res) => this.body<{ ageBand: RankingAgeBand; weightClass: RankingWeightClass }>(res)),
    );
  }

  table(query: RankingTableQuery): Effect.Effect<readonly RankingTableRow[], RankingError> {
    const qs = new URLSearchParams({ piece: query.piece, sex: query.sex, age: query.age, class: query.weightClass });
    return this.request(`/api/rankings?${qs.toString()}`, { method: 'GET' }, false).pipe(
      Effect.flatMap((res) => this.body<{ entries: RankingTableRow[] }>(res)),
      Effect.map((b) => b.entries),
    );
  }
}

/** The same Concept2 categories the Worker stamps (virtualrow-api src/rankings.ts). */
export const rankingAgeBand = (birthYear: number, atMs: number): RankingAgeBand => {
  const age = new Date(atMs).getUTCFullYear() - birthYear;
  if (age < 19) return 'U19';
  if (age >= 90) return '90+';
  if (age <= 29) return '19-29';
  const decade = Math.floor(age / 10) * 10;
  return `${decade}-${decade + 9}` as RankingAgeBand;
};
export const rankingWeightClass = (sex: RankingSex, weightKg: number): RankingWeightClass =>
  weightKg <= (sex === 'M' ? 75 : 61.5) ? 'lightweight' : 'heavyweight';
