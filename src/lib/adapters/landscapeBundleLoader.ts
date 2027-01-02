// #1181 — fetch, check and keep a course's landscape bundle.
//
// One request per course per page. A good bundle is kept in the Cache API, so
// a course rowed once still has its scenery offline; a kept bundle is served
// at once and refreshed in the background. Anything the client cannot use (a
// 404, a corrupt file, a newer schema, a bundle past FR7's 180 days, another
// course's file) is set aside and the caller goes to the live services, as it
// did before bundles existed. What happened is published on
// `window.__ROWER3D_LANDSCAPE_BUNDLE`.

import { DEBUG_TOOLS, DEPLOY_ENV } from '../deployEnv';
import type { Coordinate } from '../types/index';
import type { WaterwayPathOptions, WaterwayPathProvider } from './rownativeGeometry';
import {
  coordinatesKey,
  landscapeBundleChunkUrl,
  landscapeBundleUrl,
  parseLandscapeBundleChunk,
  type LandscapeBundleChunk,
  parseLandscapeBundle,
  type LandscapeBundleRejection,
  type LandscapeBundleV1,
} from './landscapeBundle';
import { courseKeyOf } from './builtCourseService';
import { recordTelemetry } from '../utils/sceneTelemetryLog';

export const LANDSCAPE_BUNDLE_CACHE_NAME = 'virtualrow-landscape-bundles';

/**
 * What became of a course's bundle. `'off'`: this build does not look for
 * bundles (see `landscapeBundlesEnabled`).
 */
export type LandscapeBundleStatus = 'bundle' | LandscapeBundleRejection | 'unreachable' | 'off';

export interface LandscapeBundleResult {
  readonly bundle: LandscapeBundleV1 | null;
  readonly status: LandscapeBundleStatus;
}

export interface LandscapeBundleTelemetry {
  readonly courseId: string;
  readonly status: LandscapeBundleStatus;
  /** Where a usable bundle came from. */
  readonly from?: 'cache' | 'network';
}

/** The slice of the Cache API the loader uses; a Map in tests. */
export interface BundleCache {
  match(url: string): Promise<Response | undefined>;
  put(url: string, response: Response): Promise<void>;
  delete(url: string): Promise<boolean>;
}
export interface BundleCacheStorage {
  open(name: string): Promise<BundleCache>;
}

export interface LandscapeBundleLoaderOptions {
  fetchImpl?: typeof fetch;
  /** Null where the browser has no Cache API (or not in a secure context). */
  caches?: BundleCacheStorage | null;
  now?: () => number;
  baseUrl?: string;
  /** Publish `window.__ROWER3D_LANDSCAPE_BUNDLE`. */
  publish?: boolean;
  /** Asked on each load; false answers `'off'` without a request. Default on. */
  enabled?: () => boolean;
}

declare global {
  interface Window {
    __ROWER3D_LANDSCAPE_BUNDLE?: LandscapeBundleTelemetry;
    /** Test seam: look for bundles in a local or Playwright build (#1181). */
    __E2E_LANDSCAPE_BUNDLES?: boolean;
  }
}

/**
 * Bundles are published beside the deployed app on GitHub Pages
 * (`/virtualrow-data/landscape/v1/`, #1764 Phase 4), so the deployed builds look for them. A local
 * or Playwright build has no such folder and would log a 404 for every
 * catalogue course, so it looks only when asked: `VITE_LANDSCAPE_BUNDLES=1`
 * at build time, or `window.__E2E_LANDSCAPE_BUNDLES = true` (not in
 * production) for a spec that serves the files itself.
 */
export const landscapeBundlesEnabled = (): boolean =>
  DEPLOY_ENV !== 'local' ||
  import.meta.env['VITE_LANDSCAPE_BUNDLES'] === '1' ||
  (DEBUG_TOOLS && typeof window !== 'undefined' && window.__E2E_LANDSCAPE_BUNDLES === true);

