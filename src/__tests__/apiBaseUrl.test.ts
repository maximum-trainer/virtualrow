import { describe, it, expect, vi, afterEach } from 'vitest';
import { readApiBaseUrl } from '../lib/adapters/apiBaseUrl';

// The Worker's base URL is baked in at build time. #1707: a Playwright spec
// can point a test build at a mocked Worker with `__TEST_API_BASE_URL`, only
// where test seams are on (never in a production bundle).

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('readApiBaseUrl', () => {
  it('takes a spec’s mocked Worker when test seams are on (#1707)', () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    vi.stubGlobal('__TEST_API_BASE_URL', 'https://worker.test');
    expect(readApiBaseUrl()).toBeNull();
    vi.stubGlobal('__PLAYWRIGHT_TESTING', true);
    expect(readApiBaseUrl()).toBe('https://worker.test');
  });

  it('ignores a seam that is not a URL string', () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    vi.stubGlobal('__PLAYWRIGHT_TESTING', true);
    vi.stubGlobal('__TEST_API_BASE_URL', 42);
    expect(readApiBaseUrl()).toBeNull();
  });
});
