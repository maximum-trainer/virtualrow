// #1143 — the live race state machine the RaceRoom runs (FR1–FR5).
import { describe, expect, it } from 'vitest';
import { addLateCrews, applyReading, minStartCrews, checkDeadlines, handOver, HOST_AWAY_MS, newSession, nextDeadlineMs, raceClosesAtMs, recallStart, RECALL_LEAD_MS, roomStep, snapshot, startRace, START_LEAD_MS, upgradeSession, type RaceSession } from '../lib/domain/raceSession';
import { ATTENTION_LEAD_MS, GO_INTERVAL_MAX_MS, GO_INTERVAL_MIN_MS, GO_TO_START_MS } from '../lib/domain/race';

const crews = [
  { id: 'a', name: 'Ada', scullClass: 'M1x', category: 'F' },
  { id: 'b', name: 'Bo', scullClass: 'M1x', category: 'A' },
];
const base = (over: Partial<{ kind: 'regatta' | 'head'; handicaps: boolean; distanceM: number }> = {}): RaceSession =>
  newSession({ raceId: 'race-1', kind: 'regatta', distanceM: 2000, handicaps: false, hostId: 'h', ...over }, crews);

describe('#1143 race session', () => {
  it('starting draws lanes and sets Go ahead on server time', () => {
    const s = startRace(base(), 10_000);
    expect(s.goAtMs).toBe(10_000 + START_LEAD_MS);
    expect(s.crews.map((c) => c.lane).sort()).toEqual([1, 2]);
    expect(startRace(s, 99_999)).toBe(s);
  });

  it('counts metres from Go and interpolates the finish (FR2)', () => {
    let s = startRace(base(), 0);
    const go = s.goAtMs!;
    s = applyReading(s, 'a', go - 500, 100, null).session; // sat at 100 m before Go
    s = applyReading(s, 'a', go + 419_600, 2099, 105).session;
    const r = applyReading(s, 'a', go + 420_100, 2101, 105);
    expect(r.events).toEqual([expect.objectContaining({ kind: 'finish', crewId: 'a' })]);
    const fin = r.session.crews.find((c) => c.id === 'a')!.finishSeconds!;
    expect(Math.round(fin * 10) / 10).toBe(419.9);
  });

  it('a false start re-calls the start and two exclude the crew (FR1)', () => {
    let s = startRace(base(), 0);
    let go = s.goAtMs!;
    s = applyReading(s, 'a', go - 2500, 0, null).session; // Attention
    let r = applyReading(s, 'a', go - 1000, 5, null);
    expect(r.events[0]).toMatchObject({ kind: 'false-start', crewId: 'a', count: 1, excluded: false });
    s = r.session;
    // #1411 — "Attention" again 2 s on, "Go" the room's interval after it.
    expect(s.goAtMs).toBe(go - 1000 + RECALL_LEAD_MS + ATTENTION_LEAD_MS);
    go = s.goAtMs!;
    s = applyReading(s, 'a', go - 2500, 5, null).session;
    r = applyReading(s, 'a', go - 1000, 12, null);
    expect(r.events[0]).toMatchObject({ kind: 'false-start', count: 2, excluded: true });
    expect(snapshot(r.session, go).standings.find((x) => x.id === 'a')!.position).toBeNull();
  });

  it('rejects an impossible pace and keeps the last good reading (FR5)', () => {
    let s = startRace(base(), 0);
    const go = s.goAtMs!;
    s = applyReading(s, 'b', go - 100, 0, null).session;
    s = applyReading(s, 'b', go + 10_000, 40, 120).session;
    const r = applyReading(s, 'b', go + 11_000, 80, 120);
    expect(r.events).toEqual([{ kind: 'rejected', crewId: 'b', reason: 'distance' }]);
    expect(r.session.crews.find((c) => c.id === 'b')!.last!.metres).toBe(40);
  });

  it('head races start crews 10 s apart and time each from its own start (FR3)', () => {
    let s = startRace(base({ kind: 'head' }), 0);
    const second = s.crews.find((c) => c.startOrder === 1)!;
    const go = s.goAtMs!;
    s = applyReading(s, second.id, go + 5_000, 0, null).session; // still before its start
    s = applyReading(s, second.id, go + 20_000, 40, 110).session;
    expect(s.crews.find((c) => c.id === second.id)!.last!.t).toBeCloseTo(10, 6);
  });

  it('orders by handicapped time when handicaps are on (FR4)', () => {
    let s = startRace(base({ handicaps: true, distanceM: 1000 }), 0);
    const go = s.goAtMs!;
    for (const id of ['a', 'b']) s = applyReading(s, id, go - 100, 0, null).session;
    // Ada (F) finishes 10 s behind Bo (A) raw, but F's allowance is 19.35 s.
    s = applyReading(s, 'b', go + 199_000, 995, 100).session;
    s = applyReading(s, 'b', go + 200_000, 1005, 100).session;
    s = applyReading(s, 'a', go + 209_000, 995, 105).session;
    const done = applyReading(s, 'a', go + 210_000, 1005, 105);
    expect(done.events.map((e) => e.kind)).toContain('race-finished');
    const snap = snapshot(done.session, go + 211_000);
    expect(snap.standings[0]!.id).toBe('a');
    expect(done.session.crews.find((c) => c.id === 'a')!.adjustedSeconds).toBeCloseTo(209.5 - 19.35, 6);
  });
});

