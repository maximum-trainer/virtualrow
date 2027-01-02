/**
 * `seen-buildings` — fetch a course's buildings file. One request a course a
 * page; without the file, or with one this app cannot read, the scene keeps
 * the bundle's buildings.
 */
import { Data, Effect } from 'effect';
import { courseBuildingsUrl, parseCourseBuildings, type CourseBuildingsFile } from './courseBuildings';
import { landscapeBundlesEnabled } from './landscapeBundleLoader';

export class CourseBuildingsUnavailable extends Data.TaggedError('CourseBuildingsUnavailable')<{
  readonly reason: 'off' | 'missing' | 'unreachable' | 'malformed';
}> {}

/** The landscape waits no longer than this for the file. */
export const COURSE_BUILDINGS_WAIT_MS = 3_000;

export interface CourseBuildingsLoaderOptions {
  readonly fetchImpl?: typeof fetch;
  readonly baseUrl?: string;
  readonly waitMs?: number;
  /** Asked on each load; false answers without a request. */
  readonly enabled?: () => boolean;
}

const gone = (reason: CourseBuildingsUnavailable['reason']) => () => new CourseBuildingsUnavailable({ reason });

export class CourseBuildingsLoader {
  private readonly loaded = new Map<string, CourseBuildingsFile>();

  private readonly options: CourseBuildingsLoaderOptions;

  constructor(options: CourseBuildingsLoaderOptions = {}) {
    this.options = options;
  }

  load(courseId: string): Effect.Effect<CourseBuildingsFile, CourseBuildingsUnavailable> {
    const { baseUrl, fetchImpl = (input, init) => globalThis.fetch(input, init), enabled = landscapeBundlesEnabled, waitMs = COURSE_BUILDINGS_WAIT_MS } = this.options;
    if (!enabled()) return Effect.fail(gone('off')());
    const have = this.loaded.get(courseId);
    if (have) return Effect.succeed(have);
    return Effect.tryPromise({ try: (signal) => fetchImpl(courseBuildingsUrl(courseId, baseUrl), { credentials: 'omit', signal }), catch: gone('unreachable') }).pipe(
      Effect.filterOrFail((response) => response.ok, gone('missing')),
      Effect.flatMap((response) => Effect.tryPromise({ try: (): Promise<unknown> => response.json(), catch: gone('malformed') })),
      Effect.map((raw) => parseCourseBuildings(raw, courseId)),
      Effect.filterOrFail((file) => file !== null, gone('malformed')),
      Effect.timeoutFail({ duration: waitMs, onTimeout: gone('unreachable') }),
      Effect.tap((file) => Effect.sync(() => this.loaded.set(courseId, file))),
    );
  }
}
