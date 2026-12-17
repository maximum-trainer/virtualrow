/**
 * The published landscape bundle index (#1181): which catalogue courses have a
 * pre-baked bundle and which layers it holds. Read once per page load to show
 * each course's scenery status on the route map and cards.
 */
import { Data, Effect } from 'effect';
import type { BundleIndexEntry } from '../domain/sceneryStatus';
import { landscapeBundleBaseUrl } from './landscapeBundle';

/** The index could not be read: offline, a 404, or not JSON. */
export class LandscapeIndexUnavailable extends Data.TaggedError('LandscapeIndexUnavailable')<{
  readonly message: string;
}> {}

export const landscapeIndexUrl = (baseUrl?: string): string => `${landscapeBundleBaseUrl(baseUrl)}index.json`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Course id → layers. Rows that are not the agreed shape are left out. */
export function readLandscapeIndex(raw: unknown): ReadonlyMap<string, BundleIndexEntry> {
  const entries = new Map<string, BundleIndexEntry>();
  if (!isRecord(raw)) return entries;
  const courses = raw['courses'];
  if (!isRecord(courses)) return entries;
  for (const [id, row] of Object.entries(courses)) {
    if (!isRecord(row)) continue;
    entries.set(id, {
      waterway: row['waterway'] === true,
      landscape: row['landscape'] === true,
      elevation: row['elevation'] === true,
    });
  }
  return entries;
}

export interface FetchLandscapeIndexOptions {
  readonly url?: string;
  readonly fetch?: typeof fetch;
}

export function fetchLandscapeIndex(
  options: FetchLandscapeIndexOptions = {},
): Effect.Effect<ReadonlyMap<string, BundleIndexEntry>, LandscapeIndexUnavailable> {
  const url = options.url ?? landscapeIndexUrl();
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const unavailable = (err: unknown) =>
    new LandscapeIndexUnavailable({ message: err instanceof Error ? err.message : String(err) });
  return Effect.tryPromise({ try: () => doFetch(url), catch: unavailable }).pipe(
    Effect.flatMap((res) =>
      res.ok
        ? Effect.tryPromise({ try: (): Promise<unknown> => res.json(), catch: unavailable })
        : Effect.fail(new LandscapeIndexUnavailable({ message: `HTTP ${res.status}` })),
    ),
    Effect.map(readLandscapeIndex),
  );
}
