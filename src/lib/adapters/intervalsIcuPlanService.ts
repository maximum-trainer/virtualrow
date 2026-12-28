// #1674 FR5–FR7 — a committed training plan on the athlete's intervals.icu
// calendar, through the same CORS proxy as the calendar read (`PROXY_BASE`)
// and the `CALENDAR:WRITE` scope sign-in already asks for (D3: no
// re-consent). Shapes seen live 2026-12-28 (contract run 52260944318):
//
//   POST {PROXY_BASE}/api/v1/athlete/{id}/events/bulk?upsert=true
//        [ {category, type, name, description, start_date_local, external_id, tags} ]
//        → 200 [ events ]; a second POST with the same external_ids updates
//          the same events in place (same ids), never duplicates (FR6).
//   GET  {PROXY_BASE}/api/v1/athlete/{id}/events?oldest&newest&category=WORKOUT
//        → events, each with its external_id and tags.
//   PUT  {PROXY_BASE}/api/v1/athlete/{id}/events/bulk-delete
//        [ {external_id} ] → 200 {"eventsDeleted": n}
//
// One refresh-and-retry on a 401, as the calendar does. Pushes go in
// batches so a long plan reports progress and a failure says how many
// sessions landed.

import { Data, Effect } from 'effect';
import { PROXY_BASE } from './authService';
import { parsePlanExternalId, ymdOf, type PlanCalendarEvent, type PlannedEventBody } from '../domain/trainingPlanSchedule';

export class PlanAuthExpired extends Data.TaggedError('PlanAuthExpired')<{ readonly message: string }> {}
export class PlanUnreachable extends Data.TaggedError('PlanUnreachable')<{ readonly message: string }> {}
export class PlanRejected extends Data.TaggedError('PlanRejected')<{ readonly status: number; readonly message: string }> {}

export type PlanCallError = PlanAuthExpired | PlanUnreachable | PlanRejected;

/** A push that stopped part-way: `pushed` sessions are on the calendar. */
export class PlanPushIncomplete extends Data.TaggedError('PlanPushIncomplete')<{
  readonly pushed: number;
  readonly total: number;
  readonly cause: PlanCallError;
}> {}

/** `AuthService` satisfies this structurally. */
export interface PlanAuth {
  getAccessToken(): string | null;
  refreshAccessToken(): Promise<boolean>;
}

export const PUSH_BATCH = 25;
const EXPIRED = 'Your intervals.icu session expired — sign in again.';

type Attempt = { readonly status: number; readonly body: unknown };

const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** intervals.icu events → the plan's events (only those VirtualRow pushed). */
export const planEventsFromCalendar = (raw: unknown): PlanCalendarEvent[] => {
  if (!Array.isArray(raw)) return [];
  const out: PlanCalendarEvent[] = [];
  for (const e of raw) {
    if (!isRecord(e)) continue;
    const externalId = typeof e['external_id'] === 'string' ? e['external_id'] : null;
    const ref = parsePlanExternalId(externalId);
    const start = typeof e['start_date_local'] === 'string' ? e['start_date_local'] : '';
    const id = e['id'];
    if (!ref || !externalId || !/^\d{4}-\d{2}-\d{2}/.test(start) || (typeof id !== 'string' && typeof id !== 'number')) continue;
    out.push({ id: String(id), externalId, date: start.slice(0, 10), name: typeof e['name'] === 'string' ? e['name'] : '', ref });
  }
  return out;
};

