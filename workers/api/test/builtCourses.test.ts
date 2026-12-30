import { describe, it, expect, beforeEach } from 'vitest';
import { createHandler, type Env } from '../src/worker';
import {
  BAKE_MAX_ATTEMPTS,
  BUNDLE_STALE_MS,
  BUNDLE_UNUSED_MS,
  courseKey,
  runBuiltCourseRetention,
} from '../src/builtCourses';
import { kvBundleStore, type BundleKv } from '../src/kvBundleStore';
import { migratedDb } from './helpers/sqliteD1';

// #1713 — rownative built courses get a private landscape bundle: imported by
// a signed-in rower, baked on Actions, read back only by the accounts that hold
// the course (D3-a), stored in R2 and never on Pages (D2-a).

const ORIGIN = 'https://maximum-trainer.github.io';
const BAKE_TOKEN = 'bake-secret-for-tests';
const READ_KEY = 'stats-key-for-tests';
const DAY = 86_400_000;

/** An in-memory stand-in for the slice of R2 the Worker uses. */
/** A Workers KV namespace double, the binding the Worker reads (D2: KV). */
class MemoryBundles implements BundleKv {
  readonly objects = new Map<string, string>();
  async get(key: string) {
    return this.objects.get(key) ?? null;
  }
  async put(key: string, value: string) {
    this.objects.set(key, value);
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
  async list(options: { prefix: string }) {
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(options.prefix)).map((name) => ({ name }));
    return { keys, list_complete: true };
  }
}

const square = (lat: number, lon: number) => [
  { lat, lon },
  { lat: lat + 0.0002, lon },
  { lat: lat + 0.0002, lon: lon + 0.0002 },
];
const COURSE = {
  id: 'r-abc123',
  name: 'Reservoir 2 km',
  country: 'CZ',
  center_lat: 49.24,
  center_lon: 16.49,
  distance_m: 2000,
  status: 'provisional',
  polygons: [
    { name: 'Start', order: 0, points: square(49.24, 16.48) },
    { name: 'Finish', order: 1, points: square(49.25, 16.5) },
  ],
};

let env: Env;
let db: ReturnType<typeof migratedDb>;
let bundles: MemoryBundles;
let now = 10 * DAY;
const handler = createHandler({
  fetchAthlete: async (token) =>
    token === 'ada' ? { id: 'i1', name: 'Ada', email: 'a@example.com' } : token === 'ben' ? { id: 'i2', name: 'Ben', email: 'b@example.com' } : null,
  now: () => now,
});

function call(method: string, path: string, init: { token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { Origin: ORIGIN };
  if (init.token) headers['Authorization'] = `Bearer ${init.token}`;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  return handler.fetch(
    new Request(`https://api.test${path}`, {
      method,
      headers,
      ...(init.body === undefined ? {} : { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }),
    }),
    env,
  );
}

async function importCourse(token = 'ada', course: unknown = COURSE) {
  const res = await call('POST', '/api/me/built-courses', { token, body: { course } });
  return { res, body: (await res.json()) as { courseKey?: string; state?: string; error?: string } };
}

const bundleFor = (key: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ schemaVersion: 1, courseId: `built-${key}`, bakedAt: new Date(now).toISOString(), ...extra });

beforeEach(() => {
  db = migratedDb();
  bundles = new MemoryBundles();
  env = { DB: db.d1, ALLOWED_ORIGINS: ORIGIN, USER_BUNDLES: bundles, BAKE_TOKEN };
  now = 10 * DAY;
});

