import { describe, it, expect, afterEach } from 'vitest';
import { readApiBaseUrl } from '../lib/adapters/apiBaseUrl';

// #1707 — Playwright points the app at a mocked Worker through a test seam,
// which only counts while the test seams are on (never in production).
type SeamWindow = Window & { __PLAYWRIGHT_TESTING?: boolean | undefined; __VIRTUALROW_TEST_API_BASE_URL?: unknown };

describe('readApiBaseUrl', () => {
  afterEach(() => {
    const w: SeamWindow = window;
    delete w.__PLAYWRIGHT_TESTING;
    delete w.__VIRTUALROW_TEST_API_BASE_URL;
  });

  it('takes the test seam only while the test seams are on', () => {
    // The unit-test build has no VITE_API_BASE_URL.
    const w: SeamWindow = window;
    w.__VIRTUALROW_TEST_API_BASE_URL = 'https://worker.e2e.test';
    expect(readApiBaseUrl()).toBeNull();
    w.__PLAYWRIGHT_TESTING = true;
    expect(readApiBaseUrl()).toBe('https://worker.e2e.test');
    w.__VIRTUALROW_TEST_API_BASE_URL = 42;
    expect(readApiBaseUrl()).toBeNull();
  });
});
