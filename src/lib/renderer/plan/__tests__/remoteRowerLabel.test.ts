// #438 FR5 / AC4 (maintainer 12-13: chips like the ghost labels) — each remote
// rower within ~200 m gets a name chip over the hull that fades out towards
// 200 m, is gone off-screen or behind the camera, and reads "Guest" for an
// anonymous rower.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import {
  REMOTE_CHIP_HEIGHT_PX,
  REMOTE_CHIP_MAX,
  REMOTE_LABEL_FADE_FROM_M,
  REMOTE_LABEL_MAX_GAP_M,
  layoutChips,
  remoteChipWidthPx,
  remoteRowerLabel,
} from '../remoteRowerLabel';

const W = 1280;
const H = 720;
const viewProj = mat4Multiply(
  mat4(),
  mat4Perspective(mat4(), (55 * Math.PI) / 180, W / H, 0.1, 2000),
  mat4LookAt(mat4(), vec3(0, 3, 8), vec3(0, 0, -20), vec3(0, 1, 0)),
);
const base = { playerId: 'p1', displayName: 'Ada', world: [7, 0, -25] as const, aheadMeters: 20, alpha: 1, viewProj, width: W, height: H };

describe('remoteRowerLabel (#438 FR5)', () => {
  it('places a full-strength chip over a near remote boat', () => {
    const l = remoteRowerLabel(base);
    expect(l).not.toBeNull();
    expect(l!.text).toBe('Ada  +20 m');
    expect(l!.name).toBe('Ada');
    expect(l!.id).toBe('p1');
    expect(l!.opacity).toBe(1);
    expect(l!.x).toBeGreaterThan(W / 2);
    expect(l!.y).toBeGreaterThan(0);
    expect(l!.y).toBeLessThan(H / 2);
  });

  it('an anonymous rower reads "Guest"', () => {
    expect(remoteRowerLabel({ ...base, displayName: '  ' })!.name).toBe('Guest');
  });

  it('fades between 120 m and 200 m and is gone past 200 m', () => {
    expect(REMOTE_LABEL_FADE_FROM_M).toBe(120);
    expect(REMOTE_LABEL_MAX_GAP_M).toBe(200);
    expect(remoteRowerLabel({ ...base, aheadMeters: -160 })!.opacity).toBeCloseTo(0.5, 5);
    expect(remoteRowerLabel({ ...base, aheadMeters: 201 })).toBeNull();
  });

  it('is gone behind the camera or off the canvas', () => {
    expect(remoteRowerLabel({ ...base, world: [0, 0, 30] })).toBeNull();
    expect(remoteRowerLabel({ ...base, world: [400, 0, -25] })).toBeNull();
  });

  it('follows a stale hull\'s fade', () => {
    expect(remoteRowerLabel({ ...base, alpha: 0.4 })!.opacity).toBeCloseTo(0.4, 5);
    expect(remoteRowerLabel({ ...base, alpha: 0 })).toBeNull();
  });

  it('law: opacity never rises as the gap grows', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 199, noNaN: true }), fc.double({ min: 0, max: 199, noNaN: true }), (a, b) => {
        const [near, far] = a <= b ? [a, b] : [b, a];
        const n = remoteRowerLabel({ ...base, aheadMeters: near });
        const f = remoteRowerLabel({ ...base, aheadMeters: far });
        expect((f?.opacity ?? 0) <= (n?.opacity ?? 0) + 1e-9).toBe(true);
      }),
    );
  });

  it('#1409 (RR-12) FR4 — carries a race colour for the border, and ignores anything else', () => {
    expect(remoteRowerLabel({ ...base, colour: '#D55E00' })!.colour).toBe('#D55E00');
    expect(remoteRowerLabel({ ...base, colour: 'red; background:url(x)' })!.colour).toBeUndefined();
    expect(remoteRowerLabel(base)!.colour).toBeUndefined();
  });

  it('#1419 (RR-21) Scenario: Named rower ahead — "Sam W  +35 m"; behind reads minus', () => {
    expect(remoteRowerLabel({ ...base, displayName: 'Sam W', aheadMeters: 35 })!.text).toBe('Sam W  +35 m');
    expect(remoteRowerLabel({ ...base, displayName: 'Sam W', aheadMeters: -120 })!.gap).toBe('-120 m');
  });
});

