import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Effect, Either } from 'effect';
import {
  __resetWorkoutStreamsPortForTesting,
  __setWorkoutStreamsPortForTesting,
  clearSessions,
  loadBestSessionOnRoute,
  loadSessions,
  loadSessionStreams,
  loadSummaries,
  localStorageBytesFor,
  markSessionUploaded,
  migrateLegacyLocalStorage,
  onSaveFailure,
  saveCompletedSession,
  saveSession,
  streamsOf,
  summaryOf,
} from '../lib/adapters/localStorageWorkoutStore';
import { createIndexedDbWorkoutStreamsStore } from '../lib/adapters/indexedDbWorkoutStreamsStore';
import type { ActivitySample, HeartRateSample, WorkoutSession } from '../lib/types/index';

/**
 * Local persistence for a finished row (issue #221, R6; #1131 FR1–FR3). The
 * suite covers the save/load split between localStorage (summaries) and
 * IndexedDB (streams), the migration from the legacy whole-session layout,
 * and the AC1 budget ("30 stored 60-minute sessions, localStorage under 100 kB").
 */

const USER = 'i12345';
const LEGACY_KEY = `virtualrow:sessions-v1:${USER}`;
const NEW_KEY = `virtualrow:sessions:${USER}`;
let dbCounter = 0;

function freshStore(): void {
  dbCounter += 1;
  __setWorkoutStreamsPortForTesting(
    createIndexedDbWorkoutStreamsStore({
      databaseName: `virtualrow:workout-streams:test:${dbCounter}`,
    }),
  );
}

function makeSession(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: 's-1',
    routeId: 'r1',
    routeName: 'Charles River - DeWolfe to Soldiers Field Rev F',
    startTime: new Date('2026-03-14T08:00:00Z'),
    endTime: new Date('2026-03-14T08:21:14Z'),
    duration: 1274,
    distance: 5000,
    averagePace: 127,
    calories: 240,
    splits: [],
    isActive: false,
    samples: [{ t: 0, distance: 0 }],
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
}

