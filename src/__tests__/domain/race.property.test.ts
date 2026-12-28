import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ATTENTION_LEAD_MS,
  creditSoFar,
  GO_INTERVAL_MAX_MS,
  GO_INTERVAL_MIN_MS,
  clampGoInterval,
  goIntervalMs,
  isFlyingStart,
  standingStartMaxMetres,
  FALSE_START_INITIAL,
  MAX_LANES,
  PEAK_SPEED_MPS,
  failsSustained,
  sustainedLimitMps,
  MIN_LANE_SPACING_M,
  PREFERRED_LANE_SPACING_M,
  checkReading,
  raceTimeLimitMs,
  drawLanes,
  drawOrder,
  estimateClockOffset,
  headStartOffsetSeconds,
  interpolatedFinish,
  laneOffsets,
  markCrossings,
  averageSpeed,
  windDownMetres,
  WIND_DOWN_M,
  raceFinishText,
  ordinal,
  formatRaceTime,
  HEAD_MARK_INTERVAL_M,
  lanesThatFit,
  courseWaterWidthM,
  LANE_BANK_MARGIN_M,
  observeStart,
  standings,
  startPhase,
  startVerdict,
  toTenths,
  type FalseStartState,
  type StartPhase,
} from '../../lib/domain/race';

describe('#1143 FR1 lane draw', () => {
  it('gives each of up to six entrants a distinct lane 1..n, reproducibly', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.string({ minLength: 1 }), { maxLength: MAX_LANES }), fc.string(), (ids, raceId) => {
        const a = drawLanes(ids, raceId)!;
        const b = drawLanes([...ids].reverse(), raceId)!;
        expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
        const lanes = [...a.values()].sort((x, y) => x - y);
        expect(lanes).toEqual(Array.from({ length: ids.length }, (_, i) => i + 1));
      }),
    );
  });

  it('#1431 (RR-15b) FR3 — refuses more than six entrants instead of dropping one', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.string({ minLength: 1 }), { minLength: MAX_LANES + 1, maxLength: 30 }), fc.string(), (ids, raceId) => {
        expect(drawLanes(ids, raceId)).toBeNull();
        // A head race's start order takes everyone, 1..n.
        const order = [...drawOrder(ids, raceId).values()].sort((x, y) => x - y);
        expect(order).toEqual(Array.from({ length: ids.length }, (_, i) => i + 1));
      }),
    );
  });

  it('draws differently for different races', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const draws = new Set(['r1', 'r2', 'r3', 'r4', 'r5'].map((r) => [...drawLanes(ids, r)!.entries()].join()));
    expect(draws.size).toBeGreaterThan(1);
  });
});

