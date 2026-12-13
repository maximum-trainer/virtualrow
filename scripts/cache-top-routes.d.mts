/** Types for the weekly top-routes cache, consumed by src/__tests__/cacheTopRoutes.test.ts. */

export const DEFAULT_OUT: string;

export function cacheTopRoutes(options: {
  apiBaseUrl: string;
  fetchImpl?: (url: string) => Promise<Response>;
  outPath?: string;
  now?: () => number;
  log?: (message: string) => void;
}): Promise<'written' | 'skipped'>;
