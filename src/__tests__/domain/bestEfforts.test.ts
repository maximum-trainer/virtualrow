// #1144 FR1 — PBs for the standard pieces, including best efforts inside
// longer rows, from the 1 Hz sample stream.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  STANDARD_PIECES,
  bestEffortsOf,
  mergePersonalBests,
  type PersonalBest,
  type StreamPoint,
} from '../../lib/domain/bestEfforts';

/** A steady row: `metres` at `secondsPer500`, one point a second. */
const steady = (metres: number, secondsPer500: number, startT = 0, startD = 0): StreamPoint[] => {
  const speed = 500 / secondsPer500;
  const total = metres / speed;
  const pts: StreamPoint[] = [];
  for (let t = 0; t < total; t += 1) pts.push({ t: startT + t, distance: startD + t * speed });
  pts.push({ t: startT + total, distance: startD + metres });
  return pts;
};

/** Join stream pieces end to end (each piece starts where the last ended). */
const join = (...pieces: ((t: number, d: number) => StreamPoint[])[]): StreamPoint[] => {
  const out: StreamPoint[] = [];
  for (const make of pieces) {
    const last = out[out.length - 1] ?? { t: 0, distance: 0 };
    const next = make(last.t, last.distance);
    out.push(...(out.length ? next.slice(1) : next));
  }
  return out;
};

const piece = (id: string) => {
  const p = STANDARD_PIECES.find((s) => s.id === id);
  if (!p) throw new Error(id);
  return p;
};

describe('STANDARD_PIECES', () => {
  it('lists the ten standard pieces from the issue', () => {
    expect(STANDARD_PIECES.map((p) => p.id)).toEqual([
      '100m', '500m', '1k', '2k', '5k', '6k', '10k', 'half', '30min', '60min',
    ]);
    expect(piece('half')).toMatchObject({ kind: 'distance', amount: 21097.5 });
    expect(piece('30min')).toMatchObject({ kind: 'time', amount: 1800 });
  });
});

describe('bestEffortsOf', () => {
  it('finds the fastest 2000 m window inside a 5000 m row', () => {
    // 1500 m easy, a 2000 m piece at 1:47.5/500 (7:10.0), then 1500 m easy.
    const row = join(
      (t, d) => steady(1500, 125, t, d),
      (t, d) => steady(2000, 107.5, t, d),
      (t, d) => steady(1500, 125, t, d),
    );
    const efforts = bestEffortsOf(row);
    const twoK = efforts.find((e) => e.pieceId === '2k');
    expect(twoK?.seconds).toBeCloseTo(430, 1);
    expect(twoK?.metres).toBe(2000);
    expect(twoK?.startSeconds).toBeCloseTo(375, 1);
    // Pieces longer than the row are absent.
    expect(efforts.find((e) => e.pieceId === '6k')).toBeUndefined();
    expect(efforts.find((e) => e.pieceId === '5k')?.metres).toBe(5000);
  });

  it('finds the most metres in a time piece', () => {
    // 40 min: 10 min at 2:10, 30 min at 2:00, so the best 30 min is 7500 m.
    const row = join((t, d) => steady((600 * 500) / 130, 130, t, d), (t, d) => steady(7500, 120, t, d));
    const thirty = bestEffortsOf(row).find((e) => e.pieceId === '30min');
    expect(thirty?.seconds).toBe(1800);
    expect(thirty?.metres).toBeCloseTo(7500, 0);
    expect(bestEffortsOf(row).find((e) => e.pieceId === '60min')).toBeUndefined();
  });

  it('returns nothing for an empty or one-point stream', () => {
    expect(bestEffortsOf([])).toEqual([]);
    expect(bestEffortsOf([{ t: 0, distance: 0 }])).toEqual([]);
  });

  it('ignores points that go backwards in time or distance', () => {
    const row = steady(600, 120);
    const noisy = [...row.slice(0, 50), { t: 10, distance: 5 }, ...row.slice(50)];
    expect(bestEffortsOf(noisy).find((e) => e.pieceId === '500m')?.seconds).toBeCloseTo(120, 1);
  });

  it('law: a window is never faster than the fastest segment allows, and never slower than the whole row', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ dt: fc.integer({ min: 1, max: 5 }), dd: fc.double({ min: 0, max: 30, noNaN: true }) }), {
          minLength: 2,
          maxLength: 400,
        }),
        (steps) => {
          const pts: StreamPoint[] = [{ t: 0, distance: 0 }];
          for (const s of steps) {
            const last = pts[pts.length - 1]!;
            pts.push({ t: last.t + s.dt, distance: last.distance + s.dd });
          }
          const last = pts[pts.length - 1]!;
          let maxSpeed = 0;
          for (let i = 1; i < pts.length; i++) {
            maxSpeed = Math.max(maxSpeed, (pts[i]!.distance - pts[i - 1]!.distance) / (pts[i]!.t - pts[i - 1]!.t));
          }
          for (const e of bestEffortsOf(pts)) {
            const p = piece(e.pieceId);
            if (p.kind === 'distance') {
              expect(e.metres).toBe(p.amount);
              expect(e.seconds).toBeGreaterThanOrEqual(p.amount / maxSpeed - 1e-6);
              expect(e.seconds).toBeLessThanOrEqual(last.t + 1e-6);
            } else {
              expect(e.seconds).toBe(p.amount);
              expect(e.metres).toBeLessThanOrEqual(maxSpeed * p.amount + 1e-6);
              expect(e.metres).toBeGreaterThanOrEqual((last.distance * p.amount) / last.t - 1e-6);
            }
          }
        },
      ),
    );
  });
});