describe('#1414 roomStep (the rules the RaceRoom and the local simulator share)', () => {
  it('only the host starts, and the start is broadcast as a snapshot', () => {
    const s = base();
    expect(roomStep(s, 'a', { kind: 'start' }, 1000).session).toBe(s);
    const out = roomStep(s, 'h', { kind: 'start' }, 1000);
    expect(out.started).toBe(true);
    expect(out.broadcast).toHaveLength(1);
    // #1411 FR3 — "Attention" is told; "Go" only once it is set.
    expect(out.broadcast[0]).toMatchObject({ kind: 'state', goAtMs: null, attentionAtMs: 1000 + GO_TO_START_MS });
    expect(out.session.goAtMs).toBe(1000 + START_LEAD_MS);
  });

  it('a rejected reading goes to its sender only; a good one is broadcast with a snapshot', () => {
    const s = roomStep(base(), 'h', { kind: 'start' }, 0).session;
    const go = s.goAtMs!;
    const held = roomStep(s, 'a', { kind: 'reading', metres: 0, paceSPer500: null }, go - 100).session;
    const bad = roomStep(held, 'a', { kind: 'reading', metres: 900, paceSPer500: null }, go + 1000);
    expect(bad.toSender).toEqual([{ kind: 'rejected', crewId: 'a', reason: 'distance' }]);
    expect(bad.broadcast.map((f) => f.kind)).toEqual(['state']);
    const ok = roomStep(held, 'a', { kind: 'reading', metres: 3, paceSPer500: 110 }, go + 1000);
    expect(ok.toSender).toEqual([]);
    expect(ok.broadcast.at(-1)).toMatchObject({ kind: 'state' });
  });

  it('a reading that changes nothing sends nothing', () => {
    const s = base();
    const out = roomStep(s, 'nobody', { kind: 'reading', metres: 1, paceSPer500: null }, 0);
    expect(out.session).toBe(s);
    expect(out.broadcast).toEqual([]);
  });
});

describe('#1398 (RR-01) DNS, DNF, time limit and abandon', () => {
  const started = () => {
    const s = startRace(base(), 0);
    const go = s.goAtMs!;
    // Both crews sit on the start before "Go".
    let t = applyReading(s, 'a', go - 500, 0, null).session;
    t = applyReading(t, 'b', go - 500, 0, null).session;
    return { s: t, go };
  };

  it('Scenario: one crew stops — B is DNF 60 s after its last reading and the race finishes', () => {
    const { s, go } = started();
    let t = applyReading(s, 'a', go + 1000, 3, 100).session;
    t = applyReading(t, 'b', go + 1000, 3, 100).session;
    t = applyReading(t, 'a', go + 400_000, 1990, 100).session;
    const fin = applyReading(t, 'a', go + 402_000, 2002, 100);
    expect(fin.session.finished).toBe(false);
    // B's last reading was at go + 1 s: DNF at go + 61 s, judged on the next clock check.
    const judged = checkDeadlines(fin.session, go + 402_001);
    expect(judged.events).toEqual([{ kind: 'dnf', crewId: 'b' }, { kind: 'race-finished' }]);
    expect(judged.session.finished).toBe(true);
    expect(snapshot(judged.session, go + 402_001).finished).toBe(true);
  });

  it('a reading inside the 60 s clears the DNF countdown; one that does not move the boat does not', () => {
    const { s, go } = started();
    let t = applyReading(s, 'a', go + 1000, 5, 100).session;
    t = applyReading(t, 'a', go + 50_000, 200, 120).session;
    expect(checkDeadlines(t, go + 100_000).session.crews.find((c) => c.id === 'a')!.outcome).toBeNull();
    t = applyReading(t, 'a', go + 100_000, 200, null).session; // stopped, monitor still talking
    expect(checkDeadlines(t, go + 110_001).session.crews.find((c) => c.id === 'a')!.outcome).toBe('dnf');
  });

  it('a crew with no accepted reading 30 s after its own Go is DNS', () => {
    const { s, go } = started();
    const t = applyReading(s, 'a', go + 1000, 3, 100).session;
    expect(checkDeadlines(t, go + 29_999).events).toEqual([]);
    expect(checkDeadlines(t, go + 30_000).events).toEqual([{ kind: 'dns', crewId: 'b' }]);
    // A late reading from a DNS crew changes nothing.
    const late = checkDeadlines(t, go + 30_000).session;
    expect(applyReading(late, 'b', go + 31_000, 5, 100).session).toBe(late);
  });

  it('head races judge DNS from each crew’s own Go', () => {
    const s = startRace(base({ kind: 'head' }), 0);
    const second = s.crews.find((c) => c.startOrder === 1)!;
    const first = s.crews.find((c) => c.startOrder === 0)!;
    const t = applyReading(s, first.id, s.goAtMs! + 1000, 5, 100).session;
    expect(checkDeadlines(t, s.goAtMs! + 35_000).events).toEqual([]);
    expect(checkDeadlines(t, s.goAtMs! + 40_000).events).toEqual([{ kind: 'dns', crewId: second.id }]);
  });

  it('the time limit closes the race: max(10 min, 3 × distance / 2.5 m/s) after the last Go', () => {
    const { s, go } = started();
    expect(raceClosesAtMs(s)).toBe(go + 2400_000);
    expect(raceClosesAtMs(startRace(base({ distanceM: 500 }), 0))).toBe(START_LEAD_MS + 600_000);
    // Both keep rowing slowly but never reach the line.
    let t = s;
    for (let ms = 1000; ms <= 2400_000; ms += 30_000) {
      t = applyReading(t, 'a', go + ms, ms / 1500, 300).session;
      t = applyReading(t, 'b', go + ms, ms / 1600, 300).session;
    }
    const closed = checkDeadlines(t, go + 2400_000);
    expect(closed.session.finished).toBe(true);
    expect(closed.session.crews.map((c) => c.outcome)).toEqual(['dnf', 'dnf']);
  });

  it('nextDeadlineMs is the earliest pending clock, null before the start and after the finish', () => {
    expect(nextDeadlineMs(base())).toBeNull();
    const { s, go } = started();
    expect(nextDeadlineMs(s)).toBe(go + 30_000);
    const t = applyReading(applyReading(s, 'a', go + 2000, 8, 100).session, 'b', go + 3000, 8, 100).session;
    expect(nextDeadlineMs(t)).toBe(go + 62_000);
  });

  it('the host abandons an open or running race; nobody else can', () => {
    const s = base();
    expect(roomStep(s, 'a', { kind: 'abandon' }, 0).session).toBe(s);
    const off = roomStep(s, 'h', { kind: 'abandon' }, 0);
    expect(off.session.abandoned).toBe(true);
    expect(off.broadcast[0]).toEqual({ kind: 'race-abandoned' });
    expect(off.broadcast.at(-1)).toMatchObject({ kind: 'state', abandoned: true });
    expect(roomStep(off.session, 'h', { kind: 'start' }, 0).session).toBe(off.session);
  });

  it('the alarm tick judges the clocks and broadcasts only when something changed', () => {
    const { s, go } = started();
    expect(roomStep(s, '', { kind: 'tick' }, go + 1000).session).toBe(s);
    const tick = roomStep(s, '', { kind: 'tick' }, go + 30_000);
    expect(tick.broadcast.map((f) => f.kind)).toEqual(['dns', 'dns', 'race-finished', 'state']);
  });
});

