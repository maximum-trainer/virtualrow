// #1143 — the race store: lobby, start on server time, the boat held until Go,
// opponents in their lanes.
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { REGATTA_COLOURS, hexToSrgb01 } from '../lib/scene/raceColours';
import { laneOffsets } from '../lib/domain/race';
import { RaceStore } from '../lib/ui/raceStore.svelte';
import { smoothRemoteRower } from '../lib/renderer/plan/remoteBoats';
import { planRemoteBoatFleet } from '../lib/renderer/plan/remoteBoatFleet';
import { RaceRejected, type Race, type RaceApiClient } from '../lib/adapters/raceApiClient';
import type { RaceConnectionStatus, RaceRefusal, RaceRoomConnection, RaceRoomEvent, RaceRoomState } from '../lib/adapters/raceRoomClient';

const race = (over: Partial<Race> = {}): Race => ({
  id: 'r1', kind: 'regatta', routeId: 'x', routeName: 'X', distanceM: 2000, hostId: 'me', handicaps: false,
  handicapVersion: null, state: 'open', goAtMs: null, entries: [{ id: 'me', name: 'Me', scullClass: null, category: null, lane: null, startOrder: null, falseStarts: 0, excluded: false, finishSeconds: null, adjustedSeconds: null }], you: 'me', ...over,
});

const api = (r: Race = race()): RaceApiClient => ({
  create: vi.fn(() => Effect.succeed(r)),
  get: vi.fn(() => Effect.succeed(r)),
  join: vi.fn(() => Effect.succeed(r)),
  listOpen: vi.fn(() => Effect.succeed([])),
});

const conn = () => {
  let server = 0;
  const states: ((s: RaceRoomState) => void)[] = [];
  const events: ((e: RaceRoomEvent) => void)[] = [];
  const statusListeners: ((s: RaceConnectionStatus) => void)[] = [];
  let status: RaceConnectionStatus = 'open';
  let refused: RaceRefusal | null = null;
  const c: RaceRoomConnection & {
    push: (s: Partial<RaceRoomState>) => void;
    emit: (e: RaceRoomEvent) => void;
    setServer: (t: number) => void;
    setStatus: (s: RaceConnectionStatus, r?: RaceRefusal | null) => void;
  } = {
    onState: (l) => (states.push(l), () => undefined),
    onEvent: (l) => (events.push(l), () => undefined),
    serverNow: () => server,
    clockErrorMs: () => 10,
    sendReading: vi.fn(),
    start: vi.fn(),
    ready: vi.fn(),
    recall: vi.fn(),
    abandon: vi.fn(),
    announce: vi.fn(),
    close: vi.fn(),
    status: () => status,
    onStatus: (l) => (statusListeners.push(l), () => undefined),
    refusal: () => refused,
    setStatus: (next: RaceConnectionStatus, refusal: RaceRefusal | null = null) => {
      status = next;
      refused = refusal;
      statusListeners.forEach((l) => l(next));
    },
    push: (s) => states.forEach((l) => l({ serverMs: server, goAtMs: null, finished: false, crews: [], standings: [], ...s })),
    emit: (e) => events.forEach((l) => l(e)),
    setServer: (t) => (server = t),
  };
  return c;
};

const crew = (id: string, lane: number, metres = 0) => ({ id, name: id, lane, startOrder: null, metres, finishSeconds: null, adjustedSeconds: null, falseStarts: 0, excluded: false });

