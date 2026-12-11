import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { cacheTopRoutes } from '../../scripts/cache-top-routes.mjs';

const WEEK = {
  weekStart: '2026-12-06',
  weekEnd: '2026-12-12',
  routes: [{ routeId: 'rownative-142', routeName: 'Charles River', riders: 3, sessions: 4 }],
};

const outPath = () => join(mkdtempSync(join(tmpdir(), 'top-routes-')), 'top-routes.json');
const respond = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

describe('cache-top-routes', () => {
  it('writes last week\'s ranking from the Worker', async () => {
    const out = outPath();
    const fetchImpl = respond(WEEK);
    const result = await cacheTopRoutes({
      apiBaseUrl: 'https://api.test/',
      fetchImpl,
      outPath: out,
      now: () => Date.UTC(2026, 11, 13, 3),
    });
    expect(fetchImpl).toHaveBeenCalledWith('https://api.test/api/routes/top');
    expect(result).toBe('written');
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual({
      generatedAt: '2026-12-13T03:00:00.000Z',
      ...WEEK,
    });
  });

  it('skips without an API base URL', async () => {
    const out = outPath();
    const fetchImpl = respond(WEEK);
    expect(await cacheTopRoutes({ apiBaseUrl: '', fetchImpl, outPath: out })).toBe('skipped');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(existsSync(out)).toBe(false);
  });

  it('keeps the previous file when the Worker fails or the week is empty', async () => {
    const out = outPath();
    writeFileSync(out, '{"previous":true}\n');
    expect(await cacheTopRoutes({ apiBaseUrl: 'https://api.test', fetchImpl: respond({}, 503), outPath: out })).toBe('skipped');
    const throwing = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await cacheTopRoutes({ apiBaseUrl: 'https://api.test', fetchImpl: throwing, outPath: out })).toBe('skipped');
    expect(
      await cacheTopRoutes({ apiBaseUrl: 'https://api.test', fetchImpl: respond({ ...WEEK, routes: [] }), outPath: out }),
    ).toBe('skipped');
    expect(await cacheTopRoutes({ apiBaseUrl: 'https://api.test', fetchImpl: respond({ nope: 1 }), outPath: out })).toBe('skipped');
    expect(readFileSync(out, 'utf8')).toBe('{"previous":true}\n');
  });
});
