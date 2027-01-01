/**
 * #1713 — the client of the Worker's built-course routes.
 *
 * A rownative built course (rownative/courses#34) is private, so its
 * pre-baked scenery cannot sit on Pages beside the catalogue's. The rower
 * imports the course file they downloaded from rownative's My courses (FR1,
 * D1-a); this registers it with the Worker, which queues it for the
 * user-bundles bake and later serves the bundle to this account only (FR7,
 * D3-a). `status()` is the sign-in check (FR9).
 *
 * Effect-based with tagged errors (#892): the UI tells a refused file (show
 * the reason) from a signed-out rower or an unreachable Worker.
 */
import { Data, Effect } from 'effect';

/** The id a built course's route and bundle carry: `built-<courseKey>`. */
export const BUILT_COURSE_PREFIX = 'built-';
const COURSE_KEY = /^[0-9a-f]{64}$/;
/** The Worker refuses more (builtCourses.ts MAX_COURSE_BYTES); checked here too so nothing large is sent. */
export const MAX_COURSE_FILE_BYTES = 256 * 1024;

export const builtCourseId = (courseKey: string): string => `${BUILT_COURSE_PREFIX}${courseKey}`;

/** The course key of a `built-<key>` id, or null for any other id. */
export const courseKeyOf = (courseId: string): string | null => {
  if (!courseId.startsWith(BUILT_COURSE_PREFIX)) return null;
  const key = courseId.slice(BUILT_COURSE_PREFIX.length);
  return COURSE_KEY.test(key) ? key : null;
};

export type BuiltCourseState = 'ready' | 'queued' | 'stale' | 'failed' | 'missing';

export interface BuiltCourseStatus {
  readonly courseKey: string;
  readonly name: string;
  readonly state: BuiltCourseState;
}

export interface RegisteredCourse {
  readonly courseKey: string;
  readonly state: BuiltCourseState;
  /** The parsed course file, for the import. */
  readonly course: Readonly<Record<string, unknown>>;
}

/** Not signed in, or the Worker refused the sign-in. */
export class BuiltCourseSignedOut extends Data.TaggedError('BuiltCourseSignedOut')<{ readonly message: string }> {}
/** The file is not a rownative course; `reason` is the short code for telemetry (schema, size, json). */
export class BuiltCourseRefused extends Data.TaggedError('BuiltCourseRefused')<{
  readonly message: string;
  readonly reason: string;
}> {}
/** No Worker, the network, or a 5xx. */
export class BuiltCourseUnreachable extends Data.TaggedError('BuiltCourseUnreachable')<{ readonly message: string }> {}

export type BuiltCourseError = BuiltCourseSignedOut | BuiltCourseRefused | BuiltCourseUnreachable;

export interface BuiltCourseServiceOptions {
  readonly baseUrl: string | null;
  /** The athlete's intervals.icu bearer; null when signed out. */
  readonly getToken: () => Promise<string | null>;
  readonly fetch?: typeof fetch;
}

const STATES: readonly BuiltCourseState[] = ['ready', 'queued', 'stale', 'failed', 'missing'];
const isState = (v: unknown): v is BuiltCourseState => typeof v === 'string' && STATES.some((s) => s === v);
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

const FRIENDLY: Readonly<Record<string, string>> = {
  'invalid-name': 'The course has no name.',
  'invalid-polygons': 'The course needs at least a start and a finish gate, each with three points.',
  'invalid-path': 'The course path is not a list of points.',
  'invalid-course': 'This file is not a rownative course.',
  'too-large': 'The course file is too large.',
};

const asStatus = (v: unknown): BuiltCourseStatus | null => {
  if (!isRecord(v)) return null;
  const courseKey = v['courseKey'];
  const name = v['name'];
  const state = v['state'];
  if (typeof courseKey !== 'string' || !COURSE_KEY.test(courseKey) || typeof name !== 'string' || !isState(state)) return null;
  return { courseKey, name, state };
};

/** Read a course file the rower picked: JSON, an object with a name and gates, not too large. */
export const readCourseFile = (text: string): Effect.Effect<Readonly<Record<string, unknown>>, BuiltCourseRefused> => {
  if (new TextEncoder().encode(text).byteLength > MAX_COURSE_FILE_BYTES) {
    return Effect.fail(new BuiltCourseRefused({ message: FRIENDLY['too-large'] ?? 'Too large.', reason: 'size' }));
  }
  return Effect.try({
    try: (): unknown => JSON.parse(text),
    catch: () => new BuiltCourseRefused({ message: 'This file is not JSON. Download the course from rownative as JSON.', reason: 'json' }),
  }).pipe(
    Effect.flatMap((raw) =>
      isRecord(raw) && typeof raw['name'] === 'string' && Array.isArray(raw['polygons'])
        ? Effect.succeed(raw)
        : Effect.fail(new BuiltCourseRefused({ message: FRIENDLY['invalid-course'] ?? 'Not a course.', reason: 'schema' })),
    ),
  );
};

