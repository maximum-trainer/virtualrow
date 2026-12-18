import { describe, expect, it, vi } from 'vitest';
import { Effect } from 'effect';
import { SceneryStatusStore } from '../lib/ui/sceneryStatusStore.svelte';
import { LandscapeIndexUnavailable } from '../lib/adapters/landscapeBundleIndex';

const entries = new Map([['142', { waterway: true, landscape: true, elevation: true }]]);

describe('SceneryStatusStore', () => {
  it('answers null until the index has loaded, then a status per course', async () => {
    const store = new SceneryStatusStore({ load: () => Effect.succeed(entries), enabled: () => true });
    expect(store.forCourse('142')).toBeNull();
    await store.load();
    expect(store.forCourse('142')?.kind).toBe('real-world');
    expect(store.forCourse('150')?.kind).toBe('generic');
  });

  it('covers rownative routes only', async () => {
    const store = new SceneryStatusStore({ load: () => Effect.succeed(entries), enabled: () => true });
    await store.load();
    expect(store.forRoute({ source: 'rownative', externalId: '142' })?.kind).toBe('real-world');
    expect(store.forRoute({ source: 'imported', externalId: '142' })).toBeNull();
  });

  it('loads once', async () => {
    const load = vi.fn(() => Effect.succeed(entries));
    const store = new SceneryStatusStore({ load, enabled: () => true });
    await Promise.all([store.load(), store.load()]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('stays silent when bundles are off or the index fails', async () => {
    const off = new SceneryStatusStore({ load: () => Effect.succeed(entries), enabled: () => false });
    await off.load();
    expect(off.forCourse('142')).toBeNull();
    const failed = new SceneryStatusStore({
      load: () => Effect.fail(new LandscapeIndexUnavailable({ message: 'HTTP 404' })),
      enabled: () => true,
    });
    await failed.load();
    expect(failed.forCourse('142')).toBeNull();
  });
});

// #1574 D1-a — a guest may row any course with a pre-baked bundle.
describe('SceneryStatusStore.isPreBaked (#1574)', () => {
  it('is true for a course the index lists with any baked layer', async () => {
    const store = new SceneryStatusStore({
      load: () =>
        Effect.succeed(
          new Map([
            ['142', { waterway: true, landscape: true, elevation: true }],
            ['204', { waterway: true, landscape: true, elevation: false }],
            ['999', { waterway: false, landscape: false, elevation: false }],
          ]),
        ),
      enabled: () => true,
    });
    expect(store.isPreBaked('142')).toBe(false);
    await store.load();
    expect(store.isPreBaked('142')).toBe(true);
    expect(store.isPreBaked('204')).toBe(true);
    expect(store.isPreBaked('999')).toBe(false);
    expect(store.isPreBaked('150')).toBe(false);
    expect(store.isPreBaked(undefined)).toBe(false);
  });
});