describe('layoutChips (#1419 RR-21 FR4)', () => {
  const chip = (id: string, x: number, y: number, distanceM: number, text = 'Rower  +10 m') => ({ id, x, y, distanceM, text });

  it('Scenario: Three boats abreast — their three chips do not overlap', () => {
    const out = layoutChips([chip('a', 640, 300, 12), chip('b', 650, 302, 10), chip('c', 660, 301, 14)]);
    expect(out.map((c) => c.id)).toEqual(['b', 'a', 'c']);
    expect(out[0]!.y).toBe(302);
    expect(out[1]!.y).toBe(300 - REMOTE_CHIP_HEIGHT_PX);
    expect(new Set(out.map((c) => c.y)).size).toBe(3);
  });

  // #1425 (RR-27) FR4 — a pinned rower's chip always makes the six.
  it('keeps a pinned chip first, however far', () => {
    const far = { ...chip('far', 5_000, 100, 900), pinned: true as const };
    const out = layoutChips([...Array.from({ length: 8 }, (_, i) => chip(`p${i}`, i * 300, 100, 10 + i)), far]);
    expect(out).toHaveLength(REMOTE_CHIP_MAX);
    expect(out[0]!.id).toBe('far');
  });

  it('keeps the nearest six', () => {
    const out = layoutChips(Array.from({ length: 9 }, (_, i) => chip(`p${i}`, i * 300, 100, 90 - i * 10)));
    expect(out).toHaveLength(REMOTE_CHIP_MAX);
    expect(out.map((c) => c.id)).toEqual(['p8', 'p7', 'p6', 'p5', 'p4', 'p3']);
  });

  it('law: no two chips overlap, and a chip only ever moves up', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            x: fc.double({ min: 0, max: 1280, noNaN: true }),
            y: fc.double({ min: 0, max: 720, noNaN: true }),
            d: fc.double({ min: 0, max: 200, noNaN: true }),
            n: fc.integer({ min: 1, max: 24 }),
          }),
          { maxLength: 12 },
        ),
        (rows) => {
          const input = rows.map((r, i) => chip(`p${i}`, r.x, r.y, r.d, 'x'.repeat(r.n)));
          const out = layoutChips(input);
          expect(out.length).toBe(Math.min(REMOTE_CHIP_MAX, input.length));
          for (const c of out) expect(c.y).toBeLessThanOrEqual(input.find((i) => i.id === c.id)!.y);
          for (let i = 0; i < out.length; i += 1)
            for (let j = i + 1; j < out.length; j += 1) {
              const a = out[i]!;
              const b = out[j]!;
              const clearX = Math.abs(a.x - b.x) * 2 >= remoteChipWidthPx(a.text) + remoteChipWidthPx(b.text);
              const clearY = Math.abs(a.y - b.y) >= REMOTE_CHIP_HEIGHT_PX;
              expect(clearX || clearY).toBe(true);
            }
        },
      ),
      { numRuns: 200 },
    );
  });
});


describe('pinned chip (#1425 RR-27 FR4)', () => {
  it('shows a pinned rower at any distance, at full strength', () => {
    expect(remoteRowerLabel({ ...base, aheadMeters: 1_200 })).toBeNull();
    const l = remoteRowerLabel({ ...base, aheadMeters: 1_200, pinned: true });
    expect(l).not.toBeNull();
    expect(l!.opacity).toBe(1);
    expect(l!.pinned).toBe(true);
    expect(l!.gap).toBe('+1200 m');
    expect(remoteRowerLabel(base)!.pinned).toBeUndefined();
  });
});
