/**
 * The scenery status of each catalogue course, for the route map and cards.
 *
 * Loads the published landscape bundle index once, on first use. Until it has
 * loaded, and in builds that do not look for bundles (local, Playwright), it
 * answers null and the UI shows no status.
 */
import { Either, type Effect } from 'effect';
import { sceneryStatusOf, type BundleIndexEntry, type SceneryStatus } from '../domain/sceneryStatus';
import { fetchLandscapeIndex, type LandscapeIndexUnavailable } from '../adapters/landscapeBundleIndex';
import { landscapeBundlesEnabled } from '../adapters/landscapeBundleLoader';
import { runEither } from '../entry/runEffect';

/** The course id of a route that a bundle can belong to. */
export interface SceneryStatusSubject {
  readonly source?: string | undefined;
  readonly externalId?: string | undefined;
}

export interface SceneryStatusStoreDeps {
  readonly load: () => Effect.Effect<ReadonlyMap<string, BundleIndexEntry>, LandscapeIndexUnavailable>;
  readonly enabled: () => boolean;
}

export class SceneryStatusStore {
  #entries = $state<ReadonlyMap<string, BundleIndexEntry> | null>(null);
  #started = false;
  readonly #deps: SceneryStatusStoreDeps;

  constructor(deps: SceneryStatusStoreDeps) {
    this.#deps = deps;
  }

  /** Start the one load. A failed load leaves the store empty for this page load. */
  load(): Promise<void> {
    if (this.#started || !this.#deps.enabled()) return Promise.resolve();
    this.#started = true;
    return runEither(this.#deps.load()).then((result) => {
      if (Either.isRight(result)) this.#entries = result.right;
    });
  }

  /** The status of a rownative course by id, or null while unknown. */
  forCourse(courseId: string | undefined): SceneryStatus | null {
    if (!courseId || !this.#entries) return null;
    return sceneryStatusOf(this.#entries.get(courseId));
  }

  /**
   * #1574 D1-a — whether a guest may row this course: the index lists a
   * bundle with at least one baked layer. False until the index has loaded.
   */
  isPreBaked(courseId: string | undefined): boolean {
    const status = this.forCourse(courseId);
    return status !== null && status.kind !== 'generic';
  }

  /** The status of a route, or null for routes no bundle can cover (own imports). */
  forRoute(route: SceneryStatusSubject): SceneryStatus | null {
    return route.source === 'rownative' ? this.forCourse(route.externalId) : null;
  }
}

export const sceneryStatusStore = new SceneryStatusStore({
  load: () => fetchLandscapeIndex(),
  enabled: landscapeBundlesEnabled,
});