describe('#1143 lane offsets fit the water (maintainer 12-12: any route)', () => {
  it('are centred, evenly spaced, at most 8 m apart, and never under the minimum when the lanes fit', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 6 }), fc.option(fc.double({ min: 5, max: 500, noNaN: true })), (n, width) => {
        const o = laneOffsets(n, width);
        expect(o).toHaveLength(n);
        expect(o.reduce((s, x) => s + x, 0)).toBeCloseTo(0, 6);
        for (let i = 1; i < o.length; i++) {
          const gap = o[i]! - o[i - 1]!;
          if (n <= lanesThatFit(width)) expect(gap).toBeGreaterThanOrEqual(MIN_LANE_SPACING_M - 1e-9);
          expect(gap).toBeLessThanOrEqual(PREFERRED_LANE_SPACING_M + 1e-9);
        }
      }),
    );
  });

  it('#1404 (RR-07) FR5 — never put a boat closer to the bank than the margin', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 6 }), fc.double({ min: 0, max: 500, noNaN: true }), (n, width) => {
        const limit = Math.max(0, width / 2 - LANE_BANK_MARGIN_M);
        for (const x of laneOffsets(n, width)) expect(Math.abs(x)).toBeLessThanOrEqual(limit + 1e-9);
      }),
    );
  });

  it('#1404 FR4 — lanesThatFit: 3 on a 15 m river, 6 on open water, at least 1, and every fitted lane at the minimum spacing', () => {
    expect(lanesThatFit(15)).toBe(3);
    expect(lanesThatFit(60)).toBe(MAX_LANES);
    expect(lanesThatFit(null)).toBe(MAX_LANES);
    expect(lanesThatFit(4)).toBe(1);
    fc.assert(
      fc.property(fc.double({ min: 0, max: 500, noNaN: true }), (width) => {
        const k = lanesThatFit(width);
        expect(k).toBeGreaterThanOrEqual(1);
        expect(k).toBeLessThanOrEqual(MAX_LANES);
        if (k > 1) expect((k - 1) * MIN_LANE_SPACING_M).toBeLessThanOrEqual(width - 2 * LANE_BANK_MARGIN_M + 1e-9);
        if (k < MAX_LANES) expect(k * MIN_LANE_SPACING_M).toBeGreaterThan(width - 2 * LANE_BANK_MARGIN_M);
      }),
    );
  });

  it('#1404 FR3 — the course width is the narrow water over the race distance, on the narrower side, not the river beyond', () => {
    // 60 m wide for the first 40 % of the route, 15 m after it.
    const edges = (p: number) => (p < 0.4 ? { left: 30, right: 30 } : { left: 7.5, right: 7.5 });
    expect(courseWaterWidthM(edges, 0.3)).toBe(60);
    expect(courseWaterWidthM(edges, 1)).toBe(15);
    // Off-centre water: lanes are centred on the course line, so the narrower side counts twice.
    expect(courseWaterWidthM(() => ({ left: 10, right: 40 }), 1)).toBe(20);
    // A single short pinch (a bridge arch) does not empty the course.
    const pinch = (p: number) => (p > 0.5 && p < 0.52 ? { left: 3, right: 3 } : { left: 30, right: 30 });
    expect(courseWaterWidthM(pinch, 1)).toBe(60);
    expect(courseWaterWidthM(undefined, 1)).toBeNull();
  });

  it('squeezes six lanes onto a 30 m river', () => {
    const o = laneOffsets(6, 30);
    expect(o[5]! - o[0]!).toBeCloseTo(24, 6);
  });
});

describe('#1143 FR1 synchronised start', () => {
  it('estimates the offset within half the shortest round trip', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1e7, max: 1e7 }),
        fc.array(fc.record({ send: fc.integer({ min: 0, max: 1e6 }), up: fc.integer({ min: 1, max: 300 }), down: fc.integer({ min: 1, max: 300 }) }), { minLength: 1, maxLength: 8 }),
        (offset, probes) => {
          const est = estimateClockOffset(probes.map((p) => ({ sentMs: p.send, serverMs: p.send + p.up + offset, receivedMs: p.send + p.up + p.down })));
          expect(est).not.toBeNull();
          expect(Math.abs(est!.offsetMs - offset)).toBeLessThanOrEqual(est!.errorMs + 1e-9);
        },
      ),
    );
  });

  it('AC: three clients on a 100 ms round trip each fire Go within 100 ms of server time', () => {
    const go = 1_000_000;
    const clients = [
      { offset: 5_000, up: 20, down: 80 },
      { offset: -12_345, up: 50, down: 50 },
      { offset: 0, up: 90, down: 10 },
    ];
    for (const c of clients) {
      const est = estimateClockOffset([{ sentMs: 0, serverMs: c.up + c.offset, receivedMs: c.up + c.down }])!;
      // The client fires when its local clock plus the estimate reaches Go.
      const localFire = go - est.offsetMs;
      const serverAtFire = localFire + c.offset;
      expect(Math.abs(serverAtFire - go)).toBeLessThanOrEqual(100);
    }
  });

  it('calls Attention before Go', () => {
    expect(startPhase(null, 5)).toBe('waiting');
    expect(startPhase(10_000, 10_000 - ATTENTION_LEAD_MS - 1)).toBe('waiting');
    expect(startPhase(10_000, 10_000 - ATTENTION_LEAD_MS)).toBe('attention');
    expect(startPhase(10_000, 10_000)).toBe('go');
  });
});