describe('mergePersonalBests', () => {
  const at = new Date('2026-12-12T10:00:00Z').getTime();

  it('records a 2k PB of 7:10.0 with the source session id over a 7:12.4 PB', () => {
    const previous: PersonalBest[] = [
      { pieceId: '2k', seconds: 432.4, metres: 2000, sessionId: 'old', achievedAt: at - 86_400_000, startSeconds: 0 },
    ];
    const efforts = [{ pieceId: '2k' as const, seconds: 430, metres: 2000, startSeconds: 187.5 }];
    const { bests, improved } = mergePersonalBests(previous, efforts, 'session-5k', at);
    expect(bests.find((b) => b.pieceId === '2k')).toEqual({
      pieceId: '2k',
      seconds: 430,
      metres: 2000,
      sessionId: 'session-5k',
      achievedAt: at,
      startSeconds: 187.5,
      previousSeconds: 432.4,
    });
    expect(improved.map((b) => b.pieceId)).toEqual(['2k']);
  });

  it('keeps an older, better PB and reports nothing', () => {
    const previous: PersonalBest[] = [
      { pieceId: '2k', seconds: 425, metres: 2000, sessionId: 'old', achievedAt: at - 1, startSeconds: 0 },
    ];
    const { bests, improved } = mergePersonalBests(previous, [{ pieceId: '2k', seconds: 430, metres: 2000, startSeconds: 0 }], 's', at);
    expect(bests).toEqual(previous);
    expect(improved).toEqual([]);
  });

  it('a first effort on a piece is a PB; a time piece improves on more metres', () => {
    const previous: PersonalBest[] = [
      { pieceId: '30min', seconds: 1800, metres: 7000, sessionId: 'old', achievedAt: at - 1, startSeconds: 0 },
    ];
    const { improved } = mergePersonalBests(
      previous,
      [
        { pieceId: '500m', seconds: 100, metres: 500, startSeconds: 0 },
        { pieceId: '30min', seconds: 1800, metres: 7400, startSeconds: 10 },
      ],
      's',
      at,
    );
    expect(improved.map((b) => [b.pieceId, b.previousSeconds ?? null, b.previousMetres ?? null])).toEqual([
      ['500m', null, null],
      ['30min', null, 7000],
    ]);
  });
});