describe('#1399 (RR-02) FR5 — the reading after a gap', () => {
  it('accepts a 20 s gap rowed at 5 m/s', () => {
    const s = startRace(base(), 0);
    const go = s.goAtMs!;
    let t = applyReading(s, 'a', go - 100, 0, null).session;
    t = applyReading(t, 'a', go + 10_000, 50, 100).session;
    const after = applyReading(t, 'a', go + 30_000, 150, 100);
    expect(after.events).toEqual([]);
    expect(after.session.crews.find((c) => c.id === 'a')!.last).toEqual({ t: 30, metres: 150 });
  });
});

describe('#1401 (RR-04) sprints and the sustained check', () => {
  it('Scenario: racing start — 3 strokes in, a 1:15 split is accepted and the metres advance', () => {
    const s = startRace(base(), 0);
    const go = s.goAtMs!;
    let t = applyReading(s, 'a', go - 100, 0, null).session;
    // #1411 FR5 — within what a standing start allows (3 m at 1 s).
    t = applyReading(t, 'a', go + 1000, 3, 90).session;
    const out = applyReading(t, 'a', go + 2000, 10, 75);
    expect(out.events).toEqual([]);
    expect(out.session.crews.find((c) => c.id === 'a')!.last!.metres).toBe(10);
  });

  it('a 100 m race rowed in about 15 s has its final reading accepted and finishes', () => {
    const s = startRace(base({ distanceM: 100 }), 0);
    const go = s.goAtMs!;
    let t = applyReading(s, 'a', go - 100, 0, null).session;
    // #1411 FR5 — 3 m at 1 s from a standing start, then 6.8 m a second.
    for (let i = 1; i <= 15; i++) t = applyReading(t, 'a', go + i * 1000, i * 6.8 - 3.8, 70).session;
    const fin = applyReading(t, 'a', go + 16_000, 105, 62);
    expect(fin.events.map((e) => e.kind)).toContain('finish');
  });

  it('too fast on average for 30 s: still stored for position, flagged under review once', () => {
    const s = startRace(base(), 0);
    const go = s.goAtMs!;
    let t = applyReading(s, 'a', go - 100, 0, null).session;
    const flags: string[] = [];
    for (let i = 1; i <= 40; i++) {
      const out = applyReading(t, 'a', go + i * 1000, i * 7 - 4, 71);
      flags.push(...out.events.map((e) => e.kind));
      t = out.session;
    }
    expect(flags).toEqual(['under-review']);
    const a = t.crews.find((c) => c.id === 'a')!;
    expect(a.last!.metres).toBe(276);
    expect(snapshot(t, go + 40_000).crews.find((c) => c.id === 'a')!.underReview).toBe(true);
  });
});

describe('#1403 (RR-06) FR6 — "Row it again" is announced in the old room', () => {
  const NEXT = '00000000-0000-4000-8000-0000000000ff';

  it('a crew or the host announces the next race once this one is over; everyone hears it', () => {
    const open = base();
    expect(roomStep(open, 'h', { kind: 'announce', raceId: NEXT }, 0).session).toBe(open);
    const off = roomStep(open, 'h', { kind: 'abandon' }, 0).session;
    const out = roomStep(off, 'a', { kind: 'announce', raceId: NEXT }, 10);
    expect(out.session.nextRaceId).toBe(NEXT);
    expect(out.broadcast[0]).toEqual({ kind: 'next-race', raceId: NEXT, by: 'a' });
    expect(out.broadcast.at(-1)).toMatchObject({ kind: 'state', nextRaceId: NEXT });
  });

  it('refuses a stranger, a malformed id and the race itself', () => {
    const off = roomStep(base(), 'h', { kind: 'abandon' }, 0).session;
    expect(roomStep(off, 'nobody', { kind: 'announce', raceId: NEXT }, 1).session).toBe(off);
    expect(roomStep(off, 'h', { kind: 'announce', raceId: 'javascript:alert(1)' }, 1).session).toBe(off);
    expect(roomStep(off, 'h', { kind: 'announce', raceId: off.raceId }, 1).session).toBe(off);
  });
});