describe('#1143 FR1 false starts', () => {
  const run = (steps: [StartPhase, number, boolean?][]): FalseStartState =>
    steps.reduce((s, [p, m, r]) => observeStart(s, p, m, r), FALSE_START_INITIAL);

  it('sitting still through Attention is fine', () => {
    expect(startVerdict(run([['attention', 0], ['attention', 0.5], ['go', 3]]))).toBe('ok');
  });

  it('rowing before Go warns once per attempt, and two attempts exclude', () => {
    const once = run([['attention', 0], ['attention', 4], ['attention', 9]]);
    expect(startVerdict(once)).toBe('warning');
    const twice = [['attention', 10, true], ['attention', 14]] as [StartPhase, number, boolean?][];
    expect(startVerdict(twice.reduce((s, [p, m, r]) => observeStart(s, p, m, r), once))).toBe('excluded');
  });

  it('never decreases the count', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom<StartPhase>('waiting', 'attention', 'go'), fc.double({ min: 0, max: 50, noNaN: true }), fc.boolean())), (steps) => {
        let s = FALSE_START_INITIAL;
        for (const [p, m, r] of steps) {
          const next = observeStart(s, p, m, r);
          expect(next.falseStarts).toBeGreaterThanOrEqual(s.falseStarts);
          expect(next.falseStarts - s.falseStarts).toBeLessThanOrEqual(1);
          s = next;
        }
      }),
    );
  });
});

describe('#1143 FR2 interpolated finish', () => {
  it('AC: crossing 2000 m between readings at 419.6 s and 420.1 s interpolates to 0.1 s', () => {
    const t = interpolatedFinish(
      [
        { t: 419.1, metres: 1997.2 },
        { t: 419.6, metres: 1999.0 },
        { t: 420.1, metres: 2001.0 },
      ],
      2000,
    );
    expect(t).not.toBeNull();
    expect(toTenths(t!)).toBe(419.9);
  });

  it('lies between the straddling readings', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), fc.double({ min: 0.1, max: 5, noNaN: true }), fc.double({ min: 0.01, max: 10, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (t0, dt, dm, f) => {
        const d = 2000;
        const a = { t: t0, metres: d - f * dm };
        const b = { t: t0 + dt, metres: d - f * dm + dm };
        const x = interpolatedFinish([a, b], d)!;
        expect(x).toBeGreaterThanOrEqual(a.t - 1e-9);
        expect(x).toBeLessThanOrEqual(b.t + 1e-9);
      }),
    );
  });

  it('is null short of the line', () => {
    expect(interpolatedFinish([{ t: 1, metres: 10 }], 2000)).toBeNull();
  });
});

describe('#1143 FR2 standings', () => {
  it('orders finishers by time, then by metres, excluded last', () => {
    const s = standings(
      [
        { id: 'slow', metres: 1800, finishSeconds: null },
        { id: 'b', metres: 2000, finishSeconds: 421.3 },
        { id: 'a', metres: 2000, finishSeconds: 419.9 },
        { id: 'x', metres: 1950, finishSeconds: null, excluded: true },
      ],
      430,
    );
    expect(s.map((r) => r.id)).toEqual(['a', 'b', 'slow', 'x']);
    expect(s[1]!.gapSeconds).toBeCloseTo(1.4, 6);
    expect(s[2]!.gapMetres).toBe(200);
    expect(s[3]!.position).toBeNull();
  });

  it('positions run 1..n with non-negative gaps', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 0, max: 2000, noNaN: true }), { minLength: 1, maxLength: 6 }), (ms) => {
        const s = standings(ms.map((m, i) => ({ id: String(i), metres: m, finishSeconds: null })), 300);
        expect(s.map((r) => r.position)).toEqual(ms.map((_, i) => i + 1));
        for (const r of s) expect(r.gapMetres).toBeGreaterThanOrEqual(0);
      }),
    );
  });
});

describe('#1143 FR3 head race', () => {
  it('starts crews 10 s apart', () => {
    expect([0, 1, 2, 5].map(headStartOffsetSeconds)).toEqual([0, 10, 20, 50]);
  });
});

