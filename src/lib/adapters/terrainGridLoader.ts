/**
 * `terrain-heightmap` — fetch a course's terrain file. One request a course a
 * page; without the file, or with one this app cannot read, the scene keeps
 * the landscape's own 90 m grid.
 */
import { Data, Effect } from 'effect';
import { landscapeBundlesEnabled } from './landscapeBundleLoader';
import { parseTerrainGrid, terrainGridUrl, type TerrainGridFile } from './terrainGrid';

export class TerrainGridUnavailable extends Data.TaggedError('TerrainGridUnavailable')<{
  readonly reason: 'off' | 'missing' | 'unreachable' | 'malformed';
}> {}

/** The landscape waits no longer than this for the file. */
export const TERRAIN_GRID_WAIT_MS = 3_000;

export interface TerrainGridLoaderOptions {
  readonly fetchImpl?: typeof fetch;
  readonly baseUrl?: string;
  readonly waitMs?: number;
  /** Asked on each load; false answers without a request. */
  readonly enabled?: () => boolean;
}

export class TerrainGridLoader {
  private readonly loaded = new Map<string, TerrainGridFile>();

  private readonly options: TerrainGridLoaderOptions;

  constructor(options: TerrainGridLoaderOptions = {}) {
    this.options = options;
  }

  load(courseId: string): Effect.Effect<TerrainGridFile, TerrainGridUnavailable> {
    const { baseUrl, fetchImpl = (input, init) => globalThis.fetch(input, init), enabled = landscapeBundlesEnabled, waitMs = TERRAIN_GRID_WAIT_MS } = this.options;
    if (!enabled()) return Effect.fail(new TerrainGridUnavailable({ reason: 'off' }));
    const have = this.loaded.get(courseId);
    if (have) return Effect.succeed(have);
    const unreachable = () => new TerrainGridUnavailable({ reason: 'unreachable' });
    const malformed = () => new TerrainGridUnavailable({ reason: 'malformed' });
    return Effect.tryPromise({ try: (signal) => fetchImpl(terrainGridUrl(courseId, baseUrl), { credentials: 'omit', signal }), catch: unreachable }).pipe(
      Effect.filterOrFail((response) => response.ok, () => new TerrainGridUnavailable({ reason: 'missing' })),
      Effect.flatMap((response) => Effect.tryPromise({ try: (): Promise<unknown> => response.json(), catch: malformed })),
      Effect.map((raw) => parseTerrainGrid(raw, courseId)),
      Effect.filterOrFail((file) => file !== null, malformed),
      Effect.timeoutFail({ duration: waitMs, onTimeout: unreachable }),
      Effect.tap((file) => Effect.sync(() => this.loaded.set(courseId, file))),
    );
  }
}
