/**
 * Push a finished row to Strava (#417).
 *
 * The row's own FIT file (the same bytes intervals.icu and the download get)
 * goes to Strava's upload endpoint through the Worker proxy
 * (`/proxy/strava/uploads`), then the upload is polled until Strava has made
 * the activity. Strava processes uploads asynchronously: a fresh upload is
 * "Your activity is still being processed." for a second or two.
 *
 * Idempotent (FR: one row, one activity): every upload carries
 * `external_id = virtualrow-<session id>`. Strava refuses a second upload of
 * the same row with "duplicate of activity N", which this adapter reports as
 * `already-uploaded` with N's link rather than as an error, so a remounted
 * summary or a second device never makes a second activity.
 */

import { Data, Duration, Effect } from 'effect';
import type { WorkoutSession } from '../types/index';
import { activityFileName } from '../utils/exporters';

export class StravaNotLinked extends Data.TaggedError('StravaNotLinked')<{ readonly message: string }> {}
export class StravaUploadUnreachable extends Data.TaggedError('StravaUploadUnreachable')<{ readonly message: string }> {}
export class StravaUploadRejected extends Data.TaggedError('StravaUploadRejected')<{
  readonly httpStatus: number;
  readonly message: string;
}> {}

export type StravaPushError = StravaNotLinked | StravaUploadUnreachable | StravaUploadRejected;

export interface StravaPushed {
  /** `processing`: Strava took the file but had not finished when we stopped polling. */
  readonly status: 'uploaded' | 'already-uploaded' | 'processing';
  readonly activityUrl: string;
}

/** What the push needs from the Strava link. */
export interface StravaPushAuth {
  getFreshAccessToken(): Effect.Effect<string | null>;
  /** A new access token whatever the held one's expiry: used once after a 401 (01-01). */
  refreshAccessToken?(): Effect.Effect<string | null>;
}

export interface StravaPushServiceDeps {
  apiBaseUrl: string | null;
  fetch?: typeof fetch;
  /** Wait between status polls. Tests pass zero. */
  pollInterval?: Duration.DurationInput;
  /** Polls before reporting `processing`. */
  maxPolls?: number;
}

/** Strava's upload resource (POST response and GET status). */
export interface RawUpload {
  id?: number;
  id_str?: string;
  external_id?: string | null;
  error?: string | null;
  status?: string;
  activity_id?: number | null;
}

/** #1578 — what the caller may add to the activity. */
export interface StravaPushOptions {
  /** Plain text; Strava links a bare https URL in it. */
  readonly description?: string;
}

const DEFAULT_DESCRIPTION = 'Rowed on VirtualRow.';

const MY_ACTIVITIES_URL = 'https://www.strava.com/athlete/training';

export function stravaExternalId(session: Pick<WorkoutSession, 'id'>): string {
  return `virtualrow-${session.id}`;
}

export function stravaActivityUrl(activityId: number | string): string {
  return `https://www.strava.com/activities/${activityId}`;
}

/** The activity a "duplicate of" error points at, if it names one. */
export function duplicateActivityId(error: string | null | undefined): string | null {
  if (!error || !/duplicate/i.test(error)) return null;
  const match = /activities\/(\d+)/.exec(error) ?? /duplicate of (?:activity )?(\d+)/i.exec(error);
  return match?.[1] ?? null;
}

export function stravaActivityName(session: Pick<WorkoutSession, 'routeName'>): string {
  return `VirtualRow: ${session.routeName}`;
}

function parseUpload(text: string): RawUpload | null {
  try {
    const value: RawUpload = JSON.parse(text);
    return typeof value === 'object' && value !== null ? value : null;
  } catch {
    return null;
  }
}

/** One step of the upload's life, before the caller decides what it means. */
type UploadState =
  | { kind: 'done'; activityId: string }
  | { kind: 'duplicate'; activityId: string | null }
  | { kind: 'pending'; uploadId: string }
  | { kind: 'failed'; message: string };

export function classifyUpload(upload: RawUpload): UploadState {
  if (upload.activity_id) return { kind: 'done', activityId: String(upload.activity_id) };
  if (upload.error) {
    if (/duplicate/i.test(upload.error)) return { kind: 'duplicate', activityId: duplicateActivityId(upload.error) };
    return { kind: 'failed', message: upload.error };
  }
  const id = upload.id_str ?? (upload.id === undefined ? undefined : String(upload.id));
  return id ? { kind: 'pending', uploadId: id } : { kind: 'failed', message: 'Strava returned no upload id.' };
}

export class StravaPushService {
  #deps: StravaPushServiceDeps;
  /** Sessions already pushed in this page view, so a second call cannot upload twice. */
  #pushed = new Map<string, StravaPushed>();

  constructor(deps: StravaPushServiceDeps) {
    this.#deps = deps;
  }

