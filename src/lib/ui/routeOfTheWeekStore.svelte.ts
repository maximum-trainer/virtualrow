/**
 * #1654 FR9 — which catalogue course is this week's Route of the week, for
 * the badge on the Routes screen. Loads the Worker's current week once, on
 * first use; until then, and on a build without the Worker, it answers false.
 */
import { Either, type Effect } from 'effect';
import { RouteOfTheWeekService, type RouteOfTheWeekCurrent, type RouteOfTheWeekError } from '../adapters/routeOfTheWeekService';
import { runEither } from '../entry/runEffect';

export interface RouteOfTheWeekStoreDeps {
  readonly load: () => Effect.Effect<RouteOfTheWeekCurrent, RouteOfTheWeekError>;
  readonly enabled: () => boolean;
}

export class RouteOfTheWeekStore {
  #courseId = $state<string | null>(null);
  #started = false;
  readonly #deps: RouteOfTheWeekStoreDeps;

  constructor(deps: RouteOfTheWeekStoreDeps) {
    this.#deps = deps;
  }

  load(): Promise<void> {
    if (this.#started || !this.#deps.enabled()) return Promise.resolve();
    this.#started = true;
    return runEither(this.#deps.load()).then((result) => {
      if (Either.isRight(result)) this.#courseId = result.right.current.routeId;
    });
  }

  /** True for this week's course (a rownative id, or a route imported from it). */
  isCurrent(route: { readonly source?: string | undefined; readonly externalId?: string | undefined } | string | undefined): boolean {
    if (this.#courseId === null || route === undefined) return false;
    if (typeof route === 'string') return route === this.#courseId;
    return route.source === 'rownative' && route.externalId === this.#courseId;
  }
}

const service = new RouteOfTheWeekService();
export const routeOfTheWeekStore = new RouteOfTheWeekStore({ load: () => service.current(), enabled: () => service.available });
