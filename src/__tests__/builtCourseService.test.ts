import { Effect, Either } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import {
  BuiltCourseService,
  builtCourseId,
  courseKeyOf,
  readCourseFile,
  MAX_COURSE_FILE_BYTES,
} from '../lib/adapters/builtCourseService';

// #1713 FR1/FR2/FR9 — the client of the Worker's built-course routes.

const KEY = 'c'.repeat(64);
const COURSE = { id: 'r-1', name: 'Reservoir', polygons: [{ order: 0, points: [] }, { order: 1, points: [] }] };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.either(effect));
const service = (fetchImpl: typeof fetch, token: string | null = 'tok') =>
  new BuiltCourseService({ baseUrl: 'https://api.test/', getToken: async () => token, fetch: fetchImpl });

describe('built course ids', () => {
  it('round-trip a course key, and refuse anything else (law)', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[0-9a-f]{64}$/), (key) => courseKeyOf(builtCourseId(key)) === key),
    );
    fc.assert(fc.property(fc.string(), (id) => courseKeyOf(id) === null || /^built-[0-9a-f]{64}$/.test(id)));
    expect(courseKeyOf('142')).toBeNull();
    expect(courseKeyOf(`built-${KEY.slice(1)}`)).toBeNull();
  });
});

describe('readCourseFile', () => {
  it('accepts a rownative course and refuses JSON that is not one, non-JSON and oversized files', async () => {
    expect(Either.isRight(await run(readCourseFile(JSON.stringify(COURSE))))).toBe(true);
    const refused = async (text: string) => {
      const result = await run(readCourseFile(text));
      return Either.isLeft(result) ? result.left.reason : null;
    };
    expect(await refused('{"name":"x"}')).toBe('schema');
    expect(await refused('[]')).toBe('schema');
    expect(await refused('<kml/>')).toBe('json');
    expect(await refused(' '.repeat(MAX_COURSE_FILE_BYTES + 1))).toBe('size');
  });
});

describe('BuiltCourseService.register', () => {
  it('posts the course with the bearer and returns its key and state', async () => {
    const fetchImpl = vi.fn(async () => json({ courseKey: KEY, state: 'queued' }, 201));
    const result = await run(service(fetchImpl).register(JSON.stringify(COURSE)));
    expect(result).toEqual(Either.right({ courseKey: KEY, state: 'queued', course: COURSE }));
    expect(fetchImpl).toHaveBeenCalledWith('https://api.test/api/me/built-courses', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ course: COURSE }),
    });
  });

  it('tells a signed-out rower, a refused file and an unreachable server apart', async () => {
    const tag = async (s: BuiltCourseService) => {
      const r = await run(s.register(JSON.stringify(COURSE)));
      return Either.isLeft(r) ? r.left._tag : 'ok';
    };
    const never = vi.fn(async () => json({}));
    expect(await tag(service(never, null))).toBe('BuiltCourseSignedOut');
    expect(never).not.toHaveBeenCalled();
    expect(await tag(service(vi.fn(async () => json({ error: 'unauthorized' }, 401))))).toBe('BuiltCourseSignedOut');
    expect(await tag(service(vi.fn(async () => json({ error: 'invalid-polygons' }, 400))))).toBe('BuiltCourseRefused');
    expect(await tag(service(vi.fn(async () => json({ error: 'x' }, 503))))).toBe('BuiltCourseUnreachable');
    expect(await tag(service(vi.fn(async () => Promise.reject(new Error('offline')))))).toBe('BuiltCourseUnreachable');
    expect(await tag(new BuiltCourseService({ baseUrl: null, getToken: async () => 'tok' }))).toBe('BuiltCourseUnreachable');
  });

  it('shows the Worker refusal in words the rower can act on', async () => {
    const r = await run(service(vi.fn(async () => json({ error: 'invalid-polygons' }, 400))).register(JSON.stringify(COURSE)));
    expect(Either.isLeft(r) && r.left.message).toMatch(/start and a finish gate/);
  });
});

describe('BuiltCourseService.status and remove', () => {
  it("reads the account's courses, dropping malformed rows", async () => {
    const fetchImpl = vi.fn(async () =>
      json({ courses: [{ courseKey: KEY, name: 'Reservoir', state: 'ready' }, { courseKey: 'x', name: 'y', state: 'ready' }] }),
    );
    expect(await run(service(fetchImpl).status())).toEqual(Either.right([{ courseKey: KEY, name: 'Reservoir', state: 'ready' }]));
    expect(fetchImpl).toHaveBeenCalledWith('https://api.test/api/me/built-courses/status', {
      method: 'GET',
      headers: { Authorization: 'Bearer tok' },
    });
  });

  it('deletes a course by key', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    expect(Either.isRight(await run(service(fetchImpl).remove(KEY)))).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(`https://api.test/api/me/built-courses/${KEY}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok' },
    });
  });
});