describe('#1143 FR5 / #1401 (RR-04) FR1 impossible pace', () => {
  it('Scenario: racing start — a 1:15 split is accepted; impossible sprint — a 0:50 split is rejected', () => {
    expect(checkReading({ t: 2, metres: 8 }, { t: 3, metres: 14 }, 75)).toEqual({ ok: true });
    expect(checkReading({ t: 2, metres: 8 }, { t: 3, metres: 14 }, 79)).toEqual({ ok: true });
    expect(checkReading({ t: 2, metres: 8 }, { t: 3, metres: 14 }, 50)).toEqual({ ok: false, reason: 'pace' });
    expect(checkReading(null, { t: 1, metres: 3 }, 55)).toEqual({ ok: false, reason: 'pace' });
  });

  it('rejects metres that jump faster than the peak between readings, or go backwards', () => {
    const prev = { t: 100, metres: 500 };
    expect(checkReading(prev, { t: 101, metres: 505 }, 100)).toEqual({ ok: true });
    expect(checkReading(prev, { t: 101, metres: 515 }, 100)).toEqual({ ok: true });
    expect(checkReading(prev, { t: 101, metres: 520 }, 100)).toEqual({ ok: false, reason: 'distance' });
    expect(checkReading(prev, { t: 101, metres: 490 }, 100)).toEqual({ ok: false, reason: 'backwards' });
  });

  it('law: any pace slower than the peak limit is accepted on its own', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), fc.double({ min: 0.2, max: 5, noNaN: true }), fc.double({ min: 0, max: 0.999, noNaN: true }), (t, dt, f) => {
        const prev = { t, metres: 1000 };
        const next = { t: t + dt, metres: 1000 + f * PEAK_SPEED_MPS * dt };
        expect(checkReading(prev, next, 500 / (f * PEAK_SPEED_MPS) ).ok).toBe(true);
      }),
    );
  });
});

describe('#1401 (RR-04) FR2 sustained limit', () => {
  it('uses record pace + 5 % at the nearest standard distance', () => {
    expect(sustainedLimitMps(2000)).toBeCloseTo((2000 / 333.4) * 1.05, 9);
    expect(sustainedLimitMps(100)).toBeCloseTo((100 / 12.7) * 1.05, 9);
    expect(sustainedLimitMps(250)).toBeCloseTo(sustainedLimitMps(100), 9);
    expect(sustainedLimitMps(350)).toBeCloseTo(sustainedLimitMps(500), 9);
    expect(sustainedLimitMps(42195)).toBeCloseTo(sustainedLimitMps(10000), 9);
    // A winning 100 m pace (1:05 split, 7.7 m/s) is inside the 100 m limit.
    expect(sustainedLimitMps(100)).toBeGreaterThan(500 / 65);
  });

  it('judges the average over the last 30 s, and only with 10 s of history', () => {
    const at = (speed: number, seconds: number) => Array.from({ length: seconds + 1 }, (_, t) => ({ t, metres: speed * t }));
    expect(failsSustained(at(6.0, 60), 2000)).toBe(false);
    expect(failsSustained(at(6.5, 60), 2000)).toBe(true);
    expect(failsSustained(at(6.5, 8), 2000)).toBe(false);
    // A finishing burst of 10 strokes at 1:15 after a 6:00 pace does not fail.
    const burst = [...at(5.55, 50), ...Array.from({ length: 10 }, (_, i) => ({ t: 51 + i, metres: 5.55 * 50 + 6.67 * (i + 1) }))];
    expect(failsSustained(burst, 2000)).toBe(false);
  });

  it('law: a crew never faster than the limit is never flagged', () => {
    fc.assert(
      fc.property(fc.constantFrom(100, 500, 1000, 2000, 5000, 6000, 10000), fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 80 }), (d, fs) => {
        const lim = sustainedLimitMps(d);
        let m = 0;
        const h = [{ t: 0, metres: 0 }];
        fs.forEach((f, i) => {
          m += f * lim;
          h.push({ t: i + 1, metres: m });
        });
        expect(failsSustained(h, d)).toBe(false);
      }),
    );
  });
});

