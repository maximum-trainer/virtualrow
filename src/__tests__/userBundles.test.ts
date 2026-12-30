import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { failureReason, fetchQueue, uploadBakes } from '../../scripts/user-bundles.mjs';

// #1713 FR3–FR5 — the user-bundles workflow's two ends: the Worker's queue
// written out as course files for `bake-landscape-bundles.ts --course-files`,
// and the baked bundles (or the failures) sent back.

const KEY = 'a'.repeat(64);
const COURSE = { id: 'r-abc', name: 'Reservoir', polygons: [] };
const tmp = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('fetchQueue', () => {
  it('writes each queued course as built-<key>.json, its id rewritten to match', async () => {
    const dir = tmp('queue-');
    const fetchImpl = vi.fn(async () => json({ courses: [{ courseKey: KEY, course: COURSE }] }));
    const ids = await fetchQueue({ apiBaseUrl: 'https://api.test/', token: 't', outDir: dir, fetchImpl, log: () => {} });
    expect(ids).toEqual([`built-${KEY}`]);
    expect(fetchImpl).toHaveBeenCalledWith('https://api.test/api/bake/queue?limit=20', { headers: { Authorization: 'Bearer t' } });
    const written = JSON.parse(readFileSync(join(dir, `built-${KEY}.json`), 'utf8')) as { id: string; name: string };
    expect(written).toEqual({ ...COURSE, id: `built-${KEY}` });
  });

  it('skips a malformed entry and returns nothing when the Worker refuses', async () => {
    const dir = tmp('queue-');
    const odd = vi.fn(async () => json({ courses: [{ courseKey: 'nope', course: COURSE }, { courseKey: KEY }] }));
    expect(await fetchQueue({ apiBaseUrl: 'https://api.test', token: 't', outDir: dir, fetchImpl: odd, log: () => {} })).toEqual([]);
    const refused = vi.fn(async () => json({ error: 'unauthorized' }, 401));
    await expect(fetchQueue({ apiBaseUrl: 'https://api.test', token: 't', outDir: dir, fetchImpl: refused, log: () => {} })).rejects.toThrow(/401/);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('failureReason', () => {
  it('maps a bake report reason to the Worker failure reasons', () => {
    expect(failureReason({ reason: 'Error: Overpass failed on all 4 servers three times' })).toBe('overpass');
    expect(failureReason({ reason: 'Error: Open-Meteo elevation batch failed' })).toBe('open-meteo');
    expect(failureReason({ reason: 'x', errors: [{ source: 'geofabrik', message: 'm' }] })).toBe('geofabrik');
    expect(failureReason({ reason: 'Error: over budget: 512 kB gzipped' })).toBe('budget');
    expect(failureReason({ reason: 'Error: Course Reservoir has insufficient coordinate data' })).toBe('import');
    expect(failureReason({ reason: 'something else' })).toBe('other');
  });
});

describe('uploadBakes', () => {
  it('sends each baked bundle and its chunks, and reports each failure', async () => {
    const dir = tmp('out-');
    const other = 'b'.repeat(64);
    writeFileSync(join(dir, `built-${KEY}.json`), '{"courseId":"head"}');
    writeFileSync(join(dir, `built-${KEY}.c0.json`), '{"index":0}');
    writeFileSync(join(dir, `built-${KEY}.c1.json`), '{"index":1}');
    const report = [
      { courseId: `built-${KEY}`, status: 'baked', chunks: 2 },
      { courseId: `built-${other}`, status: 'failed', reason: 'Error: Overpass failed on all 4 servers three times' },
    ];
    const calls: [string, string, string | undefined][] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push([init.method ?? 'GET', url, typeof init.body === 'string' ? init.body : undefined]);
      return new Response(null, { status: 204 });
    });
    const result = await uploadBakes({ apiBaseUrl: 'https://api.test', token: 't', outDir: dir, report, fetchImpl, log: () => {} });
    expect(result).toEqual({ uploaded: 1, failed: 1, errors: 0 });
    expect(calls).toEqual([
      ['PUT', `https://api.test/api/bake/bundles/${KEY}/chunks/0`, '{"index":0}'],
      ['PUT', `https://api.test/api/bake/bundles/${KEY}/chunks/1`, '{"index":1}'],
      ['PUT', `https://api.test/api/bake/bundles/${KEY}`, '{"courseId":"head"}'],
      ['POST', `https://api.test/api/bake/failures/${other}`, '{"reason":"overpass"}'],
    ]);
  });

  it('counts a refused upload as an error and leaves the rest going', async () => {
    const dir = tmp('out-');
    writeFileSync(join(dir, `built-${KEY}.json`), '{}');
    const fetchImpl = vi.fn(async () => new Response(null, { status: 500 }));
    const result = await uploadBakes({
      apiBaseUrl: 'https://api.test',
      token: 't',
      outDir: dir,
      report: [{ courseId: `built-${KEY}`, status: 'baked' }, { courseId: 'not-a-built-course', status: 'baked' }],
      fetchImpl,
      log: () => {},
    });
    expect(result).toEqual({ uploaded: 0, failed: 0, errors: 1 });
  });
});