/**
 * #1713 FR8 — where a built course's private bundle comes from: the Worker,
 * with the athlete's bearer (only accounts that imported the course may read
 * it, D3-a).
 */
export interface PrivateBundleSource {
  readonly baseUrl: string;
  readonly getToken: () => Promise<string | null>;
}

const DAY_MS = 86_400_000;

const defaultCaches = (): BundleCacheStorage | null =>
  typeof globalThis.caches === 'object' && globalThis.caches !== null
    ? (globalThis.caches as unknown as BundleCacheStorage)
    : null;

export class LandscapeBundleLoader {
  private readonly fetchImpl: typeof fetch;
  private readonly caches: BundleCacheStorage | null;
  private readonly now: () => number;
  private readonly baseUrl: string | undefined;
  private readonly publish: boolean;
  private readonly enabled: () => boolean;
  private readonly loads = new Map<string, Promise<LandscapeBundleResult>>();
  /** Chunk loads by `<courseId>#<index>`, and the chunks already in, for {@link readyChunks}. */
  private readonly chunkLoads = new Map<string, Promise<LandscapeBundleChunk | null>>();
  private readonly chunksIn = new Map<string, LandscapeBundleChunk>();
  private privateBundles: PrivateBundleSource | null = null;

  constructor(options: LandscapeBundleLoaderOptions = {}) {
    // Through an arrow: a bare `fetch` called with the loader as receiver
    // throws "Illegal invocation" in browsers (#493 AC8).
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.caches = options.caches === undefined ? defaultCaches() : options.caches;
    this.now = options.now ?? (() => Date.now());
    this.baseUrl = options.baseUrl;
    this.publish = options.publish ?? true;
    this.enabled = options.enabled ?? (() => true);
  }

  /** #1713 — the Worker that serves built courses' private bundles; null turns them off. */
  setPrivateBundles(source: PrivateBundleSource | null): void {
    this.privateBundles = source ? { ...source, baseUrl: source.baseUrl.replace(/\/+$/, '') } : null;
  }

  /** The course's bundle, or why there is none. Never rejects. */
  load(courseId: string): Promise<LandscapeBundleResult> {
    if (!this.enabled()) return Promise.resolve({ bundle: null, status: 'off' });
    let pending = this.loads.get(courseId);
    if (!pending) {
      const started = this.now();
      pending = this.resolve(courseId).then((result) => {
        this.report({ courseId, status: result.status, ...(result.from ? { from: result.from } : {}) });
        if (courseKeyOf(courseId)) this.reportBuiltCourse(result.bundle, this.now() - started);
        return { bundle: result.bundle, status: result.status };
      });
      this.loads.set(courseId, pending);
    }
    return pending;
  }

  /** Forget this page's answer for a course, so the next load asks again (Retry). */
  forget(courseId: string): void {
    this.loads.delete(courseId);
    for (const key of [...this.chunkLoads.keys()]) {
      if (key.startsWith(`${courseId}#`)) {
        this.chunkLoads.delete(key);
        this.chunksIn.delete(key);
      }
    }
  }

  /**
   * One chunk of a chunked course (#1181: courses over 20 km), from the
   * Cache API or the network. Null when it cannot be had or is not this
   * bundle's; the caller then has that stretch without its buildings.
   */
  loadChunk(bundle: LandscapeBundleV1, index: number): Promise<LandscapeBundleChunk | null> {
    const key = `${bundle.courseId}#${index}`;
    let pending = this.chunkLoads.get(key);
    if (!pending) {
      pending = this.resolveChunk(bundle, index).then((chunk) => {
        if (chunk) this.chunksIn.set(key, chunk);
        else this.chunkLoads.delete(key);
        return chunk;
      });
      this.chunkLoads.set(key, pending);
    }
    return pending;
  }

  /** Every chunk of the bundle, one request at a time, in course order. */
  async loadAllChunks(bundle: LandscapeBundleV1): Promise<Array<LandscapeBundleChunk | null>> {
    const out: Array<LandscapeBundleChunk | null> = [];
    for (const ref of bundle.chunks ?? []) out.push(await this.loadChunk(bundle, ref.index));
    return out;
  }

