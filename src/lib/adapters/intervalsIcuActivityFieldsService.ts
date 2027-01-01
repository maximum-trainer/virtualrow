/**
 * Writes computed values (#1761 VO2max, #1762 FTP) onto an intervals.icu
 * activity after its FIT upload succeeded.
 *
 * ```
 * GET  {PROXY_BASE}/api/v1/athlete/0/custom-item         which fields exist
 * POST {PROXY_BASE}/api/v1/athlete/0/custom-item         define a missing one
 * PUT  {PROXY_BASE}/api/v1/activity/{id}                 { "VirtualRowVO2max": 52.3, "VirtualRowFTP": 232 }
 * ```
 *
 * intervals.icu drops a value whose field code the athlete has not defined,
 * so `writeEstimates` defines missing fields first (SETTINGS:WRITE is already
 * requested at sign-in), then sends every value in one PUT so two estimates
 * never race on one activity. Each request refreshes the token once on 401.
 * A failure is a tagged value for the caller to log; it never touches the
 * upload's outcome.
 */
import { Data, Effect } from 'effect';
import { PROXY_BASE } from './authService';
import type { ActivityUploadAuth } from './intervalsIcuActivityService';
import {
  activityFieldDefinition,
  activityFieldMap,
  definedFieldCodes,
  type ActivityEstimate,
} from '../domain/activityEstimates';

/** No usable token, or still 401 after one refresh. */
export class FieldsAuthExpired extends Data.TaggedError('FieldsAuthExpired')<{
  readonly message: string;
}> {}

/** The request never got an answer. */
export class FieldsUnreachable extends Data.TaggedError('FieldsUnreachable')<{
  readonly message: string;
}> {}

/** intervals.icu answered and refused the request. */
export class FieldsRejected extends Data.TaggedError('FieldsRejected')<{
  readonly message: string;
  readonly httpStatus: number;
}> {}

export type ActivityFieldsError = FieldsAuthExpired | FieldsUnreachable | FieldsRejected;

/** What the write did: `skipped` when there was nothing to send. */
export type ActivityFieldsWritten = 'written' | 'skipped';

const EXPIRED = 'Your intervals.icu session expired — sign in again.';
const CUSTOM_ITEMS_URL = `${PROXY_BASE}/api/v1/athlete/0/custom-item`;

export const activityFieldsUrl = (activityId: string): string =>
  `${PROXY_BASE}/api/v1/activity/${encodeURIComponent(activityId)}`;

const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

interface Request {
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly url: string;
  readonly body?: unknown;
}

type Answer = { readonly status: number; readonly body: unknown };

const readJson = (res: Response): Promise<unknown> => res.json().catch(() => null);

function sendOnce(req: Request, token: string): Effect.Effect<Answer, FieldsUnreachable> {
  return Effect.tryPromise({
    try: () => {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (req.body !== undefined) headers['Content-Type'] = 'application/json';
      const init: RequestInit = { method: req.method, headers };
      if (req.body !== undefined) init.body = JSON.stringify(req.body);
      return fetch(req.url, init).then((res) =>
        res.ok && req.method === 'GET' ? readJson(res).then((body) => ({ status: res.status, body })) : { status: res.status, body: null },
      );
    },
    catch: (cause) =>
      new FieldsUnreachable({ message: `Could not reach intervals.icu: ${describeCause(cause)}` }),
  });
}

/** One request with a single refresh-and-retry on 401; non-2xx is `FieldsRejected`. */
function send(req: Request, auth: ActivityUploadAuth): Effect.Effect<unknown, ActivityFieldsError> {
  const expired = new FieldsAuthExpired({ message: EXPIRED });
  const withToken = (token: string | null): Effect.Effect<Answer, ActivityFieldsError> =>
    token ? sendOnce(req, token) : Effect.fail(expired);
  return withToken(auth.getAccessToken()).pipe(
    Effect.flatMap((first) =>
      first.status !== 401
        ? Effect.succeed(first)
        : Effect.promise(() => auth.refreshAccessToken()).pipe(
            Effect.flatMap((ok) => withToken(ok ? auth.getAccessToken() : null)),
          ),
    ),
    Effect.flatMap((answer): Effect.Effect<unknown, ActivityFieldsError> => {
      if (answer.status === 401) return Effect.fail(expired);
      if (answer.status >= 200 && answer.status < 300) return Effect.succeed(answer.body);
      return Effect.fail(
        new FieldsRejected({
          httpStatus: answer.status,
          message: `intervals.icu refused ${req.method} ${req.url.replace(PROXY_BASE, '')} (${answer.status})`,
        }),
      );
    }),
  );
}

export class IntervalsIcuActivityFieldsService {
  /** Field codes known to exist for this athlete, so one session asks once. */
  private defined = new Set<string>();

  /** Write `fields` onto `activityId` in one PUT. */
  writeFields(
    activityId: string,
    fields: Readonly<Record<string, number>>,
    auth: ActivityUploadAuth,
  ): Effect.Effect<ActivityFieldsWritten, ActivityFieldsError> {
    return Effect.suspend(() => {
      if (activityId === '' || Object.keys(fields).length === 0) return Effect.succeed('skipped' as const);
      return send({ method: 'PUT', url: activityFieldsUrl(activityId), body: fields }, auth).pipe(
        Effect.as('written' as const),
      );
    });
  }

  /** Define any estimate's field the athlete does not have yet. */
  ensureFields(
    estimates: readonly ActivityEstimate[],
    auth: ActivityUploadAuth,
  ): Effect.Effect<void, ActivityFieldsError> {
    return Effect.suspend(() => {
      const unknown = estimates.filter((e) => !this.defined.has(e.field));
      if (unknown.length === 0) return Effect.void;
      return send({ method: 'GET', url: CUSTOM_ITEMS_URL }, auth).pipe(
        Effect.flatMap((items) => {
          const present = definedFieldCodes(items);
          for (const code of present) this.defined.add(code);
          const missing = unknown.filter((e) => !present.has(e.field));
          return Effect.forEach(missing, (e) =>
            send({ method: 'POST', url: CUSTOM_ITEMS_URL, body: activityFieldDefinition(e) }, auth).pipe(
              Effect.tap(() => Effect.sync(() => this.defined.add(e.field))),
            ),
          );
        }),
        Effect.asVoid,
      );
    });
  }

  /** D2 — define missing fields, then one PUT with every estimate's value. */
  writeEstimates(
    activityId: string,
    estimates: readonly ActivityEstimate[],
    auth: ActivityUploadAuth,
  ): Effect.Effect<ActivityFieldsWritten, ActivityFieldsError> {
    const fields = activityFieldMap(estimates);
    if (activityId === '' || Object.keys(fields).length === 0) return Effect.succeed('skipped');
    return this.ensureFields(estimates, auth).pipe(Effect.zipRight(this.writeFields(activityId, fields, auth)));
  }
}

export const intervalsIcuActivityFieldsService = new IntervalsIcuActivityFieldsService();