  push(
    session: WorkoutSession,
    fileBytes: Uint8Array,
    auth: StravaPushAuth,
    options: StravaPushOptions = {},
  ): Effect.Effect<StravaPushed, StravaPushError> {
    return Effect.suspend(() => {
      const known = this.#pushed.get(session.id);
      if (known) return Effect.succeed<StravaPushed>({ ...known, status: 'already-uploaded' });
      if (!this.#deps.apiBaseUrl) {
        return Effect.fail(new StravaUploadUnreachable({ message: 'This build has no VirtualRow API to reach Strava through.' }));
      }
      return auth.getFreshAccessToken().pipe(
        Effect.flatMap((token) =>
          token
            ? this.#upload(session, fileBytes, token, options.description ?? DEFAULT_DESCRIPTION).pipe(
                // A 401 on a token the clock still calls good: one refresh, one retry.
                Effect.catchTag('StravaNotLinked', (refused) => this.#retryRefused(session, fileBytes, auth, options, refused)),
              )
            : Effect.fail(new StravaNotLinked({ message: 'Link your Strava account on your profile to push rows.' })),
        ),
        Effect.tap((pushed) => {
          if (pushed.status !== 'processing') this.#pushed.set(session.id, pushed);
        }),
      );
    });
  }

  #retryRefused(
    session: WorkoutSession,
    fileBytes: Uint8Array,
    auth: StravaPushAuth,
    options: StravaPushOptions,
    refused: StravaNotLinked,
  ): Effect.Effect<StravaPushed, StravaPushError> {
    const refresh = auth.refreshAccessToken?.() ?? Effect.succeed<string | null>(null);
    return refresh.pipe(
      Effect.flatMap((token) =>
        token ? this.#upload(session, fileBytes, token, options.description ?? DEFAULT_DESCRIPTION) : Effect.fail(refused),
      ),
    );
  }

  #base(): string {
    return (this.#deps.apiBaseUrl ?? '').replace(/\/+$/, '');
  }

  #fetch(): typeof fetch {
    return this.#deps.fetch ?? ((input, init) => fetch(input, init));
  }

  #upload(
    session: WorkoutSession,
    fileBytes: Uint8Array,
    token: string,
    description: string,
  ): Effect.Effect<StravaPushed, StravaPushError> {
    const doFetch = this.#fetch();
    return Effect.tryPromise({
      try: () => {
        const form = new FormData();
        form.append('file', new Blob([new Uint8Array(fileBytes)], { type: 'application/octet-stream' }), activityFileName(session));
        form.append('data_type', 'fit');
        form.append('external_id', stravaExternalId(session));
        form.append('name', stravaActivityName(session));
        form.append('description', description);
        // An indoor row: Strava files it under trainer activities.
        form.append('trainer', '1');
        // No Content-Type: the browser sets the multipart boundary.
        return doFetch(`${this.#base()}/proxy/strava/uploads`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
      },
      catch: (cause) => new StravaUploadUnreachable({ message: `Could not reach Strava: ${describe(cause)}` }),
    }).pipe(
      Effect.flatMap((res) => this.#read(res)),
      Effect.flatMap((upload) => this.#settle(classifyUpload(upload), token, this.#deps.maxPolls ?? 8)),
    );
  }

  #read(res: Response): Effect.Effect<RawUpload, StravaPushError> {
    const body: Effect.Effect<string> = Effect.tryPromise(() => res.text()).pipe(Effect.orElseSucceed(() => ''));
    return body.pipe(
      Effect.flatMap((text): Effect.Effect<RawUpload, StravaPushError> => {
        const upload = parseUpload(text);
        if (res.status === 401) {
          return Effect.fail(new StravaNotLinked({ message: 'Strava no longer accepts this link. Link Strava again on your profile.' }));
        }
        // A rejected file still comes back as an upload with `error` set.
        if (upload && (res.ok || upload.error)) return Effect.succeed(upload);
        return Effect.fail(
          new StravaUploadRejected({ httpStatus: res.status, message: `Strava rejected the upload (${res.status})${text ? `: ${text.slice(0, 200)}` : ''}` }),
        );
      }),
    );
  }

  #settle(state: UploadState, token: string, pollsLeft: number): Effect.Effect<StravaPushed, StravaPushError> {
    switch (state.kind) {
      case 'done':
        return Effect.succeed({ status: 'uploaded', activityUrl: stravaActivityUrl(state.activityId) });
      case 'duplicate':
        return Effect.succeed({
          status: 'already-uploaded',
          activityUrl: state.activityId ? stravaActivityUrl(state.activityId) : MY_ACTIVITIES_URL,
        });
      case 'failed':
        return Effect.fail(new StravaUploadRejected({ httpStatus: 200, message: state.message }));
      case 'pending':
        if (pollsLeft <= 0) return Effect.succeed({ status: 'processing', activityUrl: MY_ACTIVITIES_URL });
        return Effect.sleep(this.#deps.pollInterval ?? Duration.millis(1500)).pipe(
          Effect.flatMap(() =>
            Effect.tryPromise({
              try: () =>
                this.#fetch()(`${this.#base()}/proxy/strava/uploads/${state.uploadId}`, {
                  headers: { Authorization: `Bearer ${token}` },
                }),
              catch: (cause) => new StravaUploadUnreachable({ message: `Could not reach Strava: ${describe(cause)}` }),
            }),
          ),
          Effect.flatMap((res) => this.#read(res)),
          Effect.flatMap((upload) => this.#settle(classifyUpload(upload), token, pollsLeft - 1)),
        );
    }
  }
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
