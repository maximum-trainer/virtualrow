// Open-Meteo elevation requests for the landscape bake, retried politely.
//
// The free API rate-limits (HTTP 429) when four bake shards ask at once, and
// a runner's network sometimes drops a request ("fetch failed"). On 14 Dec
// 65 of 161 bundles shipped with no hills because the bake gave up after two
// 5 s and 10 s waits. Now a 429 waits for the server's Retry-After, or a
// minute per attempt; any other failure waits 5 s per attempt.

export interface ElevationRetryOptions {
  readonly fetch: (url: string) => Promise<Response>;
  readonly pause: (ms: number) => Promise<unknown>;
  readonly attempts?: number;
  readonly warn?: (message: string) => void;
}

export const ELEVATION_ATTEMPTS = 5;
export const RATE_LIMIT_WAIT_MS = 60_000;
export const RETRY_WAIT_MS = 5_000;

/** How long to wait before the next attempt. */
export function retryWaitMs(status: number | null, retryAfter: string | null, attempt: number): number {
  const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds, 300) * 1000;
  return status === 429 ? RATE_LIMIT_WAIT_MS * attempt : RETRY_WAIT_MS * attempt;
}

/** The elevations of one batch, or null once every attempt has failed. */
export async function fetchElevationBatch(
  url: string,
  options: ElevationRetryOptions,
): Promise<Array<number | null> | null> {
  const attempts = options.attempts ?? ELEVATION_ATTEMPTS;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let status: number | null = null;
    let retryAfter: string | null = null;
    try {
      const response = await options.fetch(url);
      if (response.ok) {
        const body: unknown = await response.json();
        const elevation =
          typeof body === 'object' && body !== null && 'elevation' in body ? body.elevation : undefined;
        return Array.isArray(elevation) ? elevation.map((v) => (typeof v === 'number' ? v : null)) : [];
      }
      status = response.status;
      retryAfter = response.headers.get('retry-after');
      options.warn?.(`    Open-Meteo HTTP ${status} (attempt ${attempt})`);
      if (status !== 429 && status < 500) return null;
    } catch (error) {
      options.warn?.(`    Open-Meteo ${String(error)} (attempt ${attempt})`);
    }
    if (attempt < attempts) await options.pause(retryWaitMs(status, retryAfter, attempt));
  }
  return null;
}

/**
 * The elevation profile a published bundle already holds for the same line,
 * or null. When Open-Meteo refuses every attempt (its free quota is per IP,
 * and Actions runners share IPs), the bake reuses that profile rather than
 * ship a bundle with no hills: the same `coordinatesKey` means the same points,
 * so the same heights.
 */
export function reusablePublishedElevation(
  published: { readonly coordinatesKey?: string; readonly elevation?: ReadonlyArray<number | null> } | null,
  coordinatesKey: string,
): Array<number | null> | null {
  if (!published || published.coordinatesKey !== coordinatesKey || !Array.isArray(published.elevation)) return null;
  const points = Number(coordinatesKey.split(':')[0]);
  return published.elevation.length === points ? [...published.elevation] : null;
}
