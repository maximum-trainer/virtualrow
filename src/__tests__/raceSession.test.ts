// #1143 — the live race state machine the RaceRoom runs (FR1–FR5).
import { describe, expect, it } from 'vitest';
import { applyReading, newSession, roomStep, snapshot, startRace, START_LEAD_MS, type RaceSession } from '../lib/domain/raceSession';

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
    expect(s.goAtMs).toBe(go - 1000 + START_LEAD_MS);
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
    expect(out.broadcast[0]).toMatchObject({ kind: 'state', goAtMs: 1000 + START_LEAD_MS });
  });

  it('a rejected reading goes to its sender only; a good one is broadcast with a snapshot', () => {
    const s = roomStep(base(), 'h', { kind: 'start' }, 0).session;
    const go = s.goAtMs!;
    const held = roomStep(s, 'a', { kind: 'reading', metres: 0, paceSPer500: null }, go - 100).session;
    const bad = roomStep(held, 'a', { kind: 'reading', metres: 900, paceSPer500: null }, go + 1000);
    expect(bad.toSender).toEqual([{ kind: 'rejected', crewId: 'a', reason: 'distance' }]);
    expect(bad.broadcast.map((f) => f.kind)).toEqual(['state']);
    const ok = roomStep(held, 'a', { kind: 'reading', metres: 5, paceSPer500: 110 }, go + 1000);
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