describe('RaceStore (#1143)', () => {
  it('creates a race and knows the host', async () => {
    const store = new RaceStore({ api: api(), connect: null });
    await store.create({ kind: 'regatta', routeId: 'x', routeName: 'X', distanceM: 2000, handicaps: false });
    expect(store.isHost).toBe(true);
    expect(store.entered).toBe(true);
  });

  it('shows a plain message when the server refuses', async () => {
    const a = api();
    a.join = vi.fn(() => Effect.fail(new RaceRejected({ status: 409, code: 'race-full' })));
    const store = new RaceStore({ api: a, connect: null });
    await store.load('r1');
    await store.join({});
    expect(store.error).toBe('This race is full.');
  });

  it('holds the boat until Go on server time, then counts from the start', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 10_000, crews: [crew('me', 1)] });
    c.setServer(8_000);
    store.reading(50, null);
    expect(store.phase).toBe('attention');
    expect(store.holdBoat).toBe(true);
    expect(store.boatMetres(50)).toBe(0);
    c.setServer(12_000);
    store.reading(62, 110);
    expect(store.holdBoat).toBe(false);
    expect(store.boatMetres(62)).toBe(12);
    expect(c.sendReading).toHaveBeenCalledWith(62, 110, undefined);
  });

  it('#1411 (RR-14) FR3 — "Go to the start" counts to Attention; Go is unknown until it is set', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: null, attentionAtMs: 10_000, crews: [crew('me', 1)] });
    c.setServer(1_500);
    store.tick();
    expect(store.state).toBe('racing');
    expect(store.inRace).toBe(true);
    expect(store.phase).toBe('waiting');
    expect(store.countdownSeconds).toBe(9);
    c.setServer(12_000);
    store.tick();
    expect(store.phase).toBe('attention');
    expect(store.countdownSeconds).toBeNull();
    expect(store.holdBoat).toBe(true);
    c.push({ goAtMs: 12_500, attentionAtMs: 10_000, crews: [crew('me', 1)] });
    c.setServer(12_600);
    store.tick();
    expect(store.phase).toBe('go');
    expect(store.holdBoat).toBe(false);
  });

  it('#1411 FR1 — ready is sent once the socket is open, before the start, until the room marks it', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.ready();
    expect(c.ready).not.toHaveBeenCalled(); // not connected yet
    store.connect();
    c.setStatus('open');
    c.push({ crews: [{ ...crew('me', 0), ready: false }] });
    store.ready();
    expect(c.ready).toHaveBeenCalledTimes(1);
    c.push({ crews: [{ ...crew('me', 0), ready: true }] });
    store.ready();
    expect(c.ready).toHaveBeenCalledTimes(1);
    expect(store.crews[0]!.ready).toBe(true);
  });

  it('#1411 FR7 — the host recalls only between the start call and Go; FR8 — the room names the new host', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(race({ hostId: 'other' })), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ attentionAtMs: 5_000, hostId: 'other', crews: [crew('me', 1)] });
    store.recall();
    expect(c.recall).not.toHaveBeenCalled();
    c.push({ attentionAtMs: 5_000, hostId: 'me', crews: [crew('me', 1)] });
    c.emit({ kind: 'host-changed', hostId: 'me' });
    expect(store.isHost).toBe(true);
    expect(store.notice).toEqual({ kind: 'host-changed', mine: true, name: 'me' });
    store.recall();
    expect(c.recall).toHaveBeenCalledTimes(1);
    c.emit({ kind: 'recalled' });
    expect(store.notice).toEqual({ kind: 'recalled' });
  });

  it('#1411 FR2 — DNS at the start (before Go) says I was not ready', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ attentionAtMs: 5_000, crews: [crew('me', 0)] });
    c.emit({ kind: 'dns', crewId: 'me' });
    expect(store.notice).toEqual({ kind: 'out', outcome: 'dns', notReady: true });
  });

  it('#1413 (RR-16) FR3 — my own start comes from the room (a pursuit start); allowances only with handicaps', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(race({ handicaps: true, pursuit: true })), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 10_000, crews: [{ ...crew('me', 1), startOffsetMs: 27_420, allowanceSeconds: 0 }, { ...crew('g', 2), startOffsetMs: 0, allowanceSeconds: 54.84 }] });
    expect(store.myGoAtMs).toBe(37_420);
    expect(store.allowanceOf('g')).toBe(54.84);
    expect(store.allowanceOf('me')).toBeNull();
    expect(store.adjustedOrder).toBe(false); // a pursuit gives the allowance on the water
  });

  it('only the host can start', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(race({ hostId: 'other' })), connect: () => c });
    await store.load('r1');
    store.connect();
    store.start();
    expect(c.start).not.toHaveBeenCalled();
  });

  it('#1404 (RR-07) FR1, FR2 — every boat, mine included, at its own lane from the course line, squeezed onto narrow water', async () => {
    const c = conn();
    let now = 0;
    const store = new RaceStore({ api: api(), connect: () => c, now: () => now });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 0, crews: [crew('me', 1), crew('b', 2, 100), crew('c', 3, 90)] });
    now = 1000;
    c.push({ goAtMs: 0, crews: [crew('me', 1), crew('b', 2, 105), crew('c', 3, 94)] });
    const open = store.opponents(null);
    expect(open.map((o) => o.laneOffsetM)).toEqual([0, 8]);
    expect(store.laneOffsetM).toBe(-8);
    expect(open[0]!.speedMps).toBeCloseTo(5, 6);
    expect(store.opponents(20).map((o) => o.laneOffsetM)).toEqual([0, 7]);
    // The width the row page measured is the default.
    store.waterWidthM = 20;
    expect(store.laneOffsetM).toBe(-7);
    expect(store.opponents().map((o) => o.laneOffsetM)).toEqual([0, 7]);
  });

  it('#1408 (RR-11) FR1, FR4 — takes the room\'s speed and puts its sample time on this clock', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c, now: () => 5_000 });
    await store.load('r1');
    store.connect();
    // The server clock runs 2 s ahead of this one.
    c.setServer(7_000);
    c.push({ goAtMs: 0, crews: [crew('me', 1), { ...crew('b', 2, 100), speedMps: 4.4, sampleAtMs: 6_800 }] });
    const [b] = store.opponents();
    expect(b!.speedMps).toBe(4.4);
    expect(b!.tReceived).toBe(4_800);
    expect(b!.distanceM).toBe(100);
  });

  it('#1409 (RR-12) Scenario: six-lane regatta — six hulls in six colours, mine included, own blades kept', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    const c3 = [0.5, 0.5, 0.5] as const;
    const boat = { hull: c3, blade: [0.9, 0.1, 0.1] as const, bladeAccent: c3, bladePattern: 'plain' };
    const crews = ['me', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({
      ...crew(id, i + 1, 10),
      ...(id === 'b' ? { appearance: { crew: 'male', top: c3, shorts: c3, shoes: c3, hair: c3, hat: c3, boat } } : {}),
    }));
    c.push({ goAtMs: 0, crews });
    const opponents = store.opponents();
    const colours = [store.myColour, ...opponents.map((o) => o.raceColour)];
    expect(new Set(colours).size).toBe(6);
    expect(colours).toEqual([...REGATTA_COLOURS]);
    const b = opponents.find((o) => o.playerId === 'b')!;
    expect(b.appearance?.boat?.hull).toEqual(hexToSrgb01(REGATTA_COLOURS[1]));
    expect(b.appearance?.boat?.blade).toEqual([0.9, 0.1, 0.1]);
    expect(store.colourOf('f')).toBe(REGATTA_COLOURS[5]);
  });

  it('#1410 (RR-13) FR2, FR6 — the course the engine marks: the race distance, and the regatta lanes on this water', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(race({ distanceM: 2000 })), connect: () => c });
    await store.load('r1');
    expect(store.course).toBeNull();
    store.connect();
    store.waterWidthM = 60;
    c.push({ goAtMs: 0, crews: [crew('me', 1), crew('b', 2)] });
    expect(store.course).toEqual({ distanceM: 2000, kind: 'regatta', laneCentresM: laneOffsets(2, 60) });
    const head = new RaceStore({ api: api(race({ kind: 'head', distanceM: 1000 })), connect: () => c });
    await head.load('r1');
    head.connect();
    c.push({ goAtMs: 0, crews: [crew('me', 1)] });
    expect(head.course).toEqual({ distanceM: 1000, kind: 'head' });
  });

  it('#1410 (RR-13) FR4 — my result from the room, and the boat eases to a stop 50 m past the line', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(race({ distanceM: 2000 })), connect: () => c });
    await store.load('r1');
    store.connect();
    c.setServer(20_000);
    c.push({ goAtMs: 10_000, crews: [crew('me', 1, 1990), crew('b', 2, 2000)] });
    expect(store.myResult).toBeNull();
    c.push({
      goAtMs: 10_000,
      crews: [{ ...crew('me', 1, 2000), finishSeconds: 461.3 }, { ...crew('b', 2, 2000), finishSeconds: 457.1 }],
      standings: [
        { id: 'b', position: 1, gapMetres: 0, gapSeconds: 0 },
        { id: 'me', position: 2, gapMetres: 0, gapSeconds: 4.2 },
      ],
    });
    expect(store.myResult).toEqual({ place: 2, of: 2, finishSeconds: 461.3, gapSeconds: 4.2 });
    // The baseline is the monitor at "Go" (0 here): past the line the boat stops 50 m on.
    store.reading(0, null);
    expect(store.boatMetres(1990)).toBe(1990);
    expect(store.boatMetres(5000)).toBeLessThanOrEqual(2050);
    expect(store.boatMetres(5000)).toBeGreaterThan(2049);
  });

  it('#1410 (RR-13) FR5 — the race inside my row: its lap on the row\'s clock and metres, and the row\'s name', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(race({ distanceM: 2000, routeName: 'Charles' })), connect: () => c });
    await store.load('r1');
    store.connect();
    c.setServer(5_000);
    c.push({ goAtMs: 10_000, crews: [crew('me', 1), crew('b', 2)] });
    store.reading(300, null); // held at the start: the baseline is the monitor's 300 m
    expect(store.raceSegment(100)).toBeNull();
    c.setServer(10_000 + 462_000);
    c.push({
      goAtMs: 10_000,
      crews: [{ ...crew('me', 1, 2000), finishSeconds: 461.3 }, crew('b', 2, 1900)],
      standings: [
        { id: 'me', position: 1, gapMetres: 0, gapSeconds: 0 },
        { id: 'b', position: 2, gapMetres: 100, gapSeconds: 20 },
      ],
    });
    const seg = store.raceSegment(600)!;
    expect(seg).toEqual({ title: 'Race: Charles 2,000 m, 1 of 2', startSeconds: 138, startDistance: 300, endSeconds: 138 + 461.3, endDistance: 2300 });
    // Worked out once and kept.
    expect(store.raceSegment(700)).toBe(seg);
    store.leave();
    expect(store.raceSegment(700)).toBeNull();
  });

  it('#1404 Scenario: six lanes on 60 m water — every boat 3 m inside the edge, the same fleet from lane 1 and lane 6', async () => {
    const seats = async (me: string) => {
      const c = conn();
      const store = new RaceStore({ api: api(race({ you: me })), connect: () => c });
      await store.load('r1');
      store.connect();
      store.waterWidthM = 60;
      c.push({ goAtMs: 0, crews: ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'].map((id, i) => crew(id, i + 1)) });
      return [store.laneOffsetM, ...store.opponents().map((o) => o.laneOffsetM ?? 0)].sort((a, b) => a - b);
    };
    const fromLane1 = await seats('l1');
    const fromLane6 = await seats('l6');
    expect(fromLane1).toEqual(fromLane6);
    expect(fromLane1).toHaveLength(6);
    for (const x of fromLane1) expect(Math.abs(x)).toBeLessThanOrEqual(30 - 3);
  });

  it('#1404 FR6 — a head race and a solo ride keep the boat on the course line', async () => {
    const store = new RaceStore({ api: api(race({ kind: 'head' })), connect: null });
    expect(store.laneOffsetM).toBe(0);
    await store.load('r1');
    expect(store.laneOffsetM).toBe(0);
  });

  it('turns a false start into a notice', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ crews: [crew('me', 1)] });
    c.emit({ kind: 'false-start', crewId: 'me', count: 1, excluded: false, goAtMs: 20_000 });
    expect(store.notice).toEqual({ kind: 'false-start', mine: true, name: 'me', excluded: false });
  });

  it('a false-start event arriving after Go does not throw the boat back to the start', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 10_000, crews: [crew('me', 1)] });
    c.setServer(9_000);
    store.reading(0, null);
    c.setServer(15_000);
    store.reading(20, 110);
    c.emit({ kind: 'false-start', crewId: 'other', count: 1, excluded: false, goAtMs: 20_000 });
    store.reading(22, 110);
    expect(store.boatMetres(22)).toBe(22);
  });

  it('#1398 — tells me when I am DNF, drops DNS/DNF crews from the water and lets the host abandon', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 0, crews: [crew('me', 1), { ...crew('b', 2), outcome: 'dnf' as const }, crew('x', 3)] });
    expect(store.opponents(40).map((o) => o.playerId)).toEqual(['x']);
    c.emit({ kind: 'dnf', crewId: 'me' });
    expect(store.notice).toEqual({ kind: 'out', outcome: 'dnf' });
    c.emit({ kind: 'race-abandoned' });
    expect(store.notice).toEqual({ kind: 'abandoned' });
    store.abandon();
    expect(c.abandon).toHaveBeenCalledOnce();
  });

  it('#1399 — follows the connection: reconnecting while it is down, an error and a fresh connect after a refusal', async () => {
    const c = conn();
    const second = conn();
    const make = vi.fn().mockReturnValueOnce(c).mockReturnValueOnce(second);
    const store = new RaceStore({ api: api(), connect: make });
    await store.load('r1');
    store.connect();
    expect(store.reconnecting).toBe(false);
    c.setStatus('reconnecting');
    expect(store.reconnecting).toBe(true);
    c.setStatus('open');
    expect(store.reconnecting).toBe(false);
    c.setStatus('closed', 'not-entered');
    expect(store.error).toBe('You are not entered in this race.');
    store.connect();
    expect(make).toHaveBeenCalledTimes(2);
  });

  it('#1400 Scenario: long wait in the lobby — the opponent is drawn in its lane at 0 m with alpha 1', async () => {
    const c = conn();
    let now = 0;
    const store = new RaceStore({ api: api(), connect: () => c, now: () => now });
    await store.load('r1');
    store.connect();
    c.push({ crews: [crew('me', 1), crew('b', 2)] });
    // 45 s of lobby, the room re-sending its snapshot now and then.
    for (now = 5000; now <= 45_000; now += 5000) {
      c.setServer(now);
      c.push({ crews: [crew('me', 1), crew('b', 2)] });
    }
    c.setServer(45_000);
    c.push({ goAtMs: 50_000, crews: [crew('me', 1), crew('b', 2)] });
    const opp = store.opponents(null);
    const plan = planRemoteBoatFleet(opp, 0, now);
    expect(plan.slots).toHaveLength(1);
    expect(plan.slots[0]!.alpha).toBe(1);
    expect(plan.slots[0]!.distanceM).toBe(0);
    expect(opp[0]!.laneOffsetM).toBe(4);
  });

  it('#1400 Scenario: opponent stops — 8 s later it is drawn within 2 m of 105 m', async () => {
    const c = conn();
    let now = 0;
    const store = new RaceStore({ api: api(), connect: () => c, now: () => now });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 0, crews: [crew('me', 1), crew('b', 2, 100)] });
    now = 1000;
    c.push({ goAtMs: 0, crews: [crew('me', 1), crew('b', 2, 105)] });
    for (now = 2000; now <= 9000; now += 1000) c.push({ goAtMs: 0, crews: [crew('me', 1), crew('b', 2, 105)] });
    const drawn = smoothRemoteRower(store.opponents(null)[0]!, 9000);
    expect(Math.abs(drawn.distanceM - 105)).toBeLessThanOrEqual(2);
    expect(drawn.alpha).toBe(1);
  });

  it('#1400 FR5 — a disconnected crew is handed to the engine as disconnected', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 0, crews: [crew('me', 1), { ...crew('b', 2, 50), connected: false }, crew('c', 3, 40)] });
    expect(store.opponents(null).map((o) => o.disconnected ?? false)).toEqual([true, false]);
  });

  it('#1403 FR1, FR4 — in the race only from the start to my own finish', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    expect(store.inRace).toBe(false);
    store.connect();
    c.push({ goAtMs: null, crews: [crew('me', 1)] });
    expect(store.inRace).toBe(false);
    c.push({ goAtMs: 5000, crews: [crew('me', 1)] });
    expect(store.inRace).toBe(true);
    expect(store.myCrewDone).toBe(false);
    c.push({ goAtMs: 5000, crews: [{ ...crew('me', 1, 2000), finishSeconds: 400 }] });
    expect(store.myCrewDone).toBe(true);
    expect(store.inRace).toBe(false);
    c.push({ goAtMs: 5000, crews: [{ ...crew('me', 1, 300), outcome: 'dnf' }] });
    expect(store.myCrewDone).toBe(true);
  });

  it('#1403 FR4 — a host who has not entered is never in the race', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(race({ entries: [] })), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 5000, crews: [crew('b', 1)] });
    expect(store.inRace).toBe(false);
  });

  it('#1403 FR4 — leaves the room 60 s after the race finishes', async () => {
    vi.useFakeTimers();
    try {
      const c = conn();
      const store = new RaceStore({ api: api(), connect: () => c });
      await store.load('r1');
      store.connect();
      c.push({ goAtMs: 0, finished: true, crews: [{ ...crew('me', 1, 2000), finishSeconds: 400 }] });
      c.emit({ kind: 'race-finished' });
      vi.advanceTimersByTime(59_000);
      expect(c.close).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1_000);
      expect(c.close).toHaveBeenCalled();
      expect(store.live).toBeNull();
      expect(store.race?.id).toBe('r1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('#1403 FR4 — opening another race leaves the one in hand', async () => {
    const c = conn();
    const a = api();
    const store = new RaceStore({ api: a, connect: () => c });
    await store.load('r1');
    store.connect();
    a.get = vi.fn(() => Effect.succeed(race({ id: 'r2' })));
    await store.load('r2');
    expect(c.close).toHaveBeenCalled();
    expect(store.race?.id).toBe('r2');
  });

  it('#1403 FR6 — "Row it again" makes the same race, announces it in the old room and moves on', async () => {
    const c = conn();
    const a = api(race({ kind: 'head', distanceM: 1000, handicaps: true, state: 'finished' }));
    const store = new RaceStore({ api: a, connect: () => c });
    await store.load('r1');
    store.connect();
    const next = race({ id: '00000000-0000-4000-8000-0000000000aa', kind: 'head', distanceM: 1000, handicaps: true });
    a.create = vi.fn(() => Effect.succeed(next));
    a.join = vi.fn(() => Effect.succeed(next));
    const made = await store.again();
    expect(a.create).toHaveBeenCalledWith({ kind: 'head', routeId: 'x', routeName: 'X', distanceM: 1000, handicaps: true });
    // I rowed the old race, so I am entered in the new one as I was.
    expect(a.join).toHaveBeenCalledWith(next.id, { displayName: 'Me' });
    expect(c.announce).toHaveBeenCalledWith(next.id);
    expect(c.close).toHaveBeenCalled();
    expect(made?.id).toBe(next.id);
    expect(store.race?.id).toBe(next.id);
  });

  it('#1407 (RR-10) FR5 — "Row it again" keeps my kit on the new entry', async () => {
    const c3 = [0.1, 0.2, 0.3] as const;
    const kit = { crew: 'female' as const, top: c3, shorts: c3, shoes: c3, hair: c3, hat: c3 };
    const old = race({ state: 'finished' });
    const a = api({ ...old, entries: old.entries.map((e) => ({ ...e, appearance: kit })) });
    const store = new RaceStore({ api: a, connect: () => conn() });
    await store.load('r1');
    const next = race({ id: '00000000-0000-4000-8000-0000000000ab' });
    a.create = vi.fn(() => Effect.succeed(next));
    a.join = vi.fn(() => Effect.succeed(next));
    await store.again();
    expect(a.join).toHaveBeenCalledWith(next.id, { displayName: 'Me', appearance: kit });
  });

  it('#1403 FR6 — hears the next race from the old room', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    expect(store.nextRaceId).toBeNull();
    c.push({ finished: true, nextRaceId: 'n1' });
    expect(store.nextRaceId).toBe('n1');
  });

  it('#1407 (RR-10) FR1 — a reading carries the last stroke the engine reported', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    store.noteStroke({ strokeRate: 32, strokePhase: 0.3, driveRatio: 0.38 });
    store.reading(10, 105);
    expect(c.sendReading).toHaveBeenLastCalledWith(10, 105, { spm: 32, strokePhase: 0.3, driveRatio: 0.38 });
    store.noteStroke({});
    store.reading(12, 105);
    expect(c.sendReading).toHaveBeenLastCalledWith(12, 105, undefined);
  });

  it('#1407 Scenario: opponent rating 34 — drawn at 34 spm, phase carried to the listing', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c, now: () => 5000 });
    await store.load('r1');
    store.connect();
    c.push({ serverMs: 10_500, goAtMs: 0, crews: [crew('me', 1), { ...crew('b', 2, 100), stroke: { spm: 34, strokePhase: 0.1, driveRatio: 0.4, atMs: 10_000 } }] });
    const [b] = store.opponents(null);
    expect(b!.strokeRate).toBe(34);
    expect(b!.driveRatio).toBe(0.4);
    // 0.5 s at 34 spm is 0.283 of a stroke.
    expect(b!.strokePhase).toBeCloseTo(0.1 + (34 / 60) * 0.5, 6);
  });

  it('#1407 FR4 — no rate yet: the rate the crew’s speed implies, not 14', async () => {
    const c = conn();
    let now = 0;
    const store = new RaceStore({ api: api(), connect: () => c, now: () => now });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 0, crews: [crew('me', 1), crew('b', 2, 100)] });
    now = 1000;
    c.push({ goAtMs: 0, crews: [crew('me', 1), crew('b', 2, 105)] });
    const [b] = store.opponents(null);
    // 5 m/s is a 1:40 split: 32 spm on the Concept2 rate curve.
    expect(b!.strokeRate).toBe(32);
  });

  it('#1407 FR2, FR5, FR6 — the kit from the room, a rower at any distance, and a finished crew sitting easy', async () => {
    const kit = { crew: 'female', top: [1, 0, 0], shorts: [0, 0, 0], shoes: [1, 1, 1], hair: [0, 0, 0], hat: [0, 0, 1] };
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ goAtMs: 0, crews: [crew('me', 1), { ...crew('b', 2, 100), appearance: kit }, { ...crew('c', 3, 2000), finishSeconds: 380 }] });
    // A later snapshot without kits keeps the one heard.
    c.push({ goAtMs: 0, crews: [crew('me', 1), crew('b', 2, 110), { ...crew('c', 3, 2000), finishSeconds: 380 }] });
    const [b, done] = store.opponents(null);
    expect(b!.appearance).toEqual(kit);
    expect(b!.alwaysRower).toBe(true);
    expect(b!.finished ?? false).toBe(false);
    expect(done!.finished).toBe(true);
  });
});


