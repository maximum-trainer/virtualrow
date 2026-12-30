/**
 * The virtualrow Worker's public base URL (#37, #421), baked at build time
 * from `VITE_API_BASE_URL`. `null` keeps every Worker-backed feature off.
 *
 * #1707 — where test seams are on (never in production), a Playwright spec
 * can point the build at a mocked Worker by setting
 * `window.__TEST_API_BASE_URL` before the app loads.
 */
import { testSeamsEnabled } from '../deployEnv';

function testOverride(): string | null {
  const win: unknown = globalThis.window;
  if (!testSeamsEnabled(win) || typeof win !== 'object' || win === null || !('__TEST_API_BASE_URL' in win)) return null;
  const value = win.__TEST_API_BASE_URL;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function readApiBaseUrl(): string | null {
  const override = testOverride();
  if (override) return override;
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const value = env?.['VITE_API_BASE_URL'];
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}
