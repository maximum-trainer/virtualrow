import { Effect, Either } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { BuiltCourseRefused, type BuiltCourseStatus } from '../lib/adapters/builtCourseService';
import type { AuthEvent } from '../lib/adapters/authService';
import type { WaterRoute } from '../lib/types/index';
import { builtCourseSignInCheck, importBuiltCourseFile, startBuiltCourseSession } from '../lib/ui/sharedBuiltCourses';

// #1713 FR1 / FR9 / FR11 — the import and the sign-in check, with telemetry
// that carries counts and reason codes, never a course (D6-a).

const KEY = '1'.repeat(64);
const OTHER = '2'.repeat(64);
const route = { id: 'rn', name: 'Reservoir', externalId: `built-${KEY}` } as unknown as WaterRoute;
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.either(effect));

describe('importBuiltCourseFile', () => {
  it('registers the file, then imports it as built-<key>, and records an ok import', async () => {
    const record = vi.fn();
    const importBuiltCourse = vi.fn(async () => route);
    const course = { name: 'Reservoir', polygons: [] };
    const result = await run(
      importBuiltCourseFile('{}', {
        courses: { register: () => Effect.succeed({ courseKey: KEY, state: 'queued' as const, course }) },
        rownative: { importBuiltCourse },
        record,
      }),
    );
    expect(result).toEqual(Either.right(route));
    expect(importBuiltCourse).toHaveBeenCalledWith(course, `built-${KEY}`);
    expect(record).toHaveBeenCalledWith('built-course:import', { outcome: 'ok' });
  });

  it('records a refusal with its reason code only, and imports nothing', async () => {
    const record = vi.fn();
    const importBuiltCourse = vi.fn(async () => route);
    const result = await run(
      importBuiltCourseFile('{}', {
        courses: { register: () => Effect.fail(new BuiltCourseRefused({ message: 'Not a course.', reason: 'schema' })) },
        rownative: { importBuiltCourse },
        record,
      }),
    );
    expect(Either.isLeft(result) && result.left._tag).toBe('BuiltCourseRefused');
    expect(importBuiltCourse).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledWith('built-course:import', { outcome: 'refused', reason: 'schema' });
  });
});

describe('the sign-in check (FR9)', () => {
  const statuses: BuiltCourseStatus[] = [
    { courseKey: KEY, name: 'Reservoir', state: 'ready' },
    { courseKey: OTHER, name: 'Canal', state: 'queued' },
  ];

  it('pre-loads the ready bundles only, and records counts with no course in them', async () => {
    const load = vi.fn(async () => ({ bundle: null, status: 'missing' as const }));
    const record = vi.fn();
    await run(
      builtCourseSignInCheck({
        auth: { isAuthenticated: true, subscribe: () => () => undefined },
        courses: { status: () => Effect.succeed(statuses), available: true },
        bundles: { load },
        now: () => 0,
        record,
      }),
    );
    expect(load.mock.calls).toEqual([[`built-${KEY}`]]);
    expect(record).toHaveBeenCalledWith('built-course:signin-check', { ready: 1, queued: 1, stale: 0, missing: 0, failed: 0, checkMs: 0 });
    expect(JSON.stringify(record.mock.calls)).not.toMatch(/Reservoir|Canal|1111/);
  });

  it('runs at start for a signed-in rower and at each sign-in, not at sign-out', async () => {
    let listener: (event: AuthEvent) => void = () => undefined;
    const status = vi.fn(() => Effect.succeed(statuses));
    const deps = {
      auth: { isAuthenticated: true, subscribe: (l: (event: AuthEvent) => void) => ((listener = l), () => undefined) },
      courses: { status, available: true },
      bundles: { load: vi.fn(async () => ({ bundle: null, status: 'missing' as const })) },
      record: vi.fn(),
    };
    startBuiltCourseSession(deps);
    listener('signed-out');
    listener('signed-in');
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('does nothing in a build with no Worker', () => {
    const status = vi.fn(() => Effect.succeed(statuses));
    startBuiltCourseSession({
      auth: { isAuthenticated: true, subscribe: () => () => undefined },
      courses: { status, available: false },
      bundles: { load: vi.fn() },
    });
    expect(status).not.toHaveBeenCalled();
  });
});
