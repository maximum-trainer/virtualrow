/**
 * Push a completed row to the Concept2 Logbook (#999 Phase 5).
 *
 * The flow is a single `POST /api/users/me/results` against Logbook, proxied
 * through the virtualrow-api Worker so the browser only sees a same-origin
 * endpoint. The Worker injects nothing here — the caller's Logbook access
 * token travels through the proxy verbatim.
 *
 * Why not upload the FIT file: the Logbook `/results/upload` endpoint accepts
 * multipart FIT and does its own parsing, but the one unknown it never
 * rejects — the row date — is cleaner to send as structured JSON. One shape,
 * one failure mode, no FIT quirks to debug on the Logbook side.
 */

import type { WorkoutSession } from '../types/index';
import { meanShape } from '../domain/forceCurveTechnique';
import { buildC2Detail, type C2Detail } from './c2LogbookDetail';

export interface C2PushPayload extends C2Detail {
  type: 'rower';
  /** `YYYY-MM-DD HH:MM:SS` — Logbook's own format, not ISO 8601. */
  date: string;
  /** tz database name for `date`. */
  timezone: 'UTC';
  /** Row distance in whole metres. */
  distance: number;
  /** Row duration in **deciseconds** — Logbook's unit (seconds × 10). */
  time: number;
  /**
   * One of the Logbook's own workout types. `other` was never one, so every
   * push was refused (2026-12-31): a free row is a JustRow, a row with the
   * PM5's intervals a VariableInterval.
   */
  workout_type: 'JustRow' | 'VariableInterval';
  comments?: string;
  stroke_count?: number;
  drag_factor?: number;
  /** Required by the Logbook on every result. */
  weight_class: 'H' | 'L';
}

export type C2PushResult =
  | { status: 'ok'; resultId: number; resultUrl: string }
  | { status: 'not-linked' }
  /** The Logbook refused the token and no refresh helped: the rower must reconnect. */
  | { status: 'reconnect' }
  | { status: 'duplicate'; resultId: number; resultUrl: string }
  | { status: 'error'; message: string };

export interface C2PushServiceDeps {
  apiBaseUrl: string | null;
  fetch?: typeof fetch;
  /** Injection for tests. Default reads the browser's clock. */
  now?: () => Date;
}

/**
 * Convert a `WorkoutSession` into Logbook's row-result shape. Pure — unit-
 * tested without a network.
 */
export function buildC2Payload(
  session: WorkoutSession,
  now: Date = new Date(),
  { detail = true }: { detail?: boolean } = {},
): C2PushPayload {
  const date = session.endTime ?? session.startTime ?? now;
  const strokeCount = extractStrokeCount(session);
  const payload: C2PushPayload = {
    type: 'rower',
    date: formatLogbookDate(date),
    // The date is written in UTC; without a zone the Logbook would read it as
    // the user's local time and file the row hours out.
    timezone: 'UTC',
    distance: Math.round(session.distance),
    time: Math.round(session.duration * 10),
    workout_type: 'JustRow',
    // The Logbook needs a weight class on every result. We hold no weight or
    // category to claim lightweight from, so heavyweight (open), as the PM5's
    // own default.
    weight_class: 'H',
    comments: `VirtualRow — ${session.routeName}${forceAnalysisComment(session)}`,
  };
  if (typeof strokeCount === 'number' && strokeCount > 0) payload.stroke_count = strokeCount;
  if (typeof session.dragFactor === 'number') payload.drag_factor = Math.round(session.dragFactor);
  // #1714 FR13 — calories, heart rate, intervals or splits, rest and strokes.
  if (!detail) return payload;
  const more = buildC2Detail(session);
  const intervals = more.workout?.intervals ?? [];
  if (intervals.length === 0) return { ...payload, ...more, workout_type: 'JustRow' };
  // An interval workout's distance and time are "work distance / work time
  // only" (Logbook documentation): the PM5's own interval totals.
  return {
    ...payload,
    ...more,
    workout_type: 'VariableInterval',
    distance: intervals.reduce((s, i) => s + i.distance, 0),
    time: intervals.reduce((s, i) => s + i.time, 0),
  };
}

/**
 * #1109 FR5 / D4 (maintainer 12-12): push what the Logbook API takes natively and
 * put the rest in the result's comment. The results API has no field for
 * force curves or their shape (its per-stroke `stroke_data` carries time,
 * distance, pace, rate and heart rate only), so the row's mean curve-shape
 * measures go in the comment, as one line. Empty without curves.
 */
export function forceAnalysisComment(session: Pick<WorkoutSession, 'forceCurves'>): string {
  const strokes = session.forceCurves ?? [];
  const shape = meanShape(strokes);
  if (!shape) return '';
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const cm = shape.peakPositionMetres !== undefined ? ` (${Math.round(shape.peakPositionMetres * 100)} cm)` : '';
  return (
    `\nForce analysis, ${strokes.length} strokes: peak ${Math.round(shape.peakForce)} N, ` +
    `average ${Math.round(shape.averageForce)} N, rectangle index ${pct(shape.rectangleIndex)}, ` +
    `peak at ${pct(shape.peakPosition)} of the drive${cm}, catch gradient ${pct(shape.catchGradient)}, ` +
    `finish plateau ${pct(shape.finishPlateau)}.`
  );
}

