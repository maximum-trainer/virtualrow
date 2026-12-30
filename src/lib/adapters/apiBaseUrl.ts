import { DEBUG_TOOLS, testSeamsEnabled } from '../deployEnv';

/**
 * The virtualrow Worker's public base URL (#37, #421), baked at build time
 * from `VITE_API_BASE_URL`. `null` keeps every Worker-backed feature off.
 *
 * #1707 — under the test seams (never in production), Playwright points the
 * app at a mocked Worker with `window.__VIRTUALROW_TEST_API_BASE_URL`.
 */
export function readApiBaseUrl(): string | null {
  if (DEBUG_TOOLS && testSeamsEnabled()) {
    const seam: unknown = typeof window === 'undefined' ? undefined : Reflect.get(window, '__VIRTUALROW_TEST_API_BASE_URL');
    if (typeof seam === 'string' && seam.length > 0) return seam;
  }
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const value = env?.['VITE_API_BASE_URL'];
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}