describe('#1405 (RR-08) head race ordered on time at the marks', () => {
  it('Scenario: faster crew starts second — A first, B at +12.0 s at 250 m', () => {
    let s = startRace(base({ kind: 'head' }), 0);
    const go = s.goAtMs!;
    const first = s.crews.find((c) => c.startOrder === 0)!.id;
    const second = s.crews.find((c) => c.startOrder === 1)!.id;
    s = applyReading(s, first, go - 100, 0, null).session;
    s = applyReading(s, second, go - 100, 0, null).session;
    // B (first off) rows 4.03 m/s: 250 m at 62 s of its own time.
    const vB = 250 / 62;
    // A (10 s later) rows 5 m/s: 250 m at 50 s.
    for (let t = 1; t <= 80; t++) {
      s = applyReading(s, first, go + t * 1000, vB * t, 124).session;
      if (t > 10) s = applyReading(s, second, go + t * 1000, 5 * (t - 10), 100).session;
    }
    const snap = snapshot(s, go + 80_000);
    expect(snap.standings.map((x) => x.id)).toEqual([second, first]);
    expect(snap.standings[1]!.gapSeconds).toBeCloseTo(12, 1);
    expect(snap.standings[1]!.gapAtM).toBe(250);
    expect(s.crews.find((c) => c.id === second)!.marks[0]).toBeCloseTo(50, 6);
  });
});

describe('#1407 (RR-10) stroke and kit relayed to the other crews', () => {
  it('FR1 — a reading’s stroke rate, phase and drive ratio reach the snapshot, timed on the server', () => {
    let s = roomStep(base(), 'h', { kind: 'start' }, 0).session;
    const go = s.goAtMs!;
    s = roomStep(s, 'a', { kind: 'reading', metres: 0, paceSPer500: null }, go - 100).session;
    const out = roomStep(s, 'a', { kind: 'reading', metres: 3, paceSPer500: 100, stroke: { spm: 34, strokePhase: 0.25, driveRatio: 0.35 } }, go + 1000);
    const crew = out.session.crews.find((c) => c.id === 'a')!;
    expect(crew.stroke).toEqual({ spm: 34, strokePhase: 0.25, driveRatio: 0.35, atMs: go + 1000 });
    const snap = snapshot(out.session, go + 1500);
    expect(snap.crews.find((c) => c.id === 'a')!.stroke).toEqual({ spm: 34, strokePhase: 0.25, driveRatio: 0.35, atMs: go + 1000 });
    expect(snap.crews.find((c) => c.id === 'b')!.stroke).toBeNull();
  });

  it('FR2 — the kit rides only on the snapshots that ask for it', () => {
    const kit = { crew: 'female', top: [1, 0, 0] };
    const s = newSession({ raceId: 'r', kind: 'regatta', distanceM: 2000, handicaps: false, hostId: 'h' }, [{ id: 'a', name: 'Ada', scullClass: null, category: null, appearance: kit }]);
    expect(snapshot(s, 0).crews[0]!.appearance).toBeUndefined();
    expect(snapshot(s, 0, undefined, { appearance: true }).crews[0]!.appearance).toEqual(kit);
  });
});

describe('#1408 (RR-11) FR1 — the room keeps each crew\'s speed', () => {
  it('averages the accepted samples over ~3 s and sends it with the sample\'s server time', () => {
    const s = startRace(base(), 0);
    const go = s.goAtMs!;
    let t = applyReading(s, 'a', go - 100, 0, null).session;
    for (let i = 1; i <= 10; i += 1) t = applyReading(t, 'a', go + i * 1000, 4.5 * i - 1.5, 111).session;
    const crew = t.crews.find((c) => c.id === 'a')!;
    expect(crew.speedMps).toBeCloseTo(4.5, 6);
    const snap = snapshot(t, go + 10_500).crews.find((c) => c.id === 'a')!;
    expect(snap.speedMps).toBeCloseTo(4.5, 6);
    expect(snap.sampleAtMs).toBe(go + 10_000);
    expect(snapshot(t, go + 10_500).crews.find((c) => c.id === 'b')!.sampleAtMs).toBeNull();
  });

  it('an old session in a Durable Object is upgraded with no speed yet', () => {
    const s = startRace(base(), 0);
    const old: Partial<RaceSession['crews'][number]> = { ...s.crews[0]! };
    delete old.speedMps;
    delete old.sampleAtMs;
    const up = upgradeSession({ ...s, crews: [old as RaceSession['crews'][number]] });
    expect(up.crews[0]).toMatchObject({ speedMps: 0, sampleAtMs: null });
  });
});