export class BuiltCourseService {
  private readonly baseUrl: string | null;
  private readonly getToken: () => Promise<string | null>;
  private readonly doFetch: typeof fetch;

  constructor(options: BuiltCourseServiceOptions) {
    this.baseUrl = options.baseUrl ? options.baseUrl.replace(/\/+$/, '') : null;
    this.getToken = options.getToken;
    this.doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  }

  /** Whether this build talks to a Worker at all. */
  get available(): boolean {
    return this.baseUrl !== null;
  }

  private request(method: string, path: string, body?: string): Effect.Effect<Response, BuiltCourseError> {
    const base = this.baseUrl;
    if (!base) return Effect.fail(new BuiltCourseUnreachable({ message: 'This build has no virtualrow server.' }));
    return Effect.tryPromise({
      try: () => this.getToken(),
      catch: () => new BuiltCourseSignedOut({ message: 'Sign in to add your own courses.' }),
    }).pipe(
      Effect.flatMap((token): Effect.Effect<string, BuiltCourseError> =>
        token
          ? Effect.succeed(token)
          : Effect.fail(new BuiltCourseSignedOut({ message: 'Sign in to add your own courses.' })),
      ),
      Effect.flatMap((token): Effect.Effect<Response, BuiltCourseError> =>
        Effect.tryPromise({
          try: () =>
            this.doFetch(`${base}${path}`, {
              method,
              headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
              ...(body ? { body } : {}),
            }),
          catch: (err) => new BuiltCourseUnreachable({ message: err instanceof Error ? err.message : String(err) }),
        }),
      ),
      Effect.flatMap((res): Effect.Effect<Response, BuiltCourseError> => {
        if (res.status === 401) return Effect.fail(new BuiltCourseSignedOut({ message: 'Your sign-in has expired. Sign in again.' }));
        if (res.status >= 500) return Effect.fail(new BuiltCourseUnreachable({ message: `The server answered ${res.status}.` }));
        return Effect.succeed(res);
      }),
    );
  }

  private json(res: Response): Effect.Effect<unknown, BuiltCourseUnreachable> {
    return Effect.tryPromise({
      try: (): Promise<unknown> => res.json(),
      catch: () => new BuiltCourseUnreachable({ message: 'The server sent an unreadable answer.' }),
    });
  }

  /** Register a course file with the Worker (FR1, FR2); it is queued for the bake. */
  register(text: string): Effect.Effect<RegisteredCourse, BuiltCourseError> {
    return readCourseFile(text).pipe(
      Effect.flatMap((course) =>
        this.request('POST', '/api/me/built-courses', JSON.stringify({ course })).pipe(
          Effect.flatMap((res) => Effect.map(this.json(res), (body) => ({ res, body }))),
          Effect.flatMap(({ res, body }): Effect.Effect<RegisteredCourse, BuiltCourseError> => {
            const error = isRecord(body) && typeof body['error'] === 'string' ? body['error'] : null;
            if (!res.ok) {
              return Effect.fail(
                new BuiltCourseRefused({
                  message: (error && FRIENDLY[error]) ?? 'This file is not a rownative course.',
                  reason: res.status === 413 ? 'size' : 'schema',
                }),
              );
            }
            const courseKey = isRecord(body) ? body['courseKey'] : null;
            const state = isRecord(body) ? body['state'] : null;
            if (typeof courseKey !== 'string' || !COURSE_KEY.test(courseKey) || !isState(state)) {
              return Effect.fail(new BuiltCourseUnreachable({ message: 'The server sent an unexpected answer.' }));
            }
            return Effect.succeed({ courseKey, state, course });
          }),
        ),
      ),
    );
  }

  /** The sign-in check (FR9): this account's built courses and their bundles' states. */
  status(): Effect.Effect<readonly BuiltCourseStatus[], BuiltCourseError> {
    return this.request('GET', '/api/me/built-courses/status').pipe(
      Effect.flatMap((res) => this.json(res)),
      Effect.map((body) => {
        const courses = isRecord(body) && Array.isArray(body['courses']) ? body['courses'] : [];
        return courses.map(asStatus).filter((c): c is BuiltCourseStatus => c !== null);
      }),
    );
  }

  /** Remove a built course from this account (FR10). */
  remove(courseKey: string): Effect.Effect<void, BuiltCourseError> {
    return this.request('DELETE', `/api/me/built-courses/${encodeURIComponent(courseKey)}`).pipe(Effect.asVoid);
  }
}