/**
 * The Concept2 Logbook responds 201 with `{data: {id, …}}`. A duplicate row
 * comes back 409 with the same shape — pass it through as `duplicate` so the
 * UI can still link the Logbook page.
 */
export class C2PushService {
  #deps: C2PushServiceDeps;

  constructor(deps: C2PushServiceDeps) {
    this.#deps = deps;
  }

  /**
   * `refresh` trades the refresh token for a new access token. On a 401 the
   * row is sent once more with it; a second refusal, or no new token, asks
   * the rower to reconnect (01-01: a stale token surfaced as a raw error).
   */
  async push(
    session: WorkoutSession,
    accessToken: string | null,
    refresh?: () => Promise<string | null>,
  ): Promise<C2PushResult> {
    if (!this.#deps.apiBaseUrl) return { status: 'error', message: 'Worker not configured' };
    if (!accessToken) return { status: 'not-linked' };
    const first = await this.#send(session, accessToken);
    if (!(first instanceof Response) || first.status !== 401) return this.#outcome(first);
    const renewed = refresh ? await refresh().catch(() => null) : null;
    if (!renewed) return { status: 'reconnect' };
    const second = await this.#send(session, renewed);
    if (second instanceof Response && second.status === 401) return { status: 'reconnect' };
    return this.#outcome(second);
  }

  /** The row, with the summary-only fallback; the response or the network error's result. */
  async #send(session: WorkoutSession, accessToken: string): Promise<Response | C2PushResult> {
    const now = this.#deps.now?.() ?? new Date();
    const doFetch = this.#deps.fetch ?? fetch;
    const url = `${(this.#deps.apiBaseUrl ?? '').replace(/\/+$/, '')}/proxy/c2/users/me/results`;
    const post = (payload: C2PushPayload) =>
      doFetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });
    let res: Response;
    try {
      res = await post(buildC2Payload(session, now));
      // #1714 FR13 — a Logbook that refuses the detail still gets the row:
      // the summary-only result is what it took before. 413 too: a body too
      // large for the Worker or the Logbook must not lose the row (2026-12-31).
      if (res.status === 400 || res.status === 413 || res.status === 422) res = await post(buildC2Payload(session, now, { detail: false }));
    } catch (err) {
      return { status: 'error', message: err instanceof Error ? err.message : 'Network error' };
    }
    return res;
  }

  async #outcome(sent: Response | C2PushResult): Promise<C2PushResult> {
    if (!(sent instanceof Response)) return sent;
    const res = sent;
    if (res.status === 201 || res.status === 200) {
      const body = (await safeJson(res)) as { data?: LogbookResult } | null;
      const id = body?.data?.id;
      if (typeof id === 'number') {
        return { status: 'ok', resultId: id, resultUrl: logbookResultUrl(body?.data ?? { id }) };
      }
      return { status: 'error', message: 'Logbook accepted the row but returned no id.' };
    }
    if (res.status === 409) {
      const body = (await safeJson(res)) as { data?: LogbookResult } | null;
      const id = body?.data?.id;
      if (typeof id === 'number') {
        return { status: 'duplicate', resultId: id, resultUrl: logbookResultUrl(body?.data ?? { id }) };
      }
    }
    const message = await extractErrorMessage(res);
    return { status: 'error', message };
  }
}

/** The fields of a Logbook result this reads. */
interface LogbookResult {
  id?: number;
  user_id?: number;
}

/**
 * The result's page on the Logbook. The page lives under the owner's
 * numeric profile id, which the result carries as `user_id`: there is no
 * `profile/me` page (2026-12-31). Without it, the rower's own log.
 */
export function logbookResultUrl(result: LogbookResult): string {
  const { id, user_id: userId } = result;
  if (typeof userId === 'number' && Number.isInteger(userId) && userId > 0 && typeof id === 'number') {
    return `https://log.concept2.com/profile/${userId}/log/${id}`;
  }
  return 'https://log.concept2.com/log';
}

function formatLogbookDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function extractStrokeCount(session: WorkoutSession): number | undefined {
  // Prefer the PM5 cumulative stroke count from the final sample (#999 FR1);
  // falls back to the tail of the sample stream for FTMS.
  for (let i = session.samples.length - 1; i >= 0; i -= 1) {
    const s = session.samples[i];
    if (s && typeof s.strokeCount === 'number' && s.strokeCount > 0) return s.strokeCount;
  }
  return undefined;
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function extractErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string; error?: string };
    return body.message ?? body.error ?? `Logbook returned ${res.status}`;
  } catch {
    return `Logbook returned ${res.status}`;
  }
}