describe('#1411 (RR-14) a fair start', () => {
  const three = [
    { id: 'a', name: 'Ada', scullClass: null, category: null },
    { id: 'b', name: 'Bo', scullClass: null, category: null },
    { id: 'c', name: 'Cy', scullClass: null, category: null },
  ];
  const fresh = (kind: 'regatta' | 'head' = 'regatta'): RaceSession =>
    newSession({ raceId: 'race-2', kind, distanceM: 1000, handicaps: false, hostId: 'a' }, three);
  const all = new Set(['a', 'b', 'c']);
  const ready = (s: RaceSession, ...ids: string[]): RaceSession =>
    ids.reduce((acc, id) => roomStep(acc, id, { kind: 'ready' }, 0, all).session, s);

  it('FR1 — a crew reports ready once; the snapshot marks it (connected crews only)', () => {
    const s = ready(fresh(), 'b');
    expect(s.crews.find((c) => c.id === 'b')!.ready).toBe(true);
    expect(roomStep(s, 'b', { kind: 'ready' }, 0, all).session).toBe(s);
    expect(roomStep(s, 'stranger', { kind: 'ready' }, 0, all).session).toBe(s);
    expect(snapshot(s, 0, all).crews.map((c) => c.ready)).toEqual([false, true, false]);
    expect(snapshot(s, 0, new Set(['a'])).crews.find((c) => c.id === 'b')!.ready).toBe(false);
  });

  it('Scenario: one crew still loading — the host starts without it; it is DNS with no lane (FR2)', () => {
    const s = ready(fresh(), 'a', 'b');
    const out = roomStep(s, 'a', { kind: 'start', intervalMs: 2500 }, 1000, all);
    expect(out.started).toBe(true);
    expect(out.events).toEqual([{ kind: 'dns', crewId: 'c' }]);
    const c = out.session.crews.find((x) => x.id === 'c')!;
    expect(c).toMatchObject({ lane: null, outcome: 'dns' });
    expect(out.session.crews.filter((x) => x.lane !== null).map((x) => x.lane).sort()).toEqual([1, 2]);
  });

  it('a crew that is ready but has no socket open is not ready at the start', () => {
    const s = ready(fresh(), 'a', 'b', 'c');
    const out = roomStep(s, 'a', { kind: 'start' }, 0, new Set(['a', 'b']));
    expect(out.session.crews.find((x) => x.id === 'c')!.outcome).toBe('dns');
  });

  it('FR3 — 10 s "Go to the start", then "Attention", then "Go" 2–4 s later; the client cannot choose', () => {
    const s = ready(fresh(), 'a', 'b');
    for (const [asked, used] of [[2500, 2500], [100, GO_INTERVAL_MIN_MS], [99_000, GO_INTERVAL_MAX_MS]] as const) {
      const out = roomStep(s, 'a', { kind: 'start', intervalMs: asked }, 1000, all).session;
      expect(out.attentionAtMs).toBe(1000 + GO_TO_START_MS);
      expect(out.goAtMs).toBe(1000 + GO_TO_START_MS + used);
    }
  });

  it('FR3 — "Go" is told only as it is set; the room wakes for "Attention" and "Go"', () => {
    const s = roomStep(ready(fresh(), 'a', 'b'), 'a', { kind: 'start', intervalMs: 3500 }, 0, all).session;
    const go = s.goAtMs!;
    expect(snapshot(s, go - 1).goAtMs).toBeNull();
    expect(snapshot(s, go - 1).attentionAtMs).toBe(GO_TO_START_MS);
    expect(snapshot(s, go).goAtMs).toBe(go);
    expect(nextDeadlineMs(s, 0)).toBe(GO_TO_START_MS);
    expect(nextDeadlineMs(s, GO_TO_START_MS)).toBe(go);
  });

  it('FR3 — "Attention" starts at the room\'s attention time, so a move then is a false start', () => {
    let s = roomStep(ready(fresh(), 'a', 'b'), 'a', { kind: 'start', intervalMs: 4000 }, 0, all).session;
    const att = s.attentionAtMs!;
    s = applyReading(s, 'b', att + 100, 0, null).session; // "Attention" (4 s before Go)
    const r = applyReading(s, 'b', att + 500, 2, null);
    expect(r.events[0]).toMatchObject({ kind: 'false-start', crewId: 'b', count: 1 });
    // Broadcast with "Go" withheld, "Attention" told.
    const out = roomStep(s, 'b', { kind: 'reading', metres: 2, paceSPer500: null }, att + 500, all);
    expect(out.broadcast[0]).toMatchObject({ kind: 'false-start', goAtMs: null, attentionAtMs: att + 500 + RECALL_LEAD_MS });
  });

  it('Scenario: flying start — a first reading 1.0 s after Go showing 6 m is a false start (FR5)', () => {
    let s = roomStep(ready(fresh(), 'a', 'b'), 'a', { kind: 'start' }, 0, all).session;
    const go = s.goAtMs!;
    s = applyReading(s, 'a', go - 200, 100, null).session;
    s = applyReading(s, 'b', go - 200, 50, null).session;
    s = applyReading(s, 'a', go + 900, 102, 110).session; // 2 m at 0.9 s: fine
    const r = applyReading(s, 'b', go + 1000, 56, 100);
    expect(r.events).toEqual([expect.objectContaining({ kind: 'false-start', crewId: 'b', count: 1, excluded: false })]);
    // The start is called again for everyone: Ada's 2 m no longer count.
    const a = r.session.crews.find((c) => c.id === 'a')!;
    expect(a.last).toBeNull();
    expect(r.session.goAtMs).toBe(go + 1000 + RECALL_LEAD_MS + ATTENTION_LEAD_MS);
  });

  it('FR5 — a head race has no recall: a fast first reading is not a false start', () => {
    let s = startRace(fresh('head'), 0);
    const first = s.crews.find((c) => c.startOrder === 0)!;
    s = applyReading(s, first.id, s.goAtMs! - 100, 0, null).session;
    expect(applyReading(s, first.id, s.goAtMs! + 1000, 6, 90).events).toEqual([]);
  });

  it('FR7 — the host calls the crews back before Go: no penalty, the lanes undone; nobody else can', () => {
    const s = roomStep(ready(fresh(), 'a', 'b'), 'a', { kind: 'start' }, 0, all).session;
    expect(roomStep(s, 'b', { kind: 'recall' }, 5000, all).session).toBe(s);
    const out = roomStep(s, 'a', { kind: 'recall' }, 5000, all);
    expect(out.events).toEqual([{ kind: 'recalled' }]);
    expect(out.session).toMatchObject({ goAtMs: null, attentionAtMs: null });
    expect(out.session.crews.every((c) => c.lane === null && c.outcome === null && c.falseStart.falseStarts === 0)).toBe(true);
    // After "Go" the start stands.
    expect(recallStart(s, s.goAtMs!)).toBe(s);
  });

  it('FR8 — the host away 30 s before the start hands the race to the earliest entrant connected', () => {
    let s = fresh();
    const others = new Set(['b', 'c']);
    s = roomStep(s, '', { kind: 'tick' }, 1000, others).session;
    expect(s.hostAwaySinceMs).toBe(1000);
    expect(nextDeadlineMs(s, 1000)).toBe(1000 + HOST_AWAY_MS);
    expect(handOver(s, 1000 + HOST_AWAY_MS - 1, others).session.hostId).toBe('a');
    const out = roomStep(s, '', { kind: 'tick' }, 1000 + HOST_AWAY_MS, others);
    expect(out.events).toEqual([{ kind: 'host-changed', hostId: 'b' }]);
    expect(snapshot(out.session, 0).hostId).toBe('b');
    // The new host may start; the old one may not.
    expect(roomStep(out.session, 'a', { kind: 'start' }, 40_000, others).started).toBe(false);
    expect(roomStep(out.session, 'b', { kind: 'start' }, 40_000, others).started).toBe(true);
  });

  it('FR8 — a host back within 30 s keeps the race; after the start nothing changes hands', () => {
    let s = roomStep(fresh(), '', { kind: 'tick' }, 0, new Set(['b'])).session;
    s = roomStep(s, '', { kind: 'tick' }, 10_000, all).session;
    expect(s.hostAwaySinceMs).toBeNull();
    const started = startRace(ready(fresh(), 'a', 'b'), 0, 3000, all);
    expect(handOver(started, 60_000, new Set(['b'])).events).toEqual([]);
  });

  it('a race stored before RR-14 is upgraded: Attention 3 s before its Go', () => {
    const s = startRace(base(), 0);
    const legacy: Partial<RaceSession> = { ...s };
    delete legacy.attentionAtMs;
    delete legacy.goIntervalMs;
    delete legacy.hostAwaySinceMs;
    const up = upgradeSession(legacy as RaceSession);
    expect(up.attentionAtMs).toBe(s.goAtMs! - ATTENTION_LEAD_MS);
    expect(up.goIntervalMs).toBe(ATTENTION_LEAD_MS);
  });
});