describe('#1398 (RR-01) FR7 standings with DNS and DNF', () => {
  it('places finishers, then racing crews, then DNF, DNS and excluded without positions', () => {
    const out = standings(
      [
        { id: 'x', metres: 300, finishSeconds: null, excluded: true },
        { id: 's', metres: 0, finishSeconds: null, outcome: 'dns' },
        { id: 'f', metres: 400, finishSeconds: null, outcome: 'dnf' },
        { id: 'r', metres: 900, finishSeconds: null },
        { id: 'w', metres: 2000, finishSeconds: 400 },
      ],
      420,
    );
    expect(out.map((o) => [o.id, o.position])).toEqual([
      ['w', 1],
      ['r', 2],
      ['f', null],
      ['s', null],
      ['x', null],
    ]);
  });

  it('law: positions are 1..k for exactly the crews still in the race', () => {
    const crew = fc.record({
      metres: fc.nat(3000),
      finishSeconds: fc.option(fc.double({ min: 1, max: 900, noNaN: true }), { nil: null }),
      outcome: fc.constantFrom<'dns' | 'dnf' | null>(null, 'dns', 'dnf'),
      excluded: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(crew, { maxLength: 12 }), (cs) => {
        const out = standings(cs.map((c, i) => ({ id: String(i), ...c })), 100);
        const inRace = cs.filter((c) => !c.excluded && !c.outcome).length;
        expect(out).toHaveLength(cs.length);
        expect(out.slice(0, inRace).map((o) => o.position)).toEqual(Array.from({ length: inRace }, (_, i) => i + 1));
        expect(out.slice(inRace).every((o) => o.position === null)).toBe(true);
      }),
    );
  });

  it('law: the time limit is at least 10 minutes and allows 2.5 m/s three times over', () => {
    fc.assert(
      fc.property(fc.integer({ min: 100, max: 42195 }), (d) => {
        const ms = raceTimeLimitMs(d);
        expect(ms).toBeGreaterThanOrEqual(600_000);
        expect(ms).toBeGreaterThanOrEqual((3 * d * 1000) / 2.5 - 1e-6);
      }),
    );
  });
});

