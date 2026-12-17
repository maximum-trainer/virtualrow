// #1414 (RR-17) — the local race simulator: the races API and room run in the
// browser on the real raceSession rules, with scripted bots.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Effect } from 'effect';
import { createLocalRaceWorld, LOCAL_YOU_ID, simulatedBots, type BotConfig } from '../lib/adapters/localRaceRoom';
import { START_LEAD_MS } from '../lib/domain/raceSession';
import { GO_INTERVAL_MAX_MS, GO_INTERVAL_MIN_MS, GO_TO_START_MS } from '../lib/domain/race';
import type { RaceRoomEvent, RaceRoomState } from '../lib/adapters/raceRoomClient';

const bot = (name: string, paceMps = 5, script: BotConfig['script'] = undefined): BotConfig => ({
  name,
  paceMps,
  spm: 30,
  variability: 0,
  ...(script ? { script } : {}),
});

const make = (bots: BotConfig[]) => createLocalRaceWorld({ bots, jitterMs: 100, random: () => 0.5 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => {
  vi.useRealTimers();
});

const createAndJoin = (world: ReturnType<typeof make>, kind: 'regatta' | 'head' = 'regatta', distanceM = 500) => {
  const race = Effect.runSync(world.api.create({ kind, routeId: 'r1', routeName: 'River', distanceM, handicaps: false }));
  return Effect.runSync(world.api.join(race.id, { displayName: 'Me' }));
};

describe('localRaceRoom API', () => {
  it('creates a race the rower at the keyboard hosts, with the bots entered', () => {
    const world = make([bot('A'), bot('B')]);
    const race = createAndJoin(world);
    expect(race.hostId).toBe(LOCAL_YOU_ID);
    expect(race.you).toBe(LOCAL_YOU_ID);
    expect(race.state).toBe('open');
    expect(race.entries.map((e) => e.name)).toEqual(['A', 'B', 'Me']);
    expect(Effect.runSync(world.api.get(race.id)).entries).toHaveLength(3);
  });

  it('caps a regatta at six lanes: five bots and you', () => {
    const world = make(Array.from({ length: 19 }, (_, i) => bot(`B${i}`)));
    expect(createAndJoin(world).entries).toHaveLength(6);
    expect(createAndJoin(world, 'head').entries).toHaveLength(20);
  });

  it('#1410 (RR-13) FR1 — refuses a race longer than its route, like the server', () => {
    const world = make([]);
    const out = Effect.runSync(Effect.either(world.api.create({ kind: 'regatta', routeId: 'r1', routeName: 'River', distanceM: 8000, handicaps: false, routeLengthM: 6000 })));
    expect(out._tag).toBe('Left');
  });

  it('refuses an unknown race like the server does', () => {
    const world = make([]);
    const out = Effect.runSync(Effect.either(world.api.get('nope')));
    expect(out._tag).toBe('Left');
  });
});

describe('localRaceRoom live race', () => {
  it('greets a socket with a snapshot, starts on the host call and lets the bots finish', () => {
    const world = make([bot('A', 5), bot('B', 4)]);
    const race = createAndJoin(world, 'regatta', 100);
    const conn = world.connect(race.id)!;
    const states: RaceRoomState[] = [];
    const events: RaceRoomEvent[] = [];
    conn.onState((s) => states.push(s));
    conn.onEvent((e) => events.push(e));
    vi.advanceTimersByTime(1);
    expect(states[0]?.crews).toHaveLength(3);

    conn.start();
    // #1411 FR3 — the room keeps "Go" to itself until it is set.
    expect(states.at(-1)!.goAtMs).toBeNull();
    const go = world.session(race.id)!.goAtMs!;
    expect(go).toBeGreaterThanOrEqual(1_000_001 + GO_TO_START_MS + GO_INTERVAL_MIN_MS);
    expect(go).toBeLessThanOrEqual(1_000_001 + GO_TO_START_MS + GO_INTERVAL_MAX_MS);
    expect(states.at(-1)!.crews.every((c) => c.lane !== null)).toBe(true);

    // You row too, through the same reading path (a 2:00 pace).
    let mine = 0;
    for (let t = 0; t < 45_000; t += 1000) {
      vi.advanceTimersByTime(1000);
      // #1411 FR5 — a standing start: still at the first reading after Go.
      if (Date.now() >= go + 1000) mine += 4.2;
      conn.sendReading(mine, 119);
    }
    const last = states.at(-1)!;
    expect(last.finished).toBe(true);
    expect(events.some((e) => e.kind === 'race-finished')).toBe(true);
    const a = last.crews.find((c) => c.name === 'A')!;
    const b = last.crews.find((c) => c.name === 'B')!;
    expect(a.finishSeconds).not.toBeNull();
    expect(b.finishSeconds!).toBeGreaterThan(a.finishSeconds!);
    // 100 m at 5 m/s, read once a second: within a reading of 20 s.
    expect(a.finishSeconds!).toBeGreaterThan(19);
    expect(a.finishSeconds!).toBeLessThan(22);
    expect(Effect.runSync(world.api.get(race.id)).state).toBe('finished');
    world.stop();
  });

  it('#1407 (RR-10) FR1 — the bots and you send a stroke the others row to', () => {
    const world = make([bot('A', 5)]);
    const race = createAndJoin(world, 'regatta', 500);
    const conn = world.connect(race.id)!;
    const states: RaceRoomState[] = [];
    conn.onState((s) => states.push(s));
    vi.advanceTimersByTime(1);
    conn.start();
    const go = world.session(race.id)!.goAtMs!;
    vi.advanceTimersByTime(go - Date.now() + 3000);
    conn.sendReading(12, 119, { spm: 24, strokePhase: 0.25, driveRatio: 0.4 });
    vi.advanceTimersByTime(1000);
    const last = states.at(-1)!;
    expect(last.crews.find((c) => c.name === 'A')!.stroke).toMatchObject({ spm: 30, driveRatio: 0.4 });
    expect(last.crews.find((c) => c.name === 'Me')!.stroke).toMatchObject({ spm: 24, strokePhase: 0.25 });
    world.stop();
  });

  it('a scripted false start is judged by the real rules', () => {
    const world = make([bot('Jumpy', 5, { falseStart: true })]);
    const race = createAndJoin(world);
    const conn = world.connect(race.id)!;
    const events: RaceRoomEvent[] = [];
    conn.onEvent((e) => events.push(e));
    conn.start();
    vi.advanceTimersByTime(START_LEAD_MS + 1000);
    expect(events.find((e) => e.kind === 'false-start')).toMatchObject({ crewId: 'bot:1', count: 1 });
    world.stop();
  });

  it('a bot told to stop stops, and one told to disconnect goes silent then returns', () => {
    const world = make([bot('Stopper', 5, { stopAtM: 30 }), bot('Dropper', 5, { disconnectAtM: 20, disconnectForS: 8 })]);
    const race = createAndJoin(world, 'regatta', 2000);
    const conn = world.connect(race.id)!;
    const states: RaceRoomState[] = [];
    conn.onState((s) => states.push(s));
    conn.start();
    const metresOf = (name: string) => states.at(-1)!.crews.find((c) => c.name === name)!.metres;
    // Dropper reaches 20 m about 4 s after Go and is silent for 8 s.
    vi.advanceTimersByTime(START_LEAD_MS + 6_000);
    const silent = metresOf('Dropper');
    expect(silent).toBeGreaterThanOrEqual(15);
    vi.advanceTimersByTime(4000);
    expect(metresOf('Dropper')).toBe(silent);
    vi.advanceTimersByTime(10_000);
    expect(metresOf('Dropper')).toBeGreaterThan(silent + 30);
    const stopped = metresOf('Stopper');
    expect(stopped).toBeGreaterThanOrEqual(30);
    expect(stopped).toBeLessThan(40);
    vi.advanceTimersByTime(5000);
    expect(metresOf('Stopper')).toBe(stopped);
    world.stop();
  });

  it('a sprint finish lifts the pace', () => {
    const world = make([bot('Even', 4), bot('Kicker', 4, { sprintFromM: 0 })]);
    const race = createAndJoin(world, 'regatta', 2000);
    const conn = world.connect(race.id)!;
    const states: RaceRoomState[] = [];
    conn.onState((s) => states.push(s));
    conn.start();
    vi.advanceTimersByTime(START_LEAD_MS + 20_000);
    const m = (name: string) => states.at(-1)!.crews.find((c) => c.name === name)!.metres;
    expect(m('Kicker')).toBeGreaterThan(m('Even') * 1.08);
    world.stop();
  });

  it('close() stops the socket hearing the room', () => {
    const world = make([bot('A')]);
    const race = createAndJoin(world);
    const conn = world.connect(race.id)!;
    const states: RaceRoomState[] = [];
    conn.onState((s) => states.push(s));
    conn.close();
    vi.advanceTimersByTime(5000);
    expect(states).toHaveLength(0);
    world.stop();
  });
});

describe('localRaceRoom judges DNS and DNF like the room (#1398 RR-01)', () => {
  it('a bot that stops is DNF 60 s later; you, never rowing, are DNS; the race finishes', () => {
    const world = make([bot('Stopper', 5, { stopAtM: 20 })]);
    const race = createAndJoin(world, 'regatta', 2000);
    const conn = world.connect(race.id)!;
    const states: RaceRoomState[] = [];
    conn.onState((s) => states.push(s));
    conn.start();
    vi.advanceTimersByTime(START_LEAD_MS + 31_000);
    expect(states.at(-1)!.crews.find((c) => c.name === 'Me')!.outcome).toBe('dns');
    vi.advanceTimersByTime(60_000);
    const last = states.at(-1)!;
    expect(last.crews.find((c) => c.name === 'Stopper')!.outcome).toBe('dnf');
    expect(last.finished).toBe(true);
    expect(Effect.runSync(world.api.get(race.id)).entries.map((e) => e.status)).toEqual(['dnf', 'dns']);
    world.stop();
  });
});

describe('simulatedBots (FR2)', () => {
  const settings = {
    kind: 'regatta' as const,
    distanceM: 1000,
    crews: 6,
    paceMps: 4.5,
    spm: 30,
    variability: 0.05,
    falseStart: true,
    stopAtM: 400,
    disconnectForS: 10,
    sprintFinish: true,
  };

  it('makes one bot fewer than the crews, capped at six lanes in a regatta', () => {
    expect(simulatedBots(settings)).toHaveLength(5);
    expect(simulatedBots({ ...settings, crews: 20 })).toHaveLength(5);
    expect(simulatedBots({ ...settings, kind: 'head', crews: 20 })).toHaveLength(19);
    expect(simulatedBots({ ...settings, crews: 1 })).toHaveLength(0);
  });

  it('spreads the paces around the chosen pace and gives each scripted event its own bot', () => {
    const bots = simulatedBots(settings);
    const paces = bots.map((b) => b.paceMps);
    expect(new Set(paces).size).toBe(5);
    expect(paces.reduce((a, b) => a + b, 0) / 5).toBeCloseTo(4.5, 6);
    expect(bots[0]!.script?.falseStart).toBe(true);
    expect(bots[1]!.script?.stopAtM).toBe(400);
    expect(bots[2]!.script).toMatchObject({ disconnectForS: 10 });
    expect(bots.every((b) => b.script?.sprintFromM === 750)).toBe(true);
    expect(bots[3]!.script?.falseStart).toBeUndefined();
  });
});

describe('#1430 (RR-15a) on the local bench', () => {
  it('FR1 — lists the open races this tab listed, not the link-only ones', () => {
    const world = make([bot('A')]);
    const listed = Effect.runSync(world.api.create({ kind: 'regatta', routeId: 'r1', routeName: 'River', distanceM: 500, handicaps: false, public: true }));
    Effect.runSync(world.api.create({ kind: 'regatta', routeId: 'r2', routeName: 'Hidden', distanceM: 500, handicaps: false }));
    expect(listed.public).toBe(true);
    const open = Effect.runSync(world.api.listOpen());
    expect(open.map((r) => [r.id, r.routeName, r.entries, r.maxCrews])).toEqual([[listed.id, 'River', 1, 6]]);
  });

  it('FR2 — the room starts a scheduled race itself for the ready crews, and it leaves the open list', () => {
    const world = make([bot('A'), bot('B')]);
    const at = Date.now() + 5_000;
    const race = Effect.runSync(world.api.create({ kind: 'regatta', routeId: 'r1', routeName: 'River', distanceM: 500, handicaps: false, public: true, scheduledAtMs: at }));
    expect(race.scheduledAtMs).toBe(at);
    const conn = world.connect(race.id)!;
    const states: RaceRoomState[] = [];
    conn.onState((s) => states.push(s));
    vi.advanceTimersByTime(4_000);
    expect(Effect.runSync(world.api.get(race.id)).state).toBe('open');
    vi.advanceTimersByTime(2_000);
    expect(world.session(race.id)!.attentionAtMs).not.toBeNull();
    // "Go to the start" is called within a bot tick of the time, "Attention" 10 s later.
    expect(world.session(race.id)!.attentionAtMs! - at - GO_TO_START_MS).toBeGreaterThanOrEqual(0);
    expect(world.session(race.id)!.attentionAtMs! - at - GO_TO_START_MS).toBeLessThan(1_000);
    expect(Effect.runSync(world.api.listOpen())).toEqual([]);
    expect(states.at(-1)!.scheduledAtMs).toBeNull();
  });
});