describe('#1413 (RR-16) handicaps in the room', () => {
  const entries = [
    { id: 'a', name: 'Ada', scullClass: 'M1x', category: 'A' },
    { id: 'g', name: 'Gus', scullClass: 'M1x', category: 'G' },
    { id: 'n', name: 'Nia', scullClass: null, category: null },
  ];
  const race = (pursuit = false) => newSession({ raceId: 'race-3', kind: 'regatta', distanceM: 1000, handicaps: true, hostId: 'a', pursuit }, entries);

  it('every finisher gets an adjusted time (off scratch without a category); not clamped at zero', () => {
    let s = startRace(race(), 0);
    const go = s.goAtMs!;
    for (const id of ['a', 'g', 'n']) s = applyReading(s, id, go - 100, 0, null).session;
    s = applyReading(s, 'n', go + 1000, 2, 100).session;
    const fin = applyReading(s, 'n', go + 200_000, 1001, 100).session;
    const n = fin.crews.find((c) => c.id === 'n')!;
    expect(n.adjustedSeconds).toBe(n.finishSeconds);
  });

  it('FR6 — the snapshot carries each crew\'s allowance', () => {
    const snap = snapshot(startRace(race(), 0), 0);
    expect(snap.crews.map((c) => c.allowanceSeconds)).toEqual([0, 27.42, 0]);
  });

  it('FR3 — a pursuit regatta starts the largest allowance first; offsets plus allowance are equal', () => {
    const s = startRace(race(true), 0);
    expect(s.pursuit).toBe(true);
    const snap = snapshot(s, 0);
    const off = (id: string) => snap.crews.find((c) => c.id === id)!.startOffsetMs;
    expect(off('g')).toBe(0);
    expect(off('a')).toBe(27_420);
    expect(off('n')).toBe(27_420);
  });

  it('FR3 — pursuit is only for handicapped regattas', () => {
    expect(newSession({ raceId: 'r', kind: 'head', distanceM: 1000, handicaps: true, hostId: 'a', pursuit: true }, entries).pursuit).toBe(false);
    expect(newSession({ raceId: 'r', kind: 'regatta', distanceM: 1000, handicaps: false, hostId: 'a', pursuit: true }, entries).pursuit).toBe(false);
  });
});


describe('#1430 (RR-15a) FR2 — a scheduled start', () => {
  const AT = 18 * 3600_000;
  const three = [...crews, { id: 'c', name: 'Cy', scullClass: 'M1x', category: 'B' }];
  const scheduled = (): RaceSession =>
    newSession({ raceId: 'race-1', kind: 'regatta', distanceM: 2000, handicaps: false, hostId: 'h', scheduledAtMs: AT }, three);
  const everyone = new Set(['h', 'a', 'b', 'c']);
  const readyAll = (s: RaceSession, ids: readonly string[]): RaceSession =>
    ids.reduce((acc, id) => roomStep(acc, id, { kind: 'ready' }, AT - 60_000, everyone).session, s);

  it('Scenario: a scheduled public race — "Go to the start" is called at 18:00 with no host action', () => {
    const s = readyAll(scheduled(), ['a', 'b']);
    expect(nextDeadlineMs(s, AT - 60_000)).toBe(AT);
    expect(roomStep(s, '', { kind: 'tick' }, AT - 1, everyone).started).toBe(false);
    const out = roomStep(s, '', { kind: 'tick', intervalMs: 2500 }, AT, everyone);
    expect(out.started).toBe(true);
    expect(out.session.attentionAtMs).toBe(AT + GO_TO_START_MS);
    expect(out.session.goAtMs).toBe(AT + GO_TO_START_MS + 2500);
    expect(out.session.scheduledAtMs).toBeNull();
    // RR-14 rules: the crew that was not ready is DNS and takes no lane.
    expect(out.events).toEqual([{ kind: 'dns', crewId: 'c' }]);
    expect(out.session.crews.find((c) => c.id === 'c')!.lane).toBeNull();
    expect(out.broadcast.at(-1)).toEqual(expect.objectContaining({ kind: 'state', scheduledAtMs: null, goAtMs: null }));
  });

  it('with fewer than two ready the race stays open, the host is told and can start by hand', () => {
    const s = readyAll(scheduled(), ['a']);
    const out = roomStep(s, '', { kind: 'tick' }, AT + 5, everyone);
    expect(out.started).toBe(false);
    expect(out.events).toEqual([{ kind: 'schedule-missed', readyCrews: 1 }]);
    expect(out.session.goAtMs).toBeNull();
    expect(out.session.scheduledAtMs).toBeNull();
    expect(nextDeadlineMs(out.session, AT + 5)).toBeNull();
    expect(roomStep(out.session, '', { kind: 'tick' }, AT + 10, everyone).session).toBe(out.session);
    expect(roomStep(out.session, 'h', { kind: 'start' }, AT + 20, everyone).started).toBe(true);
  });

  it('a ready crew must be connected; the room does nothing without the connected set', () => {
    const s = readyAll(scheduled(), ['a', 'b']);
    expect(roomStep(s, '', { kind: 'tick' }, AT, new Set(['h', 'a'])).events).toEqual([{ kind: 'schedule-missed', readyCrews: 1 }]);
    expect(roomStep(s, '', { kind: 'tick' }, AT, undefined).session).toBe(s);
  });

  it('the host starting early drops the schedule; the snapshot tells it until then', () => {
    const s = scheduled();
    expect(snapshot(s, AT - 1000).scheduledAtMs).toBe(AT);
    const out = roomStep(s, 'h', { kind: 'start' }, AT - 1000, everyone);
    expect(out.session.scheduledAtMs).toBeNull();
    expect(roomStep(out.session, '', { kind: 'tick' }, AT, everyone).started).toBe(false);
  });

  it('a session stored before RR-15a has no schedule', () => {
    const old: Partial<RaceSession> = { ...scheduled() };
    delete old.scheduledAtMs;
    expect(upgradeSession(old as RaceSession).scheduledAtMs).toBeNull();
  });
});

