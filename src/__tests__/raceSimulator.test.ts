// #1414 (RR-17) — the 🐛 panel's "Simulate a race" entry: points the shared
// store at the local simulator, makes and joins the race, and hands back.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => null }));
vi.mock('../lib/adapters/authService', () => ({ authService: { getAccessToken: () => null } }));

const settings = {
  kind: 'regatta' as const,
  distanceM: 500,
  crews: 6,
  paceMps: 4.5,
  spm: 30,
  variability: 0.05,
  falseStart: false,
  stopAtM: null,
  disconnectForS: null,
  sprintFinish: false,
};

// The first test pays for loading the race store and simulator; on a loaded
// machine that alone has crossed the 5 s default.
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => vi.useRealTimers());

describe('startSimulatedRace / endSimulatedRace (#1414)', () => {
  it('makes a six-crew race the rower hosts, with no server or sign-in, then hands back', async () => {
    vi.useFakeTimers();
    const { RaceStore } = await import('../lib/ui/raceStore.svelte');
    const { serverRaceDeps } = await import('../lib/ui/sharedRaceStore');
    const { startSimulatedRace, endSimulatedRace } = await import('../lib/entry/raceSimulator');
    const store = new RaceStore(serverRaceDeps());
    expect(store.available).toBe(false);

    const id = await startSimulatedRace(store, settings, { id: 'r1', name: 'River' });
    expect(id).not.toBeNull();
    expect(store.available).toBe(true);
    expect(store.simulated).toBe(true);
    expect(store.isHost).toBe(true);
    expect(store.entered).toBe(true);
    expect(store.race?.entries).toHaveLength(6);

    store.connect();
    vi.advanceTimersByTime(10);
    expect(store.live?.crews).toHaveLength(6);
    store.start();
    // #1411 FR3 — the start is called; "Go" is told only once it is set.
    expect(store.started).toBe(true);
    expect(store.state).toBe('racing');

    endSimulatedRace(store);
    expect(store.simulated).toBe(false);
    expect(store.available).toBe(false);
    expect(store.race).toBeNull();
    expect(store.live).toBeNull();
  });
});

describe('startPracticeRace (#1516 UX-08)', () => {
  it('FR2 makes a practice regatta with five bots that the rower hosts, even where debug tools are off', async () => {
    vi.resetModules();
    vi.doMock('../lib/deployEnv', async (orig) => ({ ...(await orig<typeof import('../lib/deployEnv')>()), DEBUG_TOOLS: false }));
    try {
      vi.useFakeTimers();
      const { RaceStore } = await import('../lib/ui/raceStore.svelte');
      const { serverRaceDeps } = await import('../lib/ui/sharedRaceStore');
      const { startPracticeRace, startSimulatedRace, endSimulatedRace } = await import('../lib/entry/raceSimulator');
      const store = new RaceStore(serverRaceDeps());
      // The 🐛 simulator stays debug-only…
      expect(await startSimulatedRace(store, settings, { id: 'r1', name: 'River' })).toBeNull();
      // …the practice race does not.
      const id = await startPracticeRace(store, { kind: 'regatta', distanceM: 500, level: 'even', myPaceS500: null }, { id: 'r1', name: 'River' });
      expect(id).not.toBeNull();
      expect(store.simulated).toBe(true);
      expect(store.isHost).toBe(true);
      expect(store.race?.entries.filter((e) => e.id.startsWith('bot:'))).toHaveLength(5);
      // FR3 — never listed.
      expect(store.race?.public ?? false).toBe(false);
      endSimulatedRace(store);
      expect(store.simulated).toBe(false);
    } finally {
      vi.doUnmock('../lib/deployEnv');
      vi.resetModules();
    }
  });
});
