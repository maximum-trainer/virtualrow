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
