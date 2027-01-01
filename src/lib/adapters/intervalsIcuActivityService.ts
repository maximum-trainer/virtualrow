/**
 * Uploads a completed row to intervals.icu as a FIT activity (issue #221, R3).
 *
 * ```
 * POST {PROXY_BASE}/api/v1/athlete/0/activities
 *      ?name=<route>&description=<...>&external_id=virtualrow-<session id>
 * Authorization: Bearer <access token>
 * Content-Type: multipart/form-data   (file part, "<name>.fit")
 * ```
 *
 * Athlete `0` means "the authenticated athlete", which sidesteps the `i{id}`
 * fallback the events endpoint needs. `ACTIVITY:WRITE` is already among the
 * scopes requested at login, so no consent change is required.
 *
 * The multipart POST was verified end to end through the CORS proxy before
 * this shipped; see MaximumTrainer/MaximumTrainer_Redux#359 for what the
 * worker does and does not do.
 */
import { Data, Effect } from 'effect';
import type { WorkoutSession } from '../types/index';
import { PROXY_BASE } from './authService';
import { activityFileName } from '../utils/exporters';
import { activityDescription, type ActivityEstimate } from '../domain/activityEstimates';

const ACTIVITIES_PATH = '/api/v1/athlete/0/activities';
const ACTIVITY_BASE_URL = 'https://intervals.icu/activities';

/** A row intervals.icu now holds, whether this attempt created it or an earlier one did. */
export interface ActivityUploaded {
  readonly status: 'uploaded' | 'already-uploaded';
  readonly activityId: string;
  readonly activityUrl: string;
}

/** Guest and demo rows never leave the browser (agents.md §4). */
export class GuestRowNotUploaded extends Data.TaggedError('GuestRowNotUploaded')<{
  readonly message: string;
}> {}

/** No usable token, or intervals.icu still said 401 after one refresh. */
export class UploadAuthExpired extends Data.TaggedError('UploadAuthExpired')<{
  readonly message: string;
}> {}

/** The request never got an answer: offline, DNS, CORS, proxy down. Retryable. */
export class UploadUnreachable extends Data.TaggedError('UploadUnreachable')<{
  readonly message: string;
}> {}

/** intervals.icu answered and refused the file. */
export class UploadRejected extends Data.TaggedError('UploadRejected')<{
  readonly message: string;
  readonly httpStatus: number;
}> {}

/** Every way an upload can fail. None of them is thrown (#892 FR3). */
export type ActivityUploadError =
  | GuestRowNotUploaded
  | UploadAuthExpired
  | UploadUnreachable
  | UploadRejected;

/**
 * The auth surface an upload needs. `AuthService` satisfies it structurally,
 * so the composition root passes the real service and a test passes a stub.
 * Still Promise-shaped: `authService` moves to Effect in its own phase.
 */
export interface ActivityUploadAuth {
  getAccessToken(): string | null;
  refreshAccessToken(): Promise<boolean>;
}

const EXPIRED_MESSAGE = 'Your intervals.icu session expired — sign in again.';
const authExpired = () => new UploadAuthExpired({ message: EXPIRED_MESSAGE });

/** intervals.icu returns the created activity, sometimes wrapped in an array. */
interface RawActivityResponse {
  id?: string | number;
  error?: string;
  message?: string;
}

function externalId(session: WorkoutSession): string {
  return `virtualrow-${session.id}`;
}

function activityUrl(activityId: string): string {
  return `${ACTIVITY_BASE_URL}/${activityId}`;
}

/** #1410 (RR-13) FR5 — a race names the activity; otherwise the route does. */
export const activityName = (session: WorkoutSession): string => session.race?.title ?? session.routeName;

/** #1761 / #1762 — the base line, then one line per computed estimate. */
export const uploadDescription = (
  session: WorkoutSession,
  estimates: readonly ActivityEstimate[] = [],
): string => activityDescription(`Rowed in VirtualRow on ${session.routeName}.`, estimates);

function uploadUrl(session: WorkoutSession, estimates: readonly ActivityEstimate[]): string {
  const params = new URLSearchParams({
    name: activityName(session),
    description: uploadDescription(session, estimates),
    external_id: externalId(session),
  });
  return `${PROXY_BASE}${ACTIVITIES_PATH}?${params.toString()}`;
}

function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** Read the activity id and any message out of a response body, whatever its shape. */
function parseBody(text: string): { id: string; message: string } {
  try {
    const parsed: RawActivityResponse | RawActivityResponse[] = JSON.parse(text);
    const activity = Array.isArray(parsed) ? parsed[0] : parsed;
    return {
      id: activity?.id === undefined ? '' : String(activity.id),
      message: activity?.error ?? activity?.message ?? text,
    };
  } catch {
    return { id: '', message: text };
  }
}

/** An unreadable body reads as empty, as before: the status still tells the story. */
const readText = (response: Response): Effect.Effect<string> =>
  Effect.tryPromise(() => response.text()).pipe(Effect.orElseSucceed(() => ''));

