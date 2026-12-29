// #1144 FR3 — the training calendar reads intervals.icu (maintainer 12-12: "Training
// calendar is stored in intervals.icu"): the athlete's rowing activities and
// planned rowing workouts for a date range, through the same CORS proxy as
// the upload and the planned-workout fetch.
//
//   GET {PROXY_BASE}/api/v1/athlete/{id}/activities?oldest=YYYY-MM-DD&newest=YYYY-MM-DD
//   GET {PROXY_BASE}/api/v1/athlete/{id}/events?oldest=YYYY-MM-DD&newest=YYYY-MM-DD
//
// Rows saved in VirtualRow that never reached intervals.icu are merged in,
// marked `local`, so the weekly totals don't drop them.

import { Data, Effect } from 'effect';
import { PROXY_BASE } from './authService';
import type { CalendarRow } from '../domain/trainingCalendar';
import type { WorkoutSummary } from '../types';

export class CalendarAuthExpired extends Data.TaggedError('CalendarAuthExpired')<{ readonly message: string }> {}
export class CalendarUnreachable extends Data.TaggedError('CalendarUnreachable')<{ readonly message: string }> {}
export class CalendarRejected extends Data.TaggedError('CalendarRejected')<{ readonly status: number; readonly message: string }> {}

export type CalendarFetchError = CalendarAuthExpired | CalendarUnreachable | CalendarRejected;

/** `AuthService` satisfies this structurally. */
export interface CalendarAuth {
  getAccessToken(): string | null;
  refreshAccessToken(): Promise<boolean>;
}

interface RawActivity {
  id?: string | number;
  type?: string;
  name?: string;
  start_date_local?: string;
  distance?: number;
  moving_time?: number;
  elapsed_time?: number;
  external_id?: string;
}

interface RawEvent {
  id?: string | number;
  category?: string;
  type?: string;
  name?: string;
  start_date_local?: string;
  distance?: number;
  moving_time?: number;
}

const isRowing = (type: string | undefined): boolean => /row/i.test(type ?? '');

/** A local `YYYY-MM-DDTHH:mm:ss` (no zone) parses as the rower's local time. */
const localMs = (s: string | undefined): number => (s ? new Date(s.length === 10 ? `${s}T00:00:00` : s).getTime() : Number.NaN);

export const activityRows = (raw: readonly RawActivity[]): CalendarRow[] =>
  raw
    .filter((a) => isRowing(a.type) && a.id !== undefined && Number.isFinite(localMs(a.start_date_local)))
    .map((a) => ({
      id: `icu-${String(a.id)}`,
      startTime: localMs(a.start_date_local),
      distance: a.distance ?? 0,
      duration: a.moving_time ?? a.elapsed_time ?? 0,
      source: 'intervals' as const,
      ...(a.name ? { name: a.name } : {}),
    }));

export const plannedRows = (raw: readonly RawEvent[]): CalendarRow[] =>
  raw
    .filter((e) => (e.category ?? '').toUpperCase() === 'WORKOUT' && isRowing(e.type) && Number.isFinite(localMs(e.start_date_local)))
    .map((e) => ({
      id: `icu-plan-${String(e.id)}`,
      startTime: localMs(e.start_date_local),
      distance: e.distance ?? 0,
      duration: e.moving_time ?? 0,
      planned: true,
      source: 'intervals' as const,
      ...(e.name ? { name: e.name } : {}),
    }));

/**
 * intervals.icu rows plus saved VirtualRow rows that are not on intervals.icu
 * (no upload recorded, and no activity carrying their `virtualrow-<id>`
 * external id).
 */
export const mergeLocalRows = (
  icu: readonly CalendarRow[],
  icuExternalIds: ReadonlySet<string>,
  summaries: readonly Pick<WorkoutSummary, 'id' | 'startTime' | 'distance' | 'duration' | 'routeName' | 'uploadedActivityId' | 'isActive'>[],
  range: { readonly oldest: number; readonly newest: number },
): CalendarRow[] => {
  const local: CalendarRow[] = [];
  for (const s of summaries) {
    if (s.isActive) continue;
    // Uploaded rows are intervals.icu's to show (deleted there means deleted).
    if (s.uploadedActivityId) continue;
    if (icuExternalIds.has(`virtualrow-${s.id}`)) continue;
    const startTime = new Date(s.startTime).getTime();
    if (!(startTime >= range.oldest && startTime <= range.newest)) continue;
    local.push({ id: `local-${s.id}`, startTime, distance: s.distance, duration: s.duration, source: 'local', name: s.routeName });
  }
  return [...icu, ...local];
};

const ymd = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export interface CalendarRange {
  readonly rows: readonly CalendarRow[];
  /** External ids of the fetched activities, for de-duplicating local rows. */
  readonly externalIds: ReadonlySet<string>;
}

type Attempt<T> = { readonly status: number; readonly body: T | null };

const EXPIRED = 'Your intervals.icu session expired — sign in again.';

export class IntervalsIcuCalendarService {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
    this.fetchImpl = fetchImpl;
  }

  /** Rowing activities and planned rowing workouts between two local dates (inclusive). */
  fetchRange(auth: CalendarAuth, athleteId: string, oldest: Date, newest: Date): Effect.Effect<CalendarRange, CalendarFetchError> {
    const query = `oldest=${encodeURIComponent(ymd(oldest))}&newest=${encodeURIComponent(ymd(newest))}`;
    const id = encodeURIComponent(athleteId || '0');
    const fetchImpl = this.fetchImpl;

    const once = <T>(path: string): Effect.Effect<Attempt<T>, CalendarUnreachable> =>
      Effect.tryPromise({
        try: async (): Promise<Attempt<T>> => {
          const token = auth.getAccessToken();
          if (!token) return { status: 401, body: null };
          const res = await fetchImpl(`${PROXY_BASE}/api/v1/athlete/${id}/${path}?${query}`, {
            headers: { Authorization: ['Bearer', token].join(' ') },
          });
          if (!res.ok) return { status: res.status, body: null };
          return { status: res.status, body: (await res.json()) as T };
        },
        catch: (cause) => new CalendarUnreachable({ message: describe(cause) }),
      });

    const refresh: Effect.Effect<boolean, CalendarUnreachable> = Effect.tryPromise({
      try: () => auth.refreshAccessToken(),
      catch: (cause) => new CalendarUnreachable({ message: describe(cause) }),
    });

    const get = <T>(path: string): Effect.Effect<T, CalendarFetchError> =>
      Effect.gen(function* () {
        let attempt = yield* once<T>(path);
        if (attempt.status === 401) {
          if (!(yield* refresh)) return yield* Effect.fail(new CalendarAuthExpired({ message: EXPIRED }));
          attempt = yield* once<T>(path);
        }
        if (attempt.status === 401) return yield* Effect.fail(new CalendarAuthExpired({ message: EXPIRED }));
        if (attempt.body === null) {
          return yield* Effect.fail(new CalendarRejected({ status: attempt.status, message: `intervals.icu answered ${attempt.status}` }));
        }
        return attempt.body;
      });

    return Effect.all([get<RawActivity[]>('activities'), get<RawEvent[]>('events')]).pipe(
      Effect.map(([activities, events]) => {
        const acts = Array.isArray(activities) ? activities : [];
        const evs = Array.isArray(events) ? events : [];
        return {
          rows: [...activityRows(acts), ...plannedRows(evs)],
          externalIds: new Set(acts.map((a) => a.external_id).filter((x): x is string => typeof x === 'string')),
        };
      }),
    );
  }
}

export const intervalsIcuCalendarService = new IntervalsIcuCalendarService();