describe('#1405 (RR-08) head-race order on time, not metres', () => {
  it('Scenario: faster crew starts second — placed first on time at the 250 m mark', () => {
    // B started first; A 10 s later. A reached 250 m in 50 s of its own time, B in 62 s.
    const out = standings(
      [
        { id: 'B', metres: 330, finishSeconds: null, startOffsetSeconds: 0, elapsedSeconds: 80, marks: [62] },
        { id: 'A', metres: 360, finishSeconds: null, startOffsetSeconds: 10, elapsedSeconds: 70, marks: [50] },
      ],
      80,
      { head: true, distanceM: 2000 },
    );
    expect(out.map((s) => [s.id, s.position])).toEqual([['A', 1], ['B', 2]]);
    expect(out[1]!.gapSeconds).toBeCloseTo(12, 6);
    expect(out[1]!.gapAtM).toBe(250);
  });

  it('FR1 — the furthest mark every crew has passed decides, not the leader’s own', () => {
    const out = standings(
      [
        { id: 'A', metres: 800, finishSeconds: null, elapsedSeconds: 160, marks: [50, 100, 150] },
        { id: 'B', metres: 520, finishSeconds: null, elapsedSeconds: 140, marks: [55, 112] },
      ],
      160,
      { head: true, distanceM: 2000 },
    );
    expect(out.map((s) => s.id)).toEqual(['A', 'B']);
    expect(out[1]!.gapAtM).toBe(500);
    expect(out[1]!.gapSeconds).toBeCloseTo(12, 6);
  });

  it('FR2 — before the first common mark, by average speed since each crew’s own start; crews not yet off go last', () => {
    const out = standings(
      [
        { id: 'slow', metres: 120, finishSeconds: null, elapsedSeconds: 30, marks: [] },
        { id: 'fast', metres: 100, finishSeconds: null, elapsedSeconds: 20, marks: [] },
        { id: 'waiting', metres: 0, finishSeconds: null, elapsedSeconds: null, marks: [] },
      ],
      30,
      { head: true, distanceM: 2000 },
    );
    expect(out.map((s) => s.id)).toEqual(['fast', 'slow', 'waiting']);
    expect(out[1]!.gapAtM ?? null).toBeNull();
  });

  it('law — constant paces: the order at the last common mark is the finishing order', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 3, max: 6, noNaN: true }), { minLength: 2, maxLength: 6 }), fc.integer({ min: 300, max: 1900 }), (speeds, rowed) => {
        const crews = speeds.map((v, i) => {
          const elapsed = rowed / Math.max(...speeds);
          const metres = v * elapsed;
          const marks = Array.from({ length: Math.floor(metres / HEAD_MARK_INTERVAL_M) }, (_, k) => ((k + 1) * HEAD_MARK_INTERVAL_M) / v);
          return { id: String(i), metres, finishSeconds: null, elapsedSeconds: elapsed, startOffsetSeconds: i * 10, marks };
        });
        const live = standings(crews, null, { head: true, distanceM: 2000 }).map((s) => s.id);
        const finish = standings(speeds.map((v, i) => ({ id: String(i), metres: 2000, finishSeconds: 2000 / v })), null).map((s) => s.id);
        const distinct = new Set(speeds.map((v) => v.toFixed(6))).size === speeds.length;
        if (distinct) expect(live).toEqual(finish);
      }),
    );
  });

  it('FR4 — a regatta still orders by metres', () => {
    const out = standings(
      [
        { id: 'a', metres: 300, finishSeconds: null, marks: [70] },
        { id: 'b', metres: 320, finishSeconds: null, marks: [60] },
      ],
      70,
    );
    expect(out.map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('FR5 — gaps never count metres rowed past the line', () => {
    const out = standings(
      [
        { id: 'done', metres: 2040, finishSeconds: 400, marks: [] },
        { id: 'out', metres: 1900, finishSeconds: null, marks: [] },
      ],
      410,
      { distanceM: 2000 },
    );
    expect(out[1]!.gapMetres).toBe(100);
    expect(out[1]!.gapSeconds).toBeCloseTo(20, 6);
  });

  it('markCrossings — interpolates each 250 m mark between two readings, short of the line', () => {
    expect(markCrossings({ t: 40, metres: 200 }, { t: 60, metres: 300 }, 2000, 0)).toEqual([50]);
    expect(markCrossings({ t: 0, metres: 0 }, { t: 100, metres: 600 }, 2000, 0).map((t) => Math.round(t * 1000) / 1000)).toEqual([41.667, 83.333]);
    expect(markCrossings({ t: 40, metres: 200 }, { t: 60, metres: 300 }, 2000, 1)).toEqual([]);
    expect(markCrossings({ t: 100, metres: 1900 }, { t: 130, metres: 2050 }, 2000, 7)).toEqual([]);
    // The first reading: from the crew's own start (0 m at 0 s).
    expect(markCrossings(null, { t: 60, metres: 260 }, 2000, 0)[0]).toBeCloseTo((250 / 260) * 60, 9);
  });
});


describe('averageSpeed (#1408 RR-11 FR1)', () => {
  it('holds a constant speed exactly, is never negative, and ignores a sample out of order', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.5, max: 8, noNaN: true }),
        fc.array(fc.double({ min: 0.2, max: 3, noNaN: true }), { minLength: 1, maxLength: 30 }),
        (v, gaps) => {
          let t = 0;
          let last = { t: 0, metres: 0 };
          let speed = 0;
          for (const g of gaps) {
            t += g;
            const s = { t, metres: v * t };
            speed = averageSpeed(speed, last, s);
            last = s;
          }
          return Math.abs(speed - v) < 1e-6;
        },
      ),
    );
    fc.assert(
      fc.property(fc.double({ min: 0, max: 10, noNaN: true }), fc.double({ min: -100, max: 100, noNaN: true }), (prev, m) =>
        averageSpeed(prev, { t: 5, metres: 50 }, { t: 6, metres: m }) >= 0,
      ),
    );
    expect(averageSpeed(3, { t: 5, metres: 10 }, { t: 5, metres: 20 })).toBe(3);
    expect(averageSpeed(3, null, { t: 1, metres: 4 })).toBe(0);
  });
});

describe('#1410 (RR-13) FR4 — the finish', () => {
  it('the boat eases to a stop 50 m past the line: monotone, continuous, bounded', () => {
    fc.assert(
      fc.property(fc.double({ min: 100, max: 10_000, noNaN: true }), fc.double({ min: 0, max: 20_000, noNaN: true }), fc.double({ min: 0, max: 500, noNaN: true }), (d, a, step) => {
        const x = windDownMetres(a, d);
        const y = windDownMetres(a + step, d);
        return y >= x - 1e-9 && x <= d + WIND_DOWN_M + 1e-9 && (a > d || x === a);
      }),
    );
    expect(windDownMetres(2000, 2000)).toBe(2000);
    expect(windDownMetres(2000.001, 2000)).toBeCloseTo(2000.001, 3);
    expect(windDownMetres(1_000_000, 2000)).toBeCloseTo(2050, 6);
  });

  it('names the place, the time in tenths and the gap: "2nd, 7:41.3, +4.2 s"', () => {
    expect(raceFinishText({ place: 2, finishSeconds: 461.3, gapSeconds: 4.2 })).toBe('2nd, 7:41.3, +4.2 s');
    expect(raceFinishText({ place: 1, finishSeconds: 457.1, gapSeconds: 0 })).toBe('1st, 7:37.1');
    expect(raceFinishText({ place: null, finishSeconds: 65, gapSeconds: null })).toBe('1:05.0');
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
    expect(formatRaceTime(59.96)).toBe('1:00.0');
  });
});

