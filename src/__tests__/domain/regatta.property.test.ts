// #1431 (RR-15b) — heats, semi-finals and finals: progression laws.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  LANE_ORDER,
  MAX_EVENT_ENTRIES,
  firstRound,
  heatsFor,
  lanesFor,
  nextRound,
  qualifiers,
  seedOrder,
  type EventEntrant,
  type PlannedRound,
  type RoundResult,
} from '../../lib/domain/regatta';

const entrants = (n: number, timed = true): EventEntrant[] =>
  Array.from({ length: n }, (_, i) => ({ id: `c${String(i + 1).padStart(2, '0')}`, seedSeconds: timed ? 400 + i : null }));

/** Row a planned round: each race finishes in the order given by `speed` (lower is faster). */
const row = (round: PlannedRound, speed: (id: string) => number): RoundResult[][] =>
  round.races.map((race) =>
    [...race.lanes.keys()]
      .sort((a, b) => speed(a) - speed(b))
      .map((id, i) => ({ id, place: i + 1, timeSeconds: speed(id) })),
  );

const ids = (round: PlannedRound): string[][] => round.races.map((r) => [...r.lanes.keys()]);

describe('#1431 FR1 progression', () => {
  it('Scenario: ten entries in one event — two heats of five, the first three of each to a six-lane final, the fastest two qualifiers in lanes 3 and 4', () => {
    const heats = firstRound(entrants(10), 'ev-1')!;
    expect(heats.kind).toBe('heat');
    expect(ids(heats).map((h) => h.length)).toEqual([5, 5]);
    // Crew 10 is the fastest on the water, crew 1 the slowest.
    const speed = (id: string) => 1000 - Number(id.slice(1));
    const final = nextRound('heat', row(heats, speed))!;
    expect(final.kind).toBe('final');
    expect(final.races).toHaveLength(1);
    const lanes = final.races[0]!.lanes;
    expect(lanes.size).toBe(6);
    const winners = row(heats, speed).map((h) => h[0]!);
    const fastestWinner = [...winners].sort((a, b) => a.timeSeconds! - b.timeSeconds!)[0]!;
    const otherWinner = winners.find((w) => w !== fastestWinner)!;
    expect(lanes.get(fastestWinner.id)).toBe(3);
    expect(lanes.get(otherWinner.id)).toBe(4);
  });

  it('heats for each event size; more than 24 is refused', () => {
    expect([1, 6, 7, 12, 13, 18, 19, 24].map(heatsFor)).toEqual([0, 0, 2, 2, 3, 3, 4, 4]);
    expect(heatsFor(0)).toBeNull();
    expect(heatsFor(MAX_EVENT_ENTRIES + 1)).toBeNull();
  });

  it('every entry races exactly once per round, no race has more than six, and the final has at most six', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: MAX_EVENT_ENTRIES }), fc.string(), fc.boolean(), (n, eventId, timed) => {
        const field = entrants(n, timed);
        let round: PlannedRound | null = firstRound(field, eventId);
        const all = ids(round!).flat();
        expect([...all].sort()).toEqual(field.map((e) => e.id));
        const speed = (id: string) => (hashOf(id + eventId) % 1000) + Number(id.slice(1)) / 100;
        let rounds = 0;
        while (round) {
          rounds += 1;
          for (const race of ids(round)) expect(race.length).toBeLessThanOrEqual(6);
          const seen = ids(round).flat();
          expect(new Set(seen).size).toBe(seen.length);
          for (const race of round.races) expect([...race.lanes.values()].sort()).toEqual(LANE_ORDER.slice(0, race.lanes.size).sort());
          if (round.kind === 'final') {
            expect(round.races).toHaveLength(1);
            break;
          }
          round = nextRound(round.kind, row(round, speed));
        }
        expect(rounds).toBe(n <= 6 ? 1 : n <= 18 ? 2 : 3);
      }),
    );
  });

  it('four heats go to two semi-finals of six, and their first three to the final', () => {
    const heats = firstRound(entrants(24), 'ev')!;
    expect(ids(heats).map((h) => h.length)).toEqual([6, 6, 6, 6]);
    const speed = (id: string) => Number(id.slice(1));
    const semis = nextRound('heat', row(heats, speed))!;
    expect(semis.kind).toBe('semi');
    expect(ids(semis).map((s) => s.length)).toEqual([6, 6]);
    const final = nextRound('semi', row(semis, speed))!;
    expect(final.kind).toBe('final');
    expect(final.races[0]!.lanes.size).toBe(6);
    expect(nextRound('final', row(final, speed))).toBeNull();
  });

  it('three heats send their first two each', () => {
    const heats = firstRound(entrants(15), 'ev')!;
    expect(ids(heats).map((h) => h.length)).toEqual([5, 5, 5]);
    const final = nextRound('heat', row(heats, (id) => Number(id.slice(1))))!;
    expect(final.races[0]!.lanes.size).toBe(6);
  });
});

describe('#1431 FR1, FR2 seeding, qualifiers and lanes', () => {
  it('seeds by submitted time, then the rest in an order drawn from the event id', () => {
    const field: EventEntrant[] = [
      { id: 'slow', seedSeconds: 480 },
      { id: 'x', seedSeconds: null },
      { id: 'fast', seedSeconds: 400 },
      { id: 'y', seedSeconds: null },
    ];
    const order = seedOrder(field, 'ev');
    expect(order.slice(0, 2)).toEqual(['fast', 'slow']);
    expect(seedOrder([...field].reverse(), 'ev')).toEqual(order);
  });

  it('heats get a fair share of the fast crews (snake deal), the fastest of each in lane 3', () => {
    const heats = firstRound(entrants(12), 'ev')!;
    expect(ids(heats)[0]![0]).toBe('c01');
    expect(ids(heats)[1]![0]).toBe('c02');
    expect(ids(heats)[1]![1]).toBe('c03');
    expect(heats.races[0]!.lanes.get('c01')).toBe(3);
  });

  it('qualifiers by place, then time; a crew without a place never goes on', () => {
    const results: RoundResult[][] = [
      [
        { id: 'a', place: 1, timeSeconds: 410 },
        { id: 'b', place: 2, timeSeconds: 415 },
        { id: 'dnf', place: null, timeSeconds: null },
      ],
      [
        { id: 'c', place: 1, timeSeconds: 405 },
        { id: 'd', place: 2, timeSeconds: 420 },
      ],
    ];
    expect(qualifiers(results, 3).map((q) => q.id)).toEqual(['c', 'a', 'b', 'd']);
    expect(qualifiers(results, 1).map((q) => q.id)).toEqual(['c', 'a']);
  });

  it('lanes go 3, 4, 2, 5, 1, 6 and a seventh crew is refused', () => {
    expect([...lanesFor(['a', 'b', 'c', 'd', 'e', 'f'])!.values()]).toEqual([3, 4, 2, 5, 1, 6]);
    expect(lanesFor(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBeNull();
  });
});

function hashOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}
