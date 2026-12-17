// #1420 (RR-22) — the "On this route" list.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  closingText,
  gapText,
  JOIN_NOTE_GAP_MS,
  liveRowerRows,
  LIVE_ROWER_GONE_MS,
  LIVE_ROWER_STALE_MS,
  nextJoinLeaveNote,
  splitText,
  type LiveRowerInput,
} from '../../lib/domain/liveRowerRows';

const rower = (patch: Partial<LiveRowerInput> = {}): LiveRowerInput => ({
  playerId: 'p',
  displayName: 'Sam W',
  distanceM: 1_000,
  speedMps: 3.5,
  tReceived: 0,
  ...patch,
});
const me = { routeM: 0, speedMps: 4, dir: 1 as const };

describe('liveRowerRows (#1420 RR-22)', () => {
  it('Scenario: Someone far ahead — 1,200 m ahead at a slower speed, with a time to reach', () => {
    const [row] = liveRowerRows([rower({ distanceM: 1_300, speedMps: 3.5 })], { routeM: 100, speedMps: 4, dir: 1 }, 0);
    expect(row!.aheadM).toBe(1_200);
    expect(gapText(row!.aheadM)).toBe('1,200 m ahead');
    expect(row!.closing).toEqual({ kind: 'catching', seconds: 2_400 });
    expect(closingText(row!.closing)).toBe('catching, 40:00 to reach');
  });

  it('FR3: pulling away, and nothing when the gap is steady', () => {
    expect(closingText(liveRowerRows([rower({ speedMps: 5 })], me, 0)[0]!.closing)).toBe('pulling away');
    expect(liveRowerRows([rower({ speedMps: 3.95 })], me, 0)[0]!.closing).toBeNull();
  });

  it('FR1: a rower heading the other way is marked, and closes at both speeds', () => {
    const [row] = liveRowerRows([rower({ distanceM: 760, speedMps: 4, dir: -1 })], me, 0);
    expect(row!.opposite).toBe(true);
    expect(row!.closing).toEqual({ kind: 'catching', seconds: 95 });
  });

  it('FR1: behind me in my direction of travel when I row down the route', () => {
    const [row] = liveRowerRows([rower({ distanceM: 2_100, dir: -1 })], { routeM: 2_000, speedMps: 4, dir: -1 }, 0);
    expect(gapText(row!.aheadM)).toBe('100 m behind');
    expect(row!.opposite).toBe(false);
  });

  it('FR6: greyed from 10 s, gone at 30 s', () => {
    expect(liveRowerRows([rower()], me, LIVE_ROWER_STALE_MS)[0]!.stale).toBe(true);
    expect(liveRowerRows([rower()], me, LIVE_ROWER_GONE_MS)).toEqual([]);
  });

  it('split and rate', () => {
    const [row] = liveRowerRows([rower({ speedMps: 4, strokeRate: 26 })], me, 0);
    expect(splitText(row!.splitSPer500)).toBe('2:05 /500 m');
    expect(row!.strokeRate).toBe(26);
    expect(splitText(liveRowerRows([rower({ speedMps: 0 })], me, 0)[0]!.splitSPer500)).toBe('–');
  });

  it('laws: nearest first; the gap sign is ahead in my direction; a time to reach only when closing', () => {
    const arb = fc.record({
      distanceM: fc.double({ min: 0, max: 10_000, noNaN: true }),
      speedMps: fc.double({ min: 0, max: 6, noNaN: true }),
      dir: fc.constantFrom<1 | -1>(1, -1),
    });
    fc.assert(
      fc.property(fc.array(arb, { maxLength: 12 }), fc.double({ min: 0, max: 10_000, noNaN: true }), fc.double({ min: 0, max: 6, noNaN: true }), fc.constantFrom<1 | -1>(1, -1), (rs, routeM, speedMps, dir) => {
        const rows = liveRowerRows(rs.map((r, i) => rower({ ...r, playerId: `p${i}` })), { routeM, speedMps, dir }, 0);
        for (let i = 1; i < rows.length; i += 1) expect(Math.abs(rows[i]!.aheadM)).toBeGreaterThanOrEqual(Math.abs(rows[i - 1]!.aheadM));
        for (const row of rows) {
          const src = rs[Number(row.playerId.slice(1))]!;
          expect(Math.sign(row.aheadM)).toBe(Math.sign((src.distanceM - routeM) * dir));
          if (row.closing?.kind === 'catching') expect(row.closing.seconds).toBeGreaterThan(0);
        }
      }),
      { seed: 0x1420, numRuns: 150 },
    );
  });
});

describe('join and leave notes (#1420 FR5)', () => {
  const a = liveRowerRows([rower({ playerId: 'a', distanceM: 1_200 })], me, 0);
  it('"Sam W joined, 1.2 km ahead", then "Sam W left"', () => {
    expect(nextJoinLeaveNote([], a, { nowMs: 0, lastNoteMs: null, inInterval: false })).toBe('Sam W joined, 1.2 km ahead');
    expect(nextJoinLeaveNote(a, [], { nowMs: 0, lastNoteMs: null, inInterval: false })).toBe('Sam W left');
  });
  it('at most one every 10 s, and none in a structured interval', () => {
    expect(nextJoinLeaveNote([], a, { nowMs: JOIN_NOTE_GAP_MS - 1, lastNoteMs: 0, inInterval: false })).toBeNull();
    expect(nextJoinLeaveNote([], a, { nowMs: JOIN_NOTE_GAP_MS, lastNoteMs: 0, inInterval: false })).not.toBeNull();
    expect(nextJoinLeaveNote([], a, { nowMs: 0, lastNoteMs: null, inInterval: true })).toBeNull();
  });
});