describe('#1430 (RR-15a) scheduled start and open races', () => {
  it('FR2 — the start time comes from the room first, the API second, and goes once started', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(race({ scheduledAtMs: 50_000 })), connect: () => c, now: () => 0 });
    await store.load('r1');
    expect(store.scheduledAtMs).toBe(50_000);
    store.connect();
    c.setServer(20_000);
    c.push({ scheduledAtMs: 60_000 });
    store.tick();
    expect(store.scheduledAtMs).toBe(60_000);
    expect(store.scheduledInSeconds).toBe(40);
    c.push({ scheduledAtMs: null, attentionAtMs: 70_000 });
    expect(store.scheduledAtMs).toBeNull();
  });

  it('FR2 — the room telling of a missed schedule is a notice', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(), connect: () => c });
    await store.load('r1');
    store.connect();
    c.emit({ kind: 'schedule-missed', readyCrews: 1 });
    expect(store.notice).toEqual({ kind: 'schedule-missed', readyCrews: 1 });
  });

  it('FR3 — loads the open races', async () => {
    const open = { id: 'o1', kind: 'regatta' as const, routeId: 'y', routeName: 'Y', distanceM: 1000, handicaps: false, entries: 1, maxCrews: 6, scheduledAtMs: null };
    const store = new RaceStore({ api: { ...api(), listOpen: vi.fn(() => Effect.succeed([open])) }, connect: null });
    await store.loadOpenRaces();
    expect(store.openRaces).toEqual([open]);
  });
});