describe('#1411 (RR-14) a start that cannot be anticipated, and a standing start', () => {
  it('FR3 — the interval to "Go" is always 2.0–4.0 s, whatever the draw', () => {
    fc.assert(
      fc.property(fc.double({ noNaN: false }), (u) => {
        const ms = goIntervalMs(u);
        return ms >= GO_INTERVAL_MIN_MS && ms <= GO_INTERVAL_MAX_MS;
      }),
    );
    expect(goIntervalMs(0)).toBe(GO_INTERVAL_MIN_MS);
    expect(goIntervalMs(0.5)).toBe(3000);
    expect(clampGoInterval(1)).toBe(GO_INTERVAL_MIN_MS);
    expect(clampGoInterval(Number.NaN)).toBe(ATTENTION_LEAD_MS);
  });

  it('FR5 — the standing-start law: ½ · 4 m/s² · t² + 1 m; more is a flying start', () => {
    expect(standingStartMaxMetres(1)).toBe(3);
    expect(isFlyingStart(1, 6)).toBe(true);
    expect(isFlyingStart(1, 3)).toBe(false);
    fc.assert(
      fc.property(fc.double({ min: 0, max: 60, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (t, k) =>
        // Never a flying start at or under the law; always one past it.
        !isFlyingStart(t, k * standingStartMaxMetres(t)) && isFlyingStart(t, standingStartMaxMetres(t) + 0.01),
      ),
    );
  });

  it('FR3 — "Attention" from the room\'s time when given, else 3 s before "Go"', () => {
    expect(startPhase(10_000, 6_500, 6_000)).toBe('attention');
    expect(startPhase(10_000, 6_500)).toBe('waiting');
    expect(startPhase(10_000, 10_000, 6_000)).toBe('go');
  });
});

describe('#1413 (RR-16) FR2 — the live order on adjusted time', () => {
  const G2000 = 2 * 27.42;
  const race = (elapsed: number) =>
    standings(
      [
        { id: 'A', metres: 1150, finishSeconds: null, creditSeconds: 0 },
        { id: 'G', metres: 1000, finishSeconds: null, creditSeconds: G2000 },
      ],
      elapsed,
      { distanceM: 2000, handicapped: true },
    );

  it('Scenario: category G 150 m behind at 1000 m leads when 150 m is worth less than the 27.4 s credited', () => {
    expect(creditSoFar(G2000, 1000, 2000)).toBeCloseTo(27.42, 9);
    // 1150 m in 200 s: 150 m is 26.1 s, less than 27.4 s.
    const fast = race(200);
    expect(fast.map((x) => x.id)).toEqual(['G', 'A']);
    expect(fast[1]!.gapSeconds).toBeCloseTo(27.42 - 150 / (1150 / 200), 6);
    expect(fast[1]!.gapMetres).toBe(-150); // ahead on the water
    // 1150 m in 240 s: 150 m is 31.3 s, more than 27.4 s.
    expect(race(240).map((x) => x.id)).toEqual(['A', 'G']);
  });

  it('without handicaps the order is raw metres', () => {
    const raw = standings([{ id: 'A', metres: 1150, finishSeconds: null, creditSeconds: 0 }, { id: 'G', metres: 1000, finishSeconds: null, creditSeconds: G2000 }], 200, { distanceM: 2000 });
    expect(raw.map((x) => x.id)).toEqual(['A', 'G']);
  });

  it('law: credit grows with distance rowed and is the whole allowance at the line', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 300, noNaN: true }), fc.double({ min: 0, max: 2000, noNaN: true }), fc.double({ min: 0, max: 2000, noNaN: true }), (a, m1, m2) => {
        const [lo, hi] = m1 <= m2 ? [m1, m2] : [m2, m1];
        expect(creditSoFar(a, lo, 2000)).toBeLessThanOrEqual(creditSoFar(a, hi, 2000) + 1e-9);
        expect(creditSoFar(a, 2000, 2000)).toBeCloseTo(a, 9);
      }),
    );
  });
});