describe('#1431 (RR-15b) lanes from the previous round, and no crew cut from a draw', () => {
  it('FR2 — a round of an event starts in the lanes it was given', () => {
    const field = [
      { id: 'a', name: 'A', scullClass: null, category: null, presetLane: 4 },
      { id: 'b', name: 'B', scullClass: null, category: null, presetLane: 3 },
    ];
    const s = startRace(newSession({ raceId: 'race-1', kind: 'regatta', distanceM: 2000, handicaps: false, hostId: 'h' }, field), 0);
    expect(s.crews.map((c) => [c.id, c.lane])).toEqual([['a', 4], ['b', 3]]);
  });

  it('FR3 — a regatta of seven is not started (no crew dropped by the draw); a head race of twenty draws every start', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, scullClass: null, category: null }));
    const seven = newSession({ raceId: 'race-1', kind: 'regatta', distanceM: 2000, handicaps: false, hostId: 'h' }, many.slice(0, 7));
    expect(startRace(seven, 0)).toBe(seven);
    expect(roomStep(seven, 'h', { kind: 'start' }, 0, new Set(['h'])).started).toBe(false);
    const head = startRace(newSession({ raceId: 'race-1', kind: 'head', distanceM: 2000, handicaps: false, hostId: 'h' }, many), 0);
    expect(head.crews.map((c) => c.startOrder).sort((x, y) => x! - y!)).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });
});