describe('localStorageWorkoutStore', () => {
  beforeEach(() => {
    freshStore();
    localStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
    __resetWorkoutStreamsPortForTesting();
    vi.restoreAllMocks();
  });

  it('persists a completed row for a signed-in athlete (AC6.1)', () => {
    saveCompletedSession(USER, makeSession(), { isDemo: false });
    const stored = loadSessions(USER);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id: 's-1', routeName: 'Charles River - DeWolfe to Soldiers Field Rev F', distance: 5000 });
    expect(stored[0]?.startTime).toBeInstanceOf(Date);
  });

  it('stores nothing for a guest row (AC6.4)', () => {
    saveCompletedSession(USER, makeSession({ isGuest: true }), { isDemo: false });
    expect(loadSessions(USER)).toEqual([]);
  });

  it('stores nothing for a demo row (AC6.4)', () => {
    saveCompletedSession(USER, makeSession(), { isDemo: true });
    expect(loadSessions(USER)).toEqual([]);
  });

  it('stores nothing when there is no signed-in athlete (AC6.4)', () => {
    saveCompletedSession('', makeSession(), { isDemo: false });
    expect(loadSessions('')).toEqual([]);
  });

  it('records the intervals.icu activity id against the stored row (AC6.2)', () => {
    saveCompletedSession(USER, makeSession(), { isDemo: false });
    markSessionUploaded(USER, 's-1', 'i9090');
    const [stored] = loadSessions(USER);
    expect(stored?.uploadedActivityId).toBe('i9090');
  });

  it('leaves an unsaved row without an activity id (AC6.2)', () => {
    saveCompletedSession(USER, makeSession(), { isDemo: false });
    expect(loadSessions(USER)[0]?.uploadedActivityId).toBeUndefined();
  });

  it('ignores an upload for a row it never stored', () => {
    markSessionUploaded(USER, 'not-here', 'i1');
    expect(loadSessions(USER)).toEqual([]);
  });

  it('does not duplicate a row saved twice', () => {
    const session = makeSession();
    saveSession(USER, session);
    saveSession(USER, session);
    expect(loadSessions(USER)).toHaveLength(1);
  });

  it('reports a quota failure through the save-failure channel (FR4)', () => {
    const failures: unknown[] = [];
    const unsub = onSaveFailure((f) => failures.push(f));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });

    expect(() => saveCompletedSession(USER, makeSession(), { isDemo: false })).not.toThrow();
    expect(failures.length).toBeGreaterThanOrEqual(1);
    expect((failures[0] as { kind: string }).kind).toBe('quota-exceeded');
    unsub();
  });

  it("keeps each athlete's rows separate", () => {
    saveCompletedSession(USER, makeSession(), { isDemo: false });
    saveCompletedSession('i999', makeSession({ id: 's-2' }), { isDemo: false });
    expect(loadSessions(USER).map((s) => s.id)).toEqual(['s-1']);
    expect(loadSessions('i999').map((s) => s.id)).toEqual(['s-2']);
    clearSessions('i999');
  });

  it('clearSessions also drops the #1144 progress record (PBs) on sign-out', () => {
    localStorage.setItem(`virtualrow:progress:${USER}`, JSON.stringify({ version: 1, bests: [], pbsBySession: {} }));
    clearSessions(USER);
    expect(localStorage.getItem(`virtualrow:progress:${USER}`)).toBeNull();
  });

  it('writes streams only to IndexedDB, not to localStorage (FR1)', async () => {
    const samples: ActivitySample[] = Array.from({ length: 3600 }, (_, i) => ({
      t: i,
      distance: i * 3,
    }));
    const heartRateSamples: HeartRateSample[] = Array.from({ length: 1800 }, (_, i) => ({
      bpm: 150,
      timestamp: new Date(1_000_000 + i * 1_000),
    }));
    saveCompletedSession(USER, makeSession({ samples, heartRateSamples }), { isDemo: false });
    await flushMicrotasks();

    const stored = localStorage.getItem(NEW_KEY);
    expect(stored).not.toBeNull();
    expect(stored).not.toContain('"samples"');
    expect(stored).not.toContain('"heartRateSamples"');

    const streams = await loadSessionStreams('s-1');
    expect(streams?.samples).toHaveLength(3600);
    expect(streams?.heartRateSamples).toHaveLength(1800);
  });

  it('30 stored 60-minute sessions keep localStorage under 100 kB (AC1)', () => {
    for (let i = 0; i < 30; i += 1) {
      saveCompletedSession(
        USER,
        makeSession({
          id: `row-${i}`,
          samples: Array.from({ length: 3600 }, (_, k) => ({ t: k, distance: k * 3 })),
          heartRateSamples: Array.from({ length: 18_000 }, (_, k) => ({
            bpm: 150,
            timestamp: new Date(1_000_000 + k * 200),
          })),
        }),
        { isDemo: false },
      );
    }
    const bytes = localStorageBytesFor(USER);
    expect(bytes).toBeLessThan(100 * 1024);
    expect(loadSummaries(USER)).toHaveLength(30);
  });

  it('loadBestSessionOnRoute hydrates samples from IndexedDB', async () => {
    const samples: ActivitySample[] = Array.from({ length: 100 }, (_, i) => ({
      t: i,
      distance: i * 3,
    }));
    saveCompletedSession(USER, makeSession({ id: 'fast', averagePace: 110, samples }), {
      isDemo: false,
    });
    saveCompletedSession(USER, makeSession({ id: 'slow', averagePace: 150, samples }), {
      isDemo: false,
    });
    await flushMicrotasks();

    const best = await loadBestSessionOnRoute(USER, 'r1');
    expect(best?.id).toBe('fast');
    expect(best?.samples).toHaveLength(100);
  });

  // #1425 (RR-27) FR3 — a row begun part-way is kept, but is no ghost.
  it('keeps a part-way row but never offers it as the best ghost', async () => {
    const samples: ActivitySample[] = Array.from({ length: 10 }, (_, i) => ({ t: i, distance: i * 3 }));
    saveCompletedSession(USER, makeSession({ id: 'slow', averagePace: 150, samples }), { isDemo: false });
    saveCompletedSession(USER, makeSession({ id: 'partway', averagePace: 100, samples, startOffsetM: 2_270 }), { isDemo: false });
    await flushMicrotasks();
    expect(loadSummaries(USER).find((s) => s.id === 'partway')?.startOffsetM).toBe(2_270);
    expect((await loadBestSessionOnRoute(USER, 'r1'))?.id).toBe('slow');
  });

  it('migrates 5 legacy sessions into summaries + stream records and removes the old key (AC3)', async () => {
    const legacy = Array.from({ length: 5 }, (_, i) =>
      makeSession({
        id: `row-${i}`,
        samples: [
          { t: 0, distance: 0 },
          { t: 1, distance: 3 },
        ],
      }),
    );
    localStorage.setItem(LEGACY_KEY, JSON.stringify(legacy));

    const { migrated } = await migrateLegacyLocalStorage(USER);
    expect(migrated).toBe(5);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();

    const summaries = loadSummaries(USER);
    expect(summaries).toHaveLength(5);
    expect(summaries.every((s) => s.sampleCount === 2)).toBe(true);

    for (const s of summaries) {
      const streams = await loadSessionStreams(s.id);
      expect(streams?.samples).toHaveLength(2);
    }
  });

  it('migration is idempotent — a second call does nothing', async () => {
    const legacy = [makeSession({ id: 'only' })];
    localStorage.setItem(LEGACY_KEY, JSON.stringify(legacy));

    await migrateLegacyLocalStorage(USER);
    const first = loadSummaries(USER);
    const second = await migrateLegacyLocalStorage(USER);
    expect(second.migrated).toBe(0);
    expect(loadSummaries(USER)).toEqual(first);
  });

  it('summaryOf drops streams and records their counts', () => {
    const summary = summaryOf(
      makeSession({
        samples: Array.from({ length: 10 }, (_, i) => ({ t: i, distance: 0 })),
        heartRateSamples: [{ bpm: 150, timestamp: new Date(1) }],
      }),
    );
    expect(summary.sampleCount).toBe(10);
    expect('samples' in summary).toBe(false);
  });

  describe('keeps heart rate out of localStorage (CodeQL js/clear-text-storage-of-sensitive-data)', () => {
    const hrSession = (): WorkoutSession =>
      makeSession({
        heartRateAvg: 151,
        heartRateMax: 178,
        heartRateSamples: [{ bpm: 150, timestamp: new Date(1) }],
      });

    it('summaryOf carries no heart-rate field', () => {
      const summary = summaryOf(hrSession());
      expect(Object.keys(summary).filter((k) => /heart/i.test(k))).toEqual([]);
    });

    it('streamsOf carries the average and max bpm to IndexedDB', () => {
      const streams = streamsOf(hrSession());
      expect(streams.heartRateAvg).toBe(151);
      expect(streams.heartRateMax).toBe(178);
    });

    it('a saved row writes no heart rate to localStorage', () => {
      saveCompletedSession(USER, hrSession(), { isDemo: false });
      const raw = localStorage.getItem(NEW_KEY) ?? '';
      expect(raw).not.toMatch(/heart/i);
      expect(raw).not.toContain('151');
      expect(raw).not.toContain('178');
    });

    it('scrubs heart rate that an older build left in localStorage', () => {
      localStorage.setItem(
        NEW_KEY,
        JSON.stringify([{ ...summaryOf(makeSession()), heartRateAvg: 151, heartRateMax: 178, heartRateSampleCount: 1 }]),
      );
      const summaries = loadSummaries(USER);
      expect(summaries).toHaveLength(1);
      expect(Object.keys(summaries[0] ?? {}).filter((k) => /heart/i.test(k))).toEqual([]);
      expect(localStorage.getItem(NEW_KEY) ?? '').not.toMatch(/heart/i);
    });

    it('legacy migration writes no heart rate to localStorage', async () => {
      localStorage.setItem(LEGACY_KEY, JSON.stringify([hrSession()]));
      await migrateLegacyLocalStorage(USER);
      expect(localStorage.getItem(NEW_KEY) ?? '').not.toMatch(/heart/i);
      const streams = await loadSessionStreams('s-1');
      expect(streams?.heartRateAvg).toBe(151);
    });

    it('loadBestSessionOnRoute hydrates average and max bpm from IndexedDB', async () => {
      saveCompletedSession(
        USER,
        { ...hrSession(), samples: [{ t: 0, distance: 0 }, { t: 1, distance: 3 }] },
        { isDemo: false },
      );
      await flushMicrotasks();
      const best = await loadBestSessionOnRoute(USER, 'r1');
      expect(best?.heartRateAvg).toBe(151);
      expect(best?.heartRateMax).toBe(178);
    });
  });

  it('summaryOf keeps what the scenery was built from (#1181 FR4)', () => {
    expect(summaryOf(makeSession({ enrichmentSource: 'bundle' })).enrichmentSource).toBe('bundle');
    expect('enrichmentSource' in summaryOf(makeSession())).toBe(false);
  });

  it('a port error surfaces as a save failure (FR4)', async () => {
    __setWorkoutStreamsPortForTesting({
      put: () => Effect.fail({ _tag: 'WorkoutStreamsUnavailable', message: 'nope' } as never),
      get: () => Effect.succeed(null),
      delete: () => Effect.succeed(undefined),
      deleteAll: () => Effect.succeed(undefined),
    });
    const failures: Array<{ kind: string; message: string }> = [];
    const unsub = onSaveFailure((f) => failures.push({ kind: f.kind, message: f.message }));

    saveCompletedSession(USER, makeSession(), { isDemo: false });
    await flushMicrotasks();

    expect(failures.some((f) => f.kind === 'streams-unavailable')).toBe(true);
    unsub();
  });

  it('bestPaceOnRoute is served from summaries alone (FR1 read path)', () => {
    saveCompletedSession(USER, makeSession({ id: 'a', averagePace: 115 }), { isDemo: false });
    saveCompletedSession(USER, makeSession({ id: 'b', averagePace: 130 }), { isDemo: false });
    // Reading summaries never touches IndexedDB — a synchronous call is enough.
    const summaries = loadSummaries(USER);
    const min = summaries.map((s) => s.averagePace).reduce((a, b) => Math.min(a, b), Infinity);
    expect(min).toBe(115);
    // Belt-and-braces: the Effect that `Effect.fail` would emit isn't observable here,
    // because no call was made.
    void Either;
  });
});