/** One round-trip to the endpoint, before the caller decides what it means. */
type UploadAttempt =
  | { kind: 'uploaded'; activityId: string }
  | { kind: 'duplicate'; activityId: string }
  | { kind: 'unauthorized' };

export class IntervalsIcuActivityService {
  /**
   * Activity ids for sessions already uploaded in this browser session, so a
   * second click cannot create a second activity (AC3.3). The durable record
   * is the local workout store, which keeps the same id across a reload.
   */
  private uploadedActivityIds = new Map<string, string>();

  /**
   * Upload `fileBytes` as the activity for `session` (#892 Phase 2 reference
   * adapter).
   *
   * Returns a description of the upload; nothing is sent until it is run.
   * Every failure is a tagged value in the error channel, never a throw.
   * Nothing is recorded as uploaded unless intervals.icu accepted it, so a
   * failed attempt stays retryable and the retry rebuilds the file from the
   * session rather than resending a partial body (AC3.6).
   */
  uploadActivity(
    session: WorkoutSession,
    fileBytes: Uint8Array,
    auth: ActivityUploadAuth,
    estimates: readonly ActivityEstimate[] = [],
  ): Effect.Effect<ActivityUploaded, ActivityUploadError> {
    return Effect.suspend(() => {
      if (session.isGuest) {
        return Effect.fail(
          new GuestRowNotUploaded({ message: 'Guest rows are not uploaded to intervals.icu.' }),
        );
      }

      const alreadyUploaded = this.uploadedActivityIds.get(session.id);
      if (alreadyUploaded !== undefined) {
        return Effect.succeed(uploaded('already-uploaded', alreadyUploaded));
      }

      return this.postWithOneRefresh(session, fileBytes, auth, estimates).pipe(
        Effect.map((attempt) => this.record(session, attempt)),
      );
    });
  }

  private postWithOneRefresh(
    session: WorkoutSession,
    fileBytes: Uint8Array,
    auth: ActivityUploadAuth,
    estimates: readonly ActivityEstimate[],
  ): Effect.Effect<Exclude<UploadAttempt, { kind: 'unauthorized' }>, ActivityUploadError> {
    const withToken = (
      token: string | null,
    ): Effect.Effect<UploadAttempt, ActivityUploadError> =>
      token ? this.post(session, fileBytes, token, estimates) : Effect.fail(authExpired());

    return withToken(auth.getAccessToken()).pipe(
      Effect.flatMap((first) => {
        if (first.kind !== 'unauthorized') return Effect.succeed(first);
        return Effect.promise(() => auth.refreshAccessToken()).pipe(
          Effect.flatMap((refreshed) => withToken(refreshed ? auth.getAccessToken() : null)),
          Effect.flatMap((second) =>
            second.kind === 'unauthorized' ? Effect.fail(authExpired()) : Effect.succeed(second),
          ),
        );
      }),
    );
  }

  private record(
    session: WorkoutSession,
    attempt: Exclude<UploadAttempt, { kind: 'unauthorized' }>,
  ): ActivityUploaded {
    this.uploadedActivityIds.set(session.id, attempt.activityId);
    return uploaded(attempt.kind === 'duplicate' ? 'already-uploaded' : 'uploaded', attempt.activityId);
  }

  private post(
    session: WorkoutSession,
    fileBytes: Uint8Array,
    token: string,
    estimates: readonly ActivityEstimate[],
  ): Effect.Effect<UploadAttempt, UploadUnreachable | UploadRejected> {
    return Effect.tryPromise({
      try: () => {
        const form = new FormData();
        const blob = new Blob([fileBytes as BlobPart], { type: 'application/octet-stream' });
        form.append('file', blob, activityFileName(session));
        return fetch(uploadUrl(session, estimates), {
          method: 'POST',
          // No Content-Type: the browser must set it so the multipart boundary
          // matches the body it generated.
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
      },
      catch: (cause) =>
        new UploadUnreachable({ message: `Could not reach intervals.icu: ${describeCause(cause)}` }),
    }).pipe(Effect.flatMap(interpret));
  }
}

function uploaded(status: ActivityUploaded['status'], activityId: string): ActivityUploaded {
  return { status, activityId, activityUrl: activityUrl(activityId) };
}

function interpret(response: Response): Effect.Effect<UploadAttempt, UploadRejected> {
  if (response.status === 401) return Effect.succeed({ kind: 'unauthorized' });

  return readText(response).pipe(
    Effect.flatMap((text) => {
      const { id, message } = parseBody(text);
      if (response.ok) return Effect.succeed<UploadAttempt>({ kind: 'uploaded', activityId: id });
      // intervals.icu rejects a repeat external_id rather than duplicating the row.
      if (/duplicate|already exists/i.test(message)) {
        return Effect.succeed<UploadAttempt>({ kind: 'duplicate', activityId: id });
      }
      return Effect.fail(
        new UploadRejected({
          httpStatus: response.status,
          message: `intervals.icu rejected the upload (${response.status})${message ? `: ${message}` : ''}`,
        }),
      );
    }),
  );
}

export const intervalsIcuActivityService = new IntervalsIcuActivityService();