describe('#1433 (RR-15d) time trials', () => {
  const trial = (closesAtMs: number | null = null): RaceSession =>
    newSession({ raceId: 'race-1', kind: 'trial', distanceM: 1000, handicaps: false, hostId: 'a', closesAtMs }, crews);
  const ready = (s: RaceSession, id: string, now: number, intervalMs = ATTENTION_LEAD_MS) => roomStep(s, id, { kind: 'ready', intervalMs }, now, new Set(['a', 'b']));
  /** Row `id` from its own "Go" at a steady speed, finishing 1000 m in `seconds`. */
  const row = (s0: RaceSession, id: string, goAtMs: number, seconds: number): RaceSession => {
    let s = applyReading(s0, id, goAtMs - 200, 0, null).session;
    const pace = (seconds / 1000) * 500;
    for (let t = 1; t <= Math.ceil(seconds) + 1; t++) {
      s = applyReading(s, id, goAtMs + t * 1000, Math.min(1010, (1000 / seconds) * t), pace).session;
    }
    return s;
  };

  it('Scenario: two crews, one at a time — A rows 3:40.0, B later 3:38.5: B is first, and no boats were drawn', () => {
    let s = trial(10_000_000);
    s = ready(s, 'a', 0).session;
    const started = roomStep(s, 'a', { kind: 'start', intervalMs: ATTENTION_LEAD_MS }, 1000, new Set(['a', 'b']));
    expect(started.started).toBe(true);
    s = started.session;
    // B was not ready at the start: it waits for its own start, not DNS.
    expect(s.crews.find((c) => c.id === 'b')).toMatchObject({ outcome: null, lane: null, startOrder: null });
    const aGo = s.goAtMs!;
    expect(s.crews.map((c) => c.lane)).toEqual([null, null]);
    s = row(s, 'a', aGo, 220);
    expect(s.crews.find((c) => c.id === 'a')!.finishSeconds).toBeCloseTo(220, 1);
    expect(s.finished).toBe(false);
    // B turns up later and gets its own "Go to the start", "Attention" and "Go".
    const later = aGo + 600_000;
    const own = ready(s, 'b', later);
    s = own.session;
    const bGo = s.crews.find((c) => c.id === 'b')!.ownGoAtMs!;
    expect(bGo).toBe(later + GO_TO_START_MS + ATTENTION_LEAD_MS);
    const snap = snapshot(s, later, new Set(['a', 'b']));
    expect(snap.crews.find((c) => c.id === 'b')).toMatchObject({ awaitingStart: false, startOffsetMs: bGo - aGo });
    s = row(s, 'b', bGo, 218.5);
    expect(s.finished).toBe(true);
    const order = snapshot(s, bGo + 300_000).standings;
    expect(order.map((x) => [x.id, x.position])).toEqual([['b', 1], ['a', 2]]);
  });

  it('a crew still to start at the closing time is DNS, and a late "ready" is refused', () => {
    const closes = 500_000;
    let s = trial(closes);
    s = ready(s, 'a', 0).session;
    s = roomStep(s, 'a', { kind: 'start' }, 1000, new Set(['a', 'b'])).session;
    expect(nextDeadlineMs(s, 2000)).toBeLessThanOrEqual(closes);
    expect(snapshot(s, 2000).crews.find((c) => c.id === 'b')!.awaitingStart).toBe(true);
    const judged = checkDeadlines(s, closes);
    expect(judged.events).toContainEqual({ kind: 'dns', crewId: 'b' });
    const tooLate = ready(s, 'b', closes + 1);
    expect(tooLate.session.crews.find((c) => c.id === 'b')!.outcome).toBe('dns');
  });

  it('a trial rowed all at once starts every ready crew together, with no lanes and no false-start call', () => {
    let s = trial(null);
    s = ready(s, 'a', 0).session;
    s = ready(s, 'b', 0).session;
    s = roomStep(s, 'a', { kind: 'start' }, 1000, new Set(['a', 'b'])).session;
    expect(s.crews.map((c) => [c.lane, c.startOrder])).toEqual([[null, null], [null, null]]);
    const go = s.goAtMs!;
    s = applyReading(s, 'a', go - 2500, 0, null).session;
    const early = applyReading(s, 'a', go - 1000, 5, null);
    expect(early.events).toEqual([]);
    expect(snapshot(s, go).crews.every((c) => c.startOffsetMs === 0 && !c.awaitingStart)).toBe(true);
    // "ready" after an all-at-once start changes nothing.
    expect(ready(s, 'b', go + 1000).session).toBe(s);
  });

  it('one ready crew may start a time trial, and starts it by schedule too (FR3)', () => {
    let s = newSession({ raceId: 'race-1', kind: 'trial', distanceM: 1000, handicaps: false, hostId: 'a', scheduledAtMs: 5000 }, crews);
    s = ready(s, 'a', 0).session;
    const due = roomStep(s, '', { kind: 'tick', intervalMs: ATTENTION_LEAD_MS }, 5000, new Set(['a', 'b']));
    expect(due.started).toBe(true);
  });

  it('crews who enter a one-at-a-time trial after its start join waiting for their own start', () => {
    let s = trial(1_000_000);
    s = ready(s, 'a', 0).session;
    s = roomStep(s, 'a', { kind: 'start' }, 1000, new Set(['a', 'b'])).session;
    const grown = addLateCrews(s, [...crews, { id: 'c', name: 'Cy', scullClass: null, category: null }]);
    expect(grown.crews.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(grown.crews[0]).toBe(s.crews[0]);
    expect(addLateCrews(grown, crews)).toBe(grown);
    expect(addLateCrews(startRace(base(), 0), [{ id: 'c', name: 'Cy', scullClass: null, category: null }]).crews).toHaveLength(2);
  });

  it('a session stored before RR-15d reads as no trial', () => {
    const stored: Partial<RaceSession> & RaceSession = { ...startRace(base(), 0) };
    delete stored.closesAtMs;
    stored.crews = stored.crews.map((c) => {
      const copy: Partial<typeof c> & typeof c = { ...c };
      delete copy.ownGoAtMs;
      return copy;
    });
    const up = upgradeSession(stored);
    expect(up.closesAtMs).toBeNull();
    expect(up.crews[0]!.ownGoAtMs).toBeNull();
    expect(minStartCrews('trial')).toBe(1);
    expect(minStartCrews('regatta')).toBe(2);
  });
});

describe('#1525 (UX-17) FR1 — each crew\'s average split and rate at its finish', () => {
  it('keeps the mean stroke rate of the accepted readings, and the split from time and distance', () => {
    let s = roomStep(base(), 'h', { kind: 'start' }, 0).session;
    const go = s.goAtMs!;
    s = roomStep(s, 'a', { kind: 'reading', metres: 0, paceSPer500: null }, go - 100).session;
    // 2,000 m in 480 s, a reading every 10 s at rates 30, 32, 34 in turn (mean 32).
    const rates = [30, 32, 34];
    for (let i = 1; i <= 48; i += 1) {
      s = roomStep(s, 'a', { kind: 'reading', metres: (2000 * i) / 48, paceSPer500: 120, stroke: { spm: rates[i % 3]!, strokePhase: 0, driveRatio: 0.4 } }, go + i * 10_000).session;
    }
    const crew = s.crews.find((c) => c.id === 'a')!;
    expect(crew.finishSeconds).toBeCloseTo(480, 1);
    expect(crew.avgRate).toBe(32);
    const snap = snapshot(s, go + 481_000).crews.find((c) => c.id === 'a')!;
    expect(snap.avgRate).toBe(32);
    expect(snap.avgSplitSeconds).toBeCloseTo(120, 1);
  });

  it('a crew that sent no stroke rate has none; a crew still out has neither', () => {
    let s = startRace(base(), 0);
    const go = s.goAtMs!;
    s = applyReading(s, 'a', go - 100, 0, null).session;
    s = applyReading(s, 'a', go + 240_000, 1000, 120).session;
    expect(snapshot(s, go + 241_000).crews.find((c) => c.id === 'a')).toMatchObject({ avgRate: null, avgSplitSeconds: null });
    s = applyReading(s, 'a', go + 480_000, 2000, 120).session;
    expect(s.crews.find((c) => c.id === 'a')!.avgRate).toBeNull();
  });

  it('a session stored before UX-17 upgrades with no rate kept', () => {
    const old = { ...base(), crews: base().crews.map(({ rateSum: _a, rateCount: _b, avgRate: _c, ...c }) => c) } as unknown as RaceSession;
    expect(upgradeSession(old).crews[0]).toMatchObject({ rateSum: 0, rateCount: 0, avgRate: null });
  });
});
