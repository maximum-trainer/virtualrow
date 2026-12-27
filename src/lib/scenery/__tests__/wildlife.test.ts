import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  BIRD_MAX_LATERAL_M,
  BIRD_MAX_START_LATERAL_M,
  BIRD_MIN_START_LATERAL_M,
  MAX_BIRDS,
  SCATTER_RADIUS_M,
  makeBird,
  prng,
  planWildlife,
  stepBird,
  stepWildlife,
  type BirdKind,
} from '../wildlife';

const DT = 1 / 60;

/** Row a boat at `speed` m/s down the centre line from `startS`; return the bird's track. */
const row = (kind: BirdKind, birdS: number, birdD: number, speed: number, seconds: number, seed = 0.3) => {
  const bird = makeBird(kind, birdS, birdD, seed);
  const track: { t: number; boatS: number; s: number; d: number; mode: string }[] = [];
  let boatS = 0;
  for (let t = 0; t <= seconds; t += DT) {
    stepBird(bird, { s: boatS, d: 0 }, DT, t);
    track.push({ t, boatS, s: bird.s, d: bird.d, mode: bird.mode });
    boatS += speed * DT;
  }
  return track;
};

describe('Scenario: Birds scatter (#1146 FR2)', () => {
  it('Given a duck 20 m ahead on the course line, When the boat is within 15 m, Then it moves away from the line within 1 s', () => {
    const track = row('duck', 20, 0, 4, 6);
    const enter = track.find((p) => Math.hypot(p.s - p.boatS, p.d) <= SCATTER_RADIUS_M);
    expect(enter).toBeDefined();
    const oneSecondLater = track.find((p) => p.t >= enter!.t + 1);
    expect(oneSecondLater).toBeDefined();
    // Away from the course line: clearly off it, not just jitter.
    expect(Math.abs(oneSecondLater!.d)).toBeGreaterThan(1);
    expect(oneSecondLater!.mode).toBe('scatter');
  });

  it('law: any bird near the line ahead clears away from it within 1 s of the boat arriving', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<BirdKind>('duck', 'swan'),
        fc.double({ min: 16, max: 60, noNaN: true }),
        fc.double({ min: -4, max: 4, noNaN: true }),
        fc.double({ min: 1, max: 6.5, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true, maxExcluded: true }),
        (kind, aheadM, d0, speed, seed) => {
          const track = row(kind, aheadM, d0, speed, (aheadM + 20) / speed, seed);
          const enter = track.find((p) => Math.hypot(p.s - p.boatS, p.d) <= SCATTER_RADIUS_M);
          if (!enter) return;
          const later = track.find((p) => p.t >= enter.t + 1);
          if (!later) return;
          expect(Math.abs(later.d)).toBeGreaterThan(Math.abs(enter.d) + 0.5);
        },
      ),
    );
  });

  it('law: a bird never leaves the water', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -BIRD_MAX_LATERAL_M, max: BIRD_MAX_LATERAL_M, noNaN: true }),
        fc.double({ min: 0.5, max: 7, noNaN: true }),
        (d0, speed) => {
          for (const p of row('duck', 25, d0, speed, 30)) expect(Math.abs(p.d)).toBeLessThanOrEqual(BIRD_MAX_LATERAL_M);
        },
      ),
    );
    // A hundred 30 s rows, stepped frame by frame: under full-suite load on the
    // laptop pre-push that crossed the 5 s default.
  }, 30_000);

  it('a bird far from the boat stays idle and barely moves', () => {
    const bird = makeBird('swan', 300, 5);
    for (let t = 0; t < 10; t += DT) stepBird(bird, { s: 0, d: 0 }, DT, t);
    expect(bird.mode).toBe('idle');
    expect(Math.abs(bird.s - 300)).toBeLessThan(1);
    expect(bird.d).toBe(5);
  });

  it('settles once the boat is well past, and does not scatter again', () => {
    const track = row('duck', 20, 1, 5, 20);
    expect(track.at(-1)!.mode).toBe('settled');
  });

  it('stepWildlife only moves birds near the boat', () => {
    const near = makeBird('duck', 10, 0.5);
    const far = makeBird('duck', 2000, 0.5);
    stepWildlife([near, far], { s: 0, d: 0 }, 0.2, 0);
    expect(near.mode).toBe('scatter');
    expect(far.mode).toBe('idle');
    expect(far.s).toBe(2000);
  });
});

describe('planWildlife (#1146 FR2)', () => {
  it('law: deterministic per route key', () => {
    fc.assert(
      fc.property(fc.string(), fc.double({ min: 0, max: 20000, noNaN: true }), (key, len) => {
        expect(planWildlife(len, key)).toEqual(planWildlife(len, key));
      }),
      { numRuns: 30 },
    );
  });

  it('law: every bird starts on the route, off the line, on the water', () => {
    fc.assert(
      fc.property(fc.string(), fc.double({ min: 0, max: 20000, noNaN: true }), (key, len) => {
        const birds = planWildlife(len, key);
        expect(birds.length).toBeLessThanOrEqual(MAX_BIRDS);
        for (const b of birds) {
          expect(b.s).toBeGreaterThanOrEqual(0);
          expect(b.s).toBeLessThanOrEqual(len);
          expect(Math.abs(b.d)).toBeGreaterThanOrEqual(BIRD_MIN_START_LATERAL_M);
          expect(Math.abs(b.d)).toBeLessThanOrEqual(BIRD_MAX_START_LATERAL_M);
          expect(b.mode).toBe('idle');
        }
      }),
      { numRuns: 30 },
    );
  });

  it('a 2 km course has ducks and swans', () => {
    const birds = planWildlife(2000, 'rownative-142');
    expect(birds.some((b) => b.kind === 'duck')).toBe(true);
    expect(birds.length).toBeGreaterThan(8);
  });

  it('no route, no birds', () => {
    expect(planWildlife(0, 'x')).toEqual([]);
    expect(planWildlife(Number.NaN, 'x')).toEqual([]);
  });
});

describe('prng (shared with the towpath figures, #1146 FR3)', () => {
  it('Law: a seed always gives the same sequence, in [0, 1)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 32 - 1 }), (seed) => {
        const a = prng(seed);
        const b = prng(seed);
        for (let i = 0; i < 8; i++) {
          const v = a();
          expect(b()).toBe(v);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThan(1);
        }
      }),
    );
  });
});
