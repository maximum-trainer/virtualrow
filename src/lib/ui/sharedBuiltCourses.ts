/**
 * #1713 — built courses in the app: the one service, the course-file import
 * (FR1) and the sign-in check (FR9).
 *
 * At every sign-in, and at start for a rower already signed in, the Worker
 * lists this account's built courses: it re-queues the ones whose bundle is
 * missing or stale, and the ready ones are fetched into the bundle cache in
 * the background, so their scenery is there before the rower picks one.
 * Nothing waits on it, and a failure only means the next row goes live.
 */
import { Effect } from 'effect';
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService, type AuthEvent } from '../adapters/authService';
import {
  BuiltCourseService,
  builtCourseId,
  type BuiltCourseError,
  type BuiltCourseStatus,
} from '../adapters/builtCourseService';
import { landscapeBundleLoader, type LandscapeBundleSource } from '../adapters/landscapeBundleLoader';
import { awaitAccessToken } from '../adapters/profileSync';
import type { WaterRoute } from '../types/index';
import { recordTelemetry } from '../utils/sceneTelemetryLog';

let service: BuiltCourseService | null = null;

export function sharedBuiltCourseService(): BuiltCourseService {
  if (service) return service;
  service = new BuiltCourseService({ baseUrl: readApiBaseUrl(), getToken: () => awaitAccessToken(authService) });
  return service;
}

/** The import's failure: the Worker's (refused, signed out, unreachable) or the route import's. */
export type BuiltCourseImportError = BuiltCourseError | { readonly _tag: 'BuiltCourseImportFailed'; readonly message: string };

export interface BuiltCourseImportDeps {
  readonly courses: Pick<BuiltCourseService, 'register'>;
  readonly rownative: { importBuiltCourse(course: Readonly<Record<string, unknown>>, courseId: string): Promise<WaterRoute> };
  readonly record?: (kind: string, detail?: Record<string, unknown>) => void;
}

/**
 * FR1 — register the picked file with the Worker (which queues its bake), then
 * import it as `built-<courseKey>`. Records `built-course:import` with the
 * outcome and, for a refusal, its reason code only (D6-a).
 */
export function importBuiltCourseFile(text: string, deps: BuiltCourseImportDeps): Effect.Effect<WaterRoute, BuiltCourseImportError> {
  const record = deps.record ?? recordTelemetry;
  return deps.courses.register(text).pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        record('built-course:import', {
          outcome: 'refused',
          reason: error._tag === 'BuiltCourseRefused' ? error.reason : error._tag === 'BuiltCourseSignedOut' ? 'signed-out' : 'unreachable',
        }),
      ),
    ),
    Effect.tap(() => Effect.sync(() => record('built-course:import', { outcome: 'ok' }))),
    Effect.flatMap((registered): Effect.Effect<WaterRoute, BuiltCourseImportError> =>
      Effect.tryPromise({
        try: () => deps.rownative.importBuiltCourse(registered.course, builtCourseId(registered.courseKey)),
        catch: (err) => ({ _tag: 'BuiltCourseImportFailed' as const, message: err instanceof Error ? err.message : 'Import failed.' }),
      }),
    ),
  );
}

export interface BuiltCourseSessionDeps {
  readonly auth: { readonly isAuthenticated: boolean; subscribe(listener: (event: AuthEvent) => void): () => void };
  readonly courses: Pick<BuiltCourseService, 'status' | 'available'>;
  readonly bundles: Pick<LandscapeBundleSource, 'load'>;
  readonly now?: () => number;
  readonly record?: (kind: string, detail?: Record<string, unknown>) => void;
}

/** FR9 — one sign-in check: the states, then the ready bundles into the cache. Counts only in telemetry (D6-a). */
export function builtCourseSignInCheck(deps: BuiltCourseSessionDeps): Effect.Effect<readonly BuiltCourseStatus[], BuiltCourseError> {
  const now = deps.now ?? Date.now;
  const record = deps.record ?? recordTelemetry;
  const started = now();
  return deps.courses.status().pipe(
    Effect.tap((courses) =>
      Effect.sync(() => {
        const count = (state: string) => courses.filter((c) => c.state === state).length;
        record('built-course:signin-check', {
          ready: count('ready'),
          queued: count('queued'),
          stale: count('stale'),
          missing: count('missing'),
          failed: count('failed'),
          checkMs: Math.round(now() - started),
        });
        for (const course of courses) {
          if (course.state === 'ready') void deps.bundles.load(builtCourseId(course.courseKey)).catch(() => undefined);
        }
      }),
    ),
  );
}

/** Tie the sign-in check to the session. Call once from the root layout; returns the unsubscribe. */
export function startBuiltCourseSession(
  deps: BuiltCourseSessionDeps = { auth: authService, courses: sharedBuiltCourseService(), bundles: landscapeBundleLoader },
): () => void {
  const baseUrl = readApiBaseUrl();
  if (deps.bundles === landscapeBundleLoader) {
    landscapeBundleLoader.setPrivateBundles(baseUrl ? { baseUrl, getToken: () => awaitAccessToken(authService) } : null);
  }
  if (!deps.courses.available) return () => undefined;
  const check = () => void Effect.runPromise(Effect.either(builtCourseSignInCheck(deps)));
  const stop = deps.auth.subscribe((event) => {
    if (event === 'signed-in') check();
  });
  if (deps.auth.isAuthenticated) check();
  return stop;
}