export class IntervalsIcuPlanService {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
    this.fetchImpl = fetchImpl;
  }

  private call(auth: PlanAuth, athleteId: string, method: string, path: string, body?: unknown): Effect.Effect<unknown, PlanCallError> {
    const url = `${PROXY_BASE}/api/v1/athlete/${encodeURIComponent(athleteId || '0')}${path}`;
    const fetchImpl = this.fetchImpl;
    const once: Effect.Effect<Attempt, PlanUnreachable> = Effect.tryPromise({
      try: (): Promise<Attempt> => {
        const token = auth.getAccessToken();
        if (!token) return Promise.resolve({ status: 401, body: null });
        return fetchImpl(url, {
          method,
          headers: {
            Authorization: ['Bearer', token].join(' '),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        }).then((res) =>
          res.ok
            ? res.text().then((text): Attempt => ({ status: res.status, body: text ? JSON.parse(text) : null }))
            : { status: res.status, body: null },
        );
      },
      catch: (cause) => new PlanUnreachable({ message: describe(cause) }),
    });
    const refresh: Effect.Effect<boolean, PlanUnreachable> = Effect.tryPromise({
      try: () => auth.refreshAccessToken(),
      catch: (cause) => new PlanUnreachable({ message: describe(cause) }),
    });
    return Effect.gen(function* () {
      let attempt = yield* once;
      if (attempt.status === 401) {
        if (!(yield* refresh)) return yield* Effect.fail(new PlanAuthExpired({ message: EXPIRED }));
        attempt = yield* once;
      }
      if (attempt.status === 401) return yield* Effect.fail(new PlanAuthExpired({ message: EXPIRED }));
      if (attempt.status < 200 || attempt.status >= 300) {
        return yield* Effect.fail(new PlanRejected({ status: attempt.status, message: `intervals.icu answered ${attempt.status}` }));
      }
      return attempt.body;
    });
  }

  /**
   * Upsert every session (FR5/FR6). `onProgress(pushed, total)` after each
   * batch. Idempotent: a retry after a partial failure re-sends everything
   * and the external ids keep it from duplicating.
   */
  push(
    auth: PlanAuth,
    athleteId: string,
    events: readonly PlannedEventBody[],
    onProgress: (pushed: number, total: number) => void = () => {},
  ): Effect.Effect<number, PlanPushIncomplete> {
    const total = events.length;
    const batches: PlannedEventBody[][] = [];
    for (let i = 0; i < total; i += PUSH_BATCH) batches.push(events.slice(i, i + PUSH_BATCH));
    const call = (batch: PlannedEventBody[]): Effect.Effect<unknown, PlanCallError> => this.call(auth, athleteId, 'POST', '/events/bulk?upsert=true', batch);
    return Effect.gen(function* () {
      let pushed = 0;
      for (const batch of batches) {
        yield* call(batch).pipe(Effect.mapError((cause) => new PlanPushIncomplete({ pushed, total, cause })));
        pushed += batch.length;
        onProgress(pushed, total);
      }
      return pushed;
    });
  }

  /** The plan events VirtualRow pushed between two local dates (inclusive). */
  fetchPlanEvents(auth: PlanAuth, athleteId: string, oldest: Date, newest: Date): Effect.Effect<PlanCalendarEvent[], PlanCallError> {
    const q = `oldest=${encodeURIComponent(ymdOf(oldest))}&newest=${encodeURIComponent(ymdOf(newest))}&category=WORKOUT`;
    return this.call(auth, athleteId, 'GET', `/events?${q}`).pipe(Effect.map(planEventsFromCalendar));
  }

  /** Delete these plan sessions by external id (D5: the caller passes only future ones). */
  deleteEvents(auth: PlanAuth, athleteId: string, externalIds: readonly string[]): Effect.Effect<number, PlanCallError> {
    if (externalIds.length === 0) return Effect.succeed(0);
    return this.call(
      auth,
      athleteId,
      'PUT',
      '/events/bulk-delete',
      externalIds.map((external_id) => ({ external_id })),
    ).pipe(Effect.map((body) => (isRecord(body) && typeof body['eventsDeleted'] === 'number' ? body['eventsDeleted'] : externalIds.length)));
  }
}

export const intervalsIcuPlanService = new IntervalsIcuPlanService();

/** The athlete's live intervals.icu calendar, for the read-only view's link (FR12). */
export const INTERVALS_CALENDAR_URL = 'https://intervals.icu/calendar';