  /** The chunks of `bundle` already loaded, by index, without asking for any. */
  readyChunks(bundle: LandscapeBundleV1): Array<LandscapeBundleChunk | null> {
    return (bundle.chunks ?? []).map((ref) => {
      const chunk = this.chunksIn.get(`${bundle.courseId}#${ref.index}`);
      return chunk && chunk.coordinatesKey === bundle.coordinatesKey ? chunk : null;
    });
  }

  private async resolveChunk(bundle: LandscapeBundleV1, index: number): Promise<LandscapeBundleChunk | null> {
    if (!this.enabled()) return null;
    const key = courseKeyOf(bundle.courseId);
    const url = key ? this.privateUrl(key, index) : landscapeBundleChunkUrl(bundle.courseId, index, this.baseUrl);
    if (url === null) return null;
    const cache = await this.openCache();
    const read = (text: string): LandscapeBundleChunk | null => {
      const parsed = parseLandscapeBundleChunk(JSON.parse(text) as unknown, bundle, index);
      return parsed.ok ? parsed.chunk : null;
    };
    if (cache) {
      try {
        const kept = await cache.match(url);
        if (kept) {
          const chunk = read(await kept.text());
          if (chunk) return chunk;
          await cache.delete(url);
        }
      } catch {
        await cache.delete(url).catch(() => false);
      }
    }
    try {
      const response = await this.fetchFor(bundle.courseId, url);
      if (!response) return null;
      if (!response.ok) return null;
      const text = await response.text();
      const chunk = read(text);
      if (chunk && cache) {
        await cache.put(url, new Response(text, { headers: { 'Content-Type': 'application/json' } })).catch(() => undefined);
      }
      if (!chunk) console.warn(`[landscape-bundle] course ${bundle.courseId}: chunk ${index} ignored`);
      return chunk;
    } catch {
      return null;
    }
  }

  private async openCache(): Promise<BundleCache | null> {
    if (!this.caches) return null;
    try {
      return await this.caches.open(LANDSCAPE_BUNDLE_CACHE_NAME);
    } catch {
      return null;
    }
  }

  /** A built course's bundle (or chunk) on the Worker; null when no Worker is set. */
  private privateUrl(key: string, chunk?: number): string | null {
    if (!this.privateBundles) return null;
    return `${this.privateBundles.baseUrl}/api/me/bundles/${key}${chunk === undefined ? '' : `/chunks/${chunk}`}`;
  }

  /** The request for a bundle file: a built course's goes with the bearer, or not at all when signed out (null). */
  private async fetchFor(courseId: string, url: string): Promise<Response | null> {
    if (!courseKeyOf(courseId)) return this.fetchImpl(url, { credentials: 'omit' });
    const token = this.privateBundles ? await this.privateBundles.getToken().catch(() => null) : null;
    if (!token) return null;
    return this.fetchImpl(url, { credentials: 'omit', headers: { Authorization: `Bearer ${token}` } });
  }

  /** #1713 FR11 — where a built course's scenery came from, its age and the wait. No course id (D6-a). */
  private reportBuiltCourse(bundle: LandscapeBundleV1 | null, loadMs: number): void {
    const bakedAt = bundle ? Date.parse(bundle.bakedAt) : NaN;
    recordTelemetry('built-course:bundle', {
      source: bundle ? 'private' : 'live',
      ...(Number.isFinite(bakedAt) ? { ageDays: Math.floor((this.now() - bakedAt) / DAY_MS) } : {}),
      loadMs: Math.round(loadMs),
    });
  }

  private async resolve(courseId: string): Promise<LandscapeBundleResult & { from?: 'cache' | 'network' }> {
    const key = courseKeyOf(courseId);
    const url = key ? this.privateUrl(key) : landscapeBundleUrl(courseId, this.baseUrl);
    if (url === null) return { bundle: null, status: 'missing' };
    const cache = await this.openCache();
    const kept = cache ? await this.fromCache(cache, url, courseId) : null;
    if (kept) {
      void this.fetchBundle(url, courseId, cache);
      return { bundle: kept, status: 'bundle', from: 'cache' };
    }
    const fetched = await this.fetchBundle(url, courseId, cache);
    return fetched.bundle ? { ...fetched, from: 'network' } : fetched;
  }

