/**
 * Writes computed values (#1761 VO2max, #1762 FTP) onto an intervals.icu
 * activity after its FIT upload succeeded.
 *
 * ```
 * PUT {PROXY_BASE}/api/v1/activity/{id}
 * Authorization: Bearer <access token>
 * Content-Type: application/json
 * { "VirtualRowVO2max": 52.3, "VirtualRowFTP": 232 }
 * ```
 *
 * One PUT carries every field, so two estimates never race on one activity.
 * The keys are intervals.icu custom activity field codes. A failure here is a
 * tagged value for the caller to log; it never touches the upload's outcome.
 * `ACTIVITY:WRITE` is already requested at sign-in.
 */
import { Data, Effect } from 'effect';
import { PROXY_BASE } from './authService';
import type { ActivityUploadAuth } from './intervalsIcuActivityService';

/** No usable token, or still 401 after one refresh. */
export class FieldsAuthExpired extends Data.TaggedError('FieldsAuthExpired')<{
  readonly message: string;
}> {}

/** The request never got an answer. */
export class FieldsUnreachable extends Data.TaggedError('FieldsUnreachable')<{
  readonly message: string;
}> {}

/** intervals.icu answered and refused the write. */
export class FieldsRejected extends Data.TaggedError('FieldsRejected')<{
  readonly message: string;
  readonly httpStatus: number;
}> {}

export type ActivityFieldsError = FieldsAuthExpired | FieldsUnreachable | FieldsRejected;

/** What the write did: `skipped` when there was nothing to send. */
export type ActivityFieldsWritten = 'written' | 'skipped';

type Attempt = 'ok' | 'unauthorized';

const EXPIRED = 'Your intervals.icu session expired — sign in again.';

export const activityFieldsUrl = (activityId: string): string =>
  `${PROXY_BASE}/api/v1/activity/${encodeURIComponent(activityId)}`;

const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

function put(
  activityId: string,
  fields: Readonly<Record<string, number>>,
  token: string,
): Effect.Effect<Attempt, FieldsUnreachable | FieldsRejected> {
  return Effect.tryPromise({
    try: () =>
      fetch(activityFieldsUrl(activityId), {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      }),
    catch: (cause) =>
      new FieldsUnreachable({ message: `Could not reach intervals.icu: ${describeCause(cause)}` }),
  }).pipe(Effect.flatMap(interpret));
}

function interpret(response: Response): Effect.Effect<Attempt, FieldsRejected> {
  if (response.status === 401) return Effect.succeed('unauthorized');
  if (response.ok) return Effect.succeed('ok');
  return Effect.fail(
    new FieldsRejected({
      httpStatus: response.status,
      message: `intervals.icu refused the activity fields (${response.status})`,
    }),
  );
}

export class IntervalsIcuActivityFieldsService {
  /** Write `fields` onto `activityId` in one PUT, refreshing the token once on 401. */
  writeFields(
    activityId: string,
    fields: Readonly<Record<string, number>>,
    auth: ActivityUploadAuth,
  ): Effect.Effect<ActivityFieldsWritten, ActivityFieldsError> {
    return Effect.suspend(() => {
      if (activityId === '' || Object.keys(fields).length === 0) return Effect.succeed('skipped' as const);
      const withToken = (token: string | null): Effect.Effect<Attempt, ActivityFieldsError> =>
        token ? put(activityId, fields, token) : Effect.fail(new FieldsAuthExpired({ message: EXPIRED }));
      return withToken(auth.getAccessToken()).pipe(
        Effect.flatMap((first) =>
          first === 'ok'
            ? Effect.succeed(first)
            : Effect.promise(() => auth.refreshAccessToken()).pipe(
                Effect.flatMap((ok) => withToken(ok ? auth.getAccessToken() : null)),
              ),
        ),
        Effect.flatMap((attempt) =>
          attempt === 'ok'
            ? Effect.succeed('written' as const)
            : Effect.fail(new FieldsAuthExpired({ message: EXPIRED })),
        ),
      );
    });
  }
}

export const intervalsIcuActivityFieldsService = new IntervalsIcuActivityFieldsService();