describe('RaceStore — time trials (#1433, RR-15d)', () => {
  const trialRace = (closesAtMs: number | null = 9_000_000) => race({ kind: 'trial', closesAtMs, entries: [...race().entries, { ...race().entries[0]!, id: 'b', name: 'B' }] });

  it('one ready crew may start a trial (FR3)', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(trialRace()), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ crews: [{ ...crew('me', 0), lane: null, ready: true }, { ...crew('b', 0), lane: null, ready: false }] });
    expect(store.canStart).toBe(true);
  });

  it('one at a time: no boats drawn, my start waits until I am ready, then counts to my own "Go" (FR1, FR2)', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(trialRace()), connect: () => c });
    await store.load('r1');
    store.connect();
    const other = { ...crew('b', 0, 300), lane: null, startOffsetMs: 0 };
    c.push({ goAtMs: 10_000, attentionAtMs: 7_000, closesAtMs: 9_000_000, crews: [{ ...crew('me', 0), lane: null, ready: false, awaitingStart: true }, other] });
    c.setServer(60_000);
    store.tick();
    expect(store.opponents()).toEqual([]);
    expect(store.awaitingMyStart).toBe(true);
    expect(store.closesAtMs).toBe(9_000_000);
    expect(store.myGoAtMs).toBeNull();
    expect(store.phase).toBe('waiting');
    expect(store.countdownSeconds).toBeNull();
    expect(store.holdBoat).toBe(true);
    store.ready();
    expect(c.ready).toHaveBeenCalledTimes(1);
    // The room gives me my own start, 63 s after the trial's "Go".
    c.push({ goAtMs: 10_000, attentionAtMs: 7_000, closesAtMs: 9_000_000, crews: [{ ...crew('me', 0), lane: null, ready: true, awaitingStart: false, startOffsetMs: 63_000 }, other] });
    store.tick();
    expect(store.myGoAtMs).toBe(73_000);
    expect(store.countdownSeconds).toBe(13);
    c.setServer(71_000);
    store.tick();
    expect(store.phase).toBe('attention');
    c.setServer(73_100);
    store.tick();
    expect(store.phase).toBe('go');
  });

  it('a trial course has no lanes', async () => {
    const c = conn();
    const store = new RaceStore({ api: api(trialRace(null)), connect: () => c });
    await store.load('r1');
    store.connect();
    c.push({ crews: [{ ...crew('me', 0), lane: null }] });
    expect(store.course).toEqual({ distanceM: 2000, kind: 'head' });
  });
});