  private async fromCache(cache: BundleCache, url: string, courseId: string): Promise<LandscapeBundleV1 | null> {
    try {
      const response = await cache.match(url);
      if (!response) return null;
      const parsed = parseLandscapeBundle(JSON.parse(await response.text()) as unknown, courseId, this.now());
      if (parsed.ok) return parsed.bundle;
      await cache.delete(url);
    } catch {
      await cache.delete(url).catch(() => false);
    }
    return null;
  }

  private async fetchBundle(url: string, courseId: string, cache: BundleCache | null): Promise<LandscapeBundleResult> {
    let response: Response | null;
    try {
      response = await this.fetchFor(courseId, url);
    } catch {
      return { bundle: null, status: 'unreachable' };
    }
    if (!response?.ok) return { bundle: null, status: 'missing' };
    let text: string;
    let raw: unknown;
    try {
      text = await response.text();
      raw = JSON.parse(text) as unknown;
    } catch (error) {
      console.warn(`[landscape-bundle] course ${courseId}: unreadable bundle ignored (${String(error)})`);
      return { bundle: null, status: 'corrupt' };
    }
    const parsed = parseLandscapeBundle(raw, courseId, this.now());
    if (!parsed.ok) {
      if (parsed.reason === 'corrupt') console.warn(`[landscape-bundle] course ${courseId}: malformed bundle ignored`);
      return { bundle: null, status: parsed.reason };
    }
    if (cache) {
      await cache
        .put(url, new Response(text, { headers: { 'Content-Type': 'application/json' } }))
        .catch(() => undefined);
    }
    return { bundle: parsed.bundle, status: 'bundle' };
  }

  private report(telemetry: LandscapeBundleTelemetry): void {
    if (!this.publish || typeof window === 'undefined') return;
    window.__ROWER3D_LANDSCAPE_BUNDLE = telemetry;
  }
}

/** The app's loader. */
export const landscapeBundleLoader = new LandscapeBundleLoader({ enabled: landscapeBundlesEnabled });

/** What a consumer needs of the loader; the chunk methods only for courses over 20 km. */
export type LandscapeBundleSource = Pick<LandscapeBundleLoader, 'load'> &
  Partial<Pick<LandscapeBundleLoader, 'loadChunk' | 'loadAllChunks' | 'readyChunks'>>;

/**
 * #1181 — `inner`, answering first with the centreline the bake traced for
 * `courseId`, when the bake walked this same gate chain. A course edited
 * upstream since (another gates key), or one with no bundle, walks live.
 */
export const bundledWaterwayProvider = (
  inner: WaterwayPathProvider,
  courseId: string,
  bundles: LandscapeBundleSource,
): WaterwayPathProvider => {
  /** The bundle's water, once the bundle gave the line for these gates. */
  let bundled: { gatesKey: string; water: readonly unknown[] } | null = null;
  return {
    waterAround: (gates) => {
      const live = inner.waterAround?.(gates);
      if (live) return live;
      return bundled && bundled.gatesKey === coordinatesKey(gates) ? bundled.water : null;
    },
    async findPath(gates: Coordinate[], options?: WaterwayPathOptions) {
      const { bundle } = await bundles.load(courseId).catch(() => ({ bundle: null }));
      const walked = bundle?.waterway;
      if (walked && walked.path.length >= 2 && walked.gatesKey === coordinatesKey(gates)) {
        if (Array.isArray(bundle.water) && bundle.water.length > 0) bundled = { gatesKey: walked.gatesKey, water: bundle.water };
        return walked.path.map(({ lat, lng }) => ({ lat, lng }));
      }
      return inner.findPath(gates, options);
    },
  };
};
