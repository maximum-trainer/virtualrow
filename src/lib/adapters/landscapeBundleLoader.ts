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
  landscapeBundleUrl,
  parseLandscapeBundle,
  type LandscapeBundleRejection,
  type LandscapeBundleV1,
} from './landscapeBundle';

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
 * (`/virtualrow/landscape/v1/`), so the deployed builds look for them. A local
 * or Playwright build has no such folder and would log a 404 for every
 * catalogue course, so it looks only when asked: `VITE_LANDSCAPE_BUNDLES=1`
 * at build time, or `window.__E2E_LANDSCAPE_BUNDLES = true` (not in
 * production) for a spec that serves the files itself.
 */
export const landscapeBundlesEnabled = (): boolean =>
  DEPLOY_ENV !== 'local' ||
  import.meta.env['VITE_LANDSCAPE_BUNDLES'] === '1' ||
  (DEBUG_TOOLS && typeof window !== 'undefined' && window.__E2E_LANDSCAPE_BUNDLES === true);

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

  /** The course's bundle, or why there is none. Never rejects. */
  load(courseId: string): Promise<LandscapeBundleResult> {
    if (!this.enabled()) return Promise.resolve({ bundle: null, status: 'off' });
    let pending = this.loads.get(courseId);
    if (!pending) {
      pending = this.resolve(courseId).then((result) => {
        this.report({ courseId, status: result.status, ...(result.from ? { from: result.from } : {}) });
        return { bundle: result.bundle, status: result.status };
      });
      this.loads.set(courseId, pending);
    }
    return pending;
  }

  /** Forget this page's answer for a course, so the next load asks again (Retry). */
  forget(courseId: string): void {
    this.loads.delete(courseId);
  }

  private async openCache(): Promise<BundleCache | null> {
    if (!this.caches) return null;
    try {
      return await this.caches.open(LANDSCAPE_BUNDLE_CACHE_NAME);
    } catch {
      return null;
    }
  }

  private async resolve(courseId: string): Promise<LandscapeBundleResult & { from?: 'cache' | 'network' }> {
    const url = landscapeBundleUrl(courseId, this.baseUrl);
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
    let response: Response;
    try {
      response = await this.fetchImpl(url, { credentials: 'omit' });
    } catch {
      return { bundle: null, status: 'unreachable' };
    }
    if (!response.ok) return { bundle: null, status: 'missing' };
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

/** What a consumer needs of the loader. */
export type LandscapeBundleSource = Pick<LandscapeBundleLoader, 'load'>;

/**
 * #1181 — `inner`, answering first with the centreline the bake traced for
 * `courseId`, when the bake walked this same gate chain. A course edited
 * upstream since (another gates key), or one with no bundle, walks live.
 */
export const bundledWaterwayProvider = (
  inner: WaterwayPathProvider,
  courseId: string,
  bundles: LandscapeBundleSource,
): WaterwayPathProvider => ({
  waterAround: (gates) => inner.waterAround?.(gates) ?? null,
  async findPath(gates: Coordinate[], options?: WaterwayPathOptions) {
    const { bundle } = await bundles.load(courseId).catch(() => ({ bundle: null }));
    const walked = bundle?.waterway;
    if (walked && walked.path.length >= 2 && walked.gatesKey === coordinatesKey(gates)) {
      return walked.path.map(({ lat, lng }) => ({ lat, lng }));
    }
    return inner.findPath(gates, options);
  },
});