describe('courseKey', () => {
  it('is the same for the same gates and path, whatever the name, id or key order', async () => {
    const renamed = { ...COURSE, id: 'r-other', name: 'Another name', polygons: [...COURSE.polygons].reverse() };
    expect(await courseKey(COURSE)).toBe(await courseKey(renamed));
    expect(await courseKey(COURSE)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when a gate moves or a path is added', async () => {
    const [start, finish] = COURSE.polygons;
    const moved = { ...COURSE, polygons: [start!, { ...finish!, points: square(49.26, 16.5) }] };
    const traced = { ...COURSE, path: [{ lat: 49.24, lon: 16.48 }, { lat: 49.25, lon: 16.5 }] };
    const base = await courseKey(COURSE);
    expect(await courseKey(moved)).not.toBe(base);
    expect(await courseKey(traced)).not.toBe(base);
  });
});

describe('importing a built course (FR1, FR2)', () => {
  it('saves the course for a signed-in rower and queues it for the bake', async () => {
    const { res, body } = await importCourse();
    expect(res.status).toBe(201);
    expect(body.courseKey).toBe(await courseKey(COURSE));
    expect(body.state).toBe('queued');
    const queue = await call('GET', '/api/bake/queue', { token: BAKE_TOKEN });
    const { courses } = (await queue.json()) as { courses: { courseKey: string; course: { name: string } }[] };
    expect(courses.map((c) => c.courseKey)).toEqual([body.courseKey]);
    expect(courses[0]?.course.name).toBe('Reservoir 2 km');
  });

  it('shares one course between two rowers and does not queue it twice', async () => {
    await importCourse('ada');
    const { res } = await importCourse('ben');
    expect(res.status).toBe(201);
    const { courses } = (await (await call('GET', '/api/bake/queue', { token: BAKE_TOKEN })).json()) as { courses: unknown[] };
    expect(courses).toHaveLength(1);
  });

  it('refuses a signed-out request', async () => {
    const res = await call('POST', '/api/me/built-courses', { body: { course: COURSE } });
    expect(res.status).toBe(401);
  });

  it('refuses a file that is not a rownative course, with a reason, storing nothing', async () => {
    const cases: [unknown, string][] = [
      [{ ...COURSE, polygons: [COURSE.polygons[0]] }, 'polygons'],
      [{ ...COURSE, polygons: [{ name: 'Start', order: 0, points: [{ lat: 1, lon: 2 }] }, COURSE.polygons[1]] }, 'polygons'],
      [{ ...COURSE, name: '' }, 'name'],
      [{ ...COURSE, polygons: [{ ...COURSE.polygons[0], points: [{ lat: 95, lon: 0 }, { lat: 0, lon: 0 }, { lat: 1, lon: 1 }] }, COURSE.polygons[1]] }, 'polygons'],
      [{ ...COURSE, path: [{ lat: 1 }] }, 'path'],
      ['not an object', 'course'],
    ];
    for (const [course, reason] of cases) {
      const { res, body } = await importCourse('ada', course);
      expect(res.status, JSON.stringify(course)).toBe(400);
      expect(body.error).toBe(`invalid-${reason}`);
    }
    const res = await call('POST', '/api/me/built-courses', { token: 'ada', body: '{not json' });
    expect(res.status).toBe(400);
    expect(db.raw.prepare('SELECT count(*) AS n FROM built_courses').get()).toEqual({ n: 0 });
  });

  it('refuses an oversized body', async () => {
    const path = Array.from({ length: 20_000 }, (_, i) => ({ lat: 49 + i * 1e-6, lon: 16 }));
    const { res } = await importCourse('ada', { ...COURSE, path });
    expect(res.status).toBe(413);
  });
});

describe('the bake (FR3, FR4)', () => {
  it('needs the bake token for the queue and the uploads', async () => {
    const { body } = await importCourse();
    expect((await call('GET', '/api/bake/queue')).status).toBe(401);
    expect((await call('GET', '/api/bake/queue', { token: 'ada' })).status).toBe(401);
    expect((await call('PUT', `/api/bake/bundles/${body.courseKey}`, { token: 'wrong', body: bundleFor(body.courseKey!) })).status).toBe(401);
    expect(bundles.objects.size).toBe(0);
  });

  it('answers 503 when the bake token or the bucket is not configured', async () => {
    env = { DB: db.d1, ALLOWED_ORIGINS: ORIGIN };
    expect((await call('GET', '/api/bake/queue', { token: BAKE_TOKEN })).status).toBe(503);
    expect((await call('POST', '/api/me/built-courses', { token: 'ada', body: { course: COURSE } })).status).toBe(503);
  });

  it('stores an uploaded bundle and its chunks in the private store and takes the course off the queue', async () => {
    const { body } = await importCourse();
    const key = body.courseKey!;
    const put = await call('PUT', `/api/bake/bundles/${key}`, { token: BAKE_TOKEN, body: bundleFor(key) });
    expect(put.status).toBe(204);
    const chunk = await call('PUT', `/api/bake/bundles/${key}/chunks/0`, { token: BAKE_TOKEN, body: { index: 0 } });
    expect(chunk.status).toBe(204);
    expect([...bundles.objects.keys()].sort()).toEqual([`v1/${key}.c0.json`, `v1/${key}.json`]);
    const { courses } = (await (await call('GET', '/api/bake/queue', { token: BAKE_TOKEN })).json()) as { courses: unknown[] };
    expect(courses).toEqual([]);
  });

  it('refuses a bundle for another course, or for a course nobody imported', async () => {
    const { body } = await importCourse();
    const key = body.courseKey!;
    const other = 'f'.repeat(64);
    expect((await call('PUT', `/api/bake/bundles/${key}`, { token: BAKE_TOKEN, body: bundleFor(other) })).status).toBe(400);
    expect((await call('PUT', `/api/bake/bundles/${other}`, { token: BAKE_TOKEN, body: bundleFor(other) })).status).toBe(404);
    expect(bundles.objects.size).toBe(0);
  });

  it('keeps a failed course queued until it has failed BAKE_MAX_ATTEMPTS times', async () => {
    const { body } = await importCourse();
    const key = body.courseKey!;
    const queued = async () =>
      ((await (await call('GET', '/api/bake/queue', { token: BAKE_TOKEN })).json()) as { courses: unknown[] }).courses.length;
    for (let i = 1; i < BAKE_MAX_ATTEMPTS; i++) {
      expect((await call('POST', `/api/bake/failures/${key}`, { token: BAKE_TOKEN, body: { reason: 'overpass' } })).status).toBe(204);
      expect(await queued()).toBe(1);
    }
    await call('POST', `/api/bake/failures/${key}`, { token: BAKE_TOKEN, body: { reason: 'overpass' } });
    expect(await queued()).toBe(0);
    expect((await call('POST', `/api/bake/failures/${key}`, { token: BAKE_TOKEN, body: { reason: 'nonsense' } })).status).toBe(400);
  });
});

describe('reading a private bundle (FR7, D3-a)', () => {
  async function baked() {
    const { body } = await importCourse('ada');
    const key = body.courseKey!;
    await call('PUT', `/api/bake/bundles/${key}`, { token: BAKE_TOKEN, body: bundleFor(key) });
    await call('PUT', `/api/bake/bundles/${key}/chunks/2`, { token: BAKE_TOKEN, body: { index: 2 } });
    return key;
  }

  it('serves the bundle and its chunks to an account that imported the course', async () => {
    const key = await baked();
    const res = await call('GET', `/api/me/bundles/${key}`, { token: 'ada' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(((await res.json()) as { courseId: string }).courseId).toBe(`built-${key}`);
    expect((await call('GET', `/api/me/bundles/${key}/chunks/2`, { token: 'ada' })).status).toBe(200);
  });

  it('answers 404 to another account and 401 when signed out (AC3)', async () => {
    const key = await baked();
    expect((await call('GET', `/api/me/bundles/${key}`, { token: 'ben' })).status).toBe(404);
    expect((await call('GET', `/api/me/bundles/${key}/chunks/2`, { token: 'ben' })).status).toBe(404);
    expect((await call('GET', `/api/me/bundles/${key}`)).status).toBe(401);
  });

  it('answers 404 before the bake has landed', async () => {
    const { body } = await importCourse('ada');
    expect((await call('GET', `/api/me/bundles/${body.courseKey}`, { token: 'ada' })).status).toBe(404);
  });
});

describe('the sign-in check (FR9)', () => {
  type Status = { courses: { courseKey: string; name: string; state: string }[] };
  const status = async (token = 'ada') => (await (await call('GET', '/api/me/built-courses/status', { token })).json()) as Status;

  it("lists the rower's courses with each bundle's state", async () => {
    const { body } = await importCourse('ada');
    const key = body.courseKey!;
    expect((await status()).courses).toEqual([{ courseKey: key, name: 'Reservoir 2 km', state: 'queued' }]);
    await call('PUT', `/api/bake/bundles/${key}`, { token: BAKE_TOKEN, body: bundleFor(key) });
    expect((await status()).courses[0]?.state).toBe('ready');
    expect((await status('ben')).courses).toEqual([]);
  });

  it('queues a stale bundle again', async () => {
    const { body } = await importCourse('ada');
    const key = body.courseKey!;
    await call('PUT', `/api/bake/bundles/${key}`, { token: BAKE_TOKEN, body: bundleFor(key) });
    now += BUNDLE_STALE_MS + DAY;
    expect((await status()).courses[0]?.state).toBe('queued');
    const { courses } = (await (await call('GET', '/api/bake/queue', { token: BAKE_TOKEN })).json()) as { courses: unknown[] };
    expect(courses).toHaveLength(1);
  });

  it('queues a course that gave up baking again after a day, not before', async () => {
    const { body } = await importCourse('ada');
    const key = body.courseKey!;
    for (let i = 0; i < BAKE_MAX_ATTEMPTS; i++) {
      await call('POST', `/api/bake/failures/${key}`, { token: BAKE_TOKEN, body: { reason: 'geofabrik' } });
    }
    expect((await status()).courses[0]?.state).toBe('failed');
    now += DAY + 1;
    expect((await status()).courses[0]?.state).toBe('queued');
  });

  it('needs a sign-in', async () => {
    expect((await call('GET', '/api/me/built-courses/status')).status).toBe(401);
  });
});

describe('lifecycle (FR10)', () => {
  it('removing a course from the last account that holds it deletes the course and its bundle (AC6)', async () => {
    const { body } = await importCourse('ada');
    await importCourse('ben');
    const key = body.courseKey!;
    await call('PUT', `/api/bake/bundles/${key}`, { token: BAKE_TOKEN, body: bundleFor(key) });
    await call('PUT', `/api/bake/bundles/${key}/chunks/0`, { token: BAKE_TOKEN, body: { index: 0 } });

    expect((await call('DELETE', `/api/me/built-courses/${key}`, { token: 'ada' })).status).toBe(204);
    expect(bundles.objects.size).toBe(2);
    expect((await call('GET', `/api/me/bundles/${key}`, { token: 'ada' })).status).toBe(404);

    expect((await call('DELETE', `/api/me/built-courses/${key}`, { token: 'ben' })).status).toBe(204);
    expect(bundles.objects.size).toBe(0);
    expect(db.raw.prepare('SELECT count(*) AS n FROM built_courses').get()).toEqual({ n: 0 });
  });

  it('drops a bundle nobody has read for 180 days, keeping the course so the sign-in check can re-queue it', async () => {
    const { body } = await importCourse('ada');
    const key = body.courseKey!;
    await call('PUT', `/api/bake/bundles/${key}`, { token: BAKE_TOKEN, body: bundleFor(key) });
    await call('GET', `/api/me/bundles/${key}`, { token: 'ada' });
    now += BUNDLE_UNUSED_MS - DAY;
    await runBuiltCourseRetention(db.d1, kvBundleStore(bundles), now);
    expect(bundles.objects.size).toBe(1);
    now += 2 * DAY;
    await runBuiltCourseRetention(db.d1, kvBundleStore(bundles), now);
    expect(bundles.objects.size).toBe(0);
    const { courses } = (await (await call('GET', '/api/me/built-courses/status', { token: 'ada' })).json()) as {
      courses: { state: string }[];
    };
    expect(courses[0]?.state).toBe('queued');
  });

  it('deletes a course whose last account was deleted', async () => {
    await importCourse('ada');
    db.raw.exec('DELETE FROM users');
    await runBuiltCourseRetention(db.d1, kvBundleStore(bundles), now);
    expect(db.raw.prepare('SELECT count(*) AS n FROM built_courses').get()).toEqual({ n: 0 });
  });
});

describe('telemetry (FR11, D6-a)', () => {
  it('adds a builtCourses summary of counts to the usage stats, naming no course', async () => {
    env = { ...env, TELEMETRY_READ_KEY: READ_KEY };
    const realNow = Date.now();
    now = realNow;
    const { body } = await importCourse('ada');
    await importCourse('ben');
    const key = body.courseKey!;
    now = realNow + 60_000;
    await call('PUT', `/api/bake/bundles/${key}`, { token: BAKE_TOKEN, body: bundleFor(key) });
    await handler.fetch(
      new Request('https://api.test/api/telemetry', {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schemaVersion: 1,
          runId: 'run-12345678',
          events: [
            { at: 1, kind: 'built-course:import', detail: { outcome: 'ok' } },
            { at: 2, kind: 'built-course:import', detail: { outcome: 'refused', reason: 'schema' } },
            { at: 3, kind: 'built-course:bundle', detail: { source: 'private', ageDays: 0, loadMs: 120 } },
            { at: 4, kind: 'built-course:bundle', detail: { source: 'live' } },
          ],
        }),
      }),
      env,
    );
    const res = await handler.fetch(
      new Request('https://api.test/api/telemetry/stats', { headers: { Authorization: `Bearer ${READ_KEY}` } }),
      env,
    );
    const text = await res.text();
    const { builtCourses } = JSON.parse(text) as { builtCourses: Record<string, unknown> };
    expect(builtCourses).toMatchObject({
      imports: 1,
      refusals: 1,
      courses: 1,
      accounts: 2,
      queued: 0,
      waitP50Ms: 60_000,
      rowsWithBundle: 1,
      rowsLive: 1,
    });
    expect(text).not.toContain(key);
    expect(text).not.toContain('Reservoir');
  });
});
