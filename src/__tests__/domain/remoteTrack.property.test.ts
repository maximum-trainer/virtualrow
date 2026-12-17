// #1408 (RR-11) — opponents glide between room states instead of jumping.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addSample,
  createRemoteSmoother,
  createRemoteTrack,
  INTERP_DELAY_MS,
  MAX_EXTRAPOLATION_MS,
  MAX_STEP_M,
  stepTrack,
  targetAt,
  type TrackSample,
} from '../../lib/renderer/plan/remoteTrack';
import type { RemoteRower } from '../../lib/adapters/presenceService';

const FRAME_MS = 1000 / 60;

/**
 * Row a constant-speed opponent: a sample each second, its stamp off by up to
 * `stampJitterMs`, reaching the client up to `deliveryJitterMs` late. Returns
 * the per-frame drawn metres, speeds and truth.
 */
const row = (opts: {
  speed: number;
  seconds: number;
  stampJitter: readonly number[];
  deliveryJitter: readonly number[];
  emaSpeed?: boolean;
}) => {
  const track = createRemoteTrack();
  const queue: { arriveMs: number; sample: TrackSample }[] = [];
  let emaV = opts.speed;
  let prev: { atMs: number; metres: number } | null = null;
  for (let i = 0; i <= opts.seconds; i += 1) {
    const trueMs = i * 1000;
    const atMs = trueMs + (opts.stampJitter[i % opts.stampJitter.length] ?? 0);
    const metres = (opts.speed * trueMs) / 1000;
    if (opts.emaSpeed && prev && atMs > prev.atMs) {
      const inst = ((metres - prev.metres) * 1000) / (atMs - prev.atMs);
      emaV += (1 - Math.exp(-(atMs - prev.atMs) / 3000)) * (inst - emaV);
    }
    prev = { atMs, metres };
    queue.push({ arriveMs: atMs + (opts.deliveryJitter[i % opts.deliveryJitter.length] ?? 0), sample: { atMs, metres, speedMps: emaV } });
  }
  queue.sort((a, b) => a.arriveMs - b.arriveMs);
  const frames: { metres: number; speed: number; truth: number }[] = [];
  let q = 0;
  for (let t = 0; t <= opts.seconds * 1000 - 1000; t += FRAME_MS) {
    while (q < queue.length && queue[q]!.arriveMs <= t) addSample(track, queue[q++]!.sample);
    const drawn = stepTrack(track, t);
    if (drawn) frames.push({ metres: drawn.distanceM, speed: drawn.speedMps, truth: (opts.speed * (t - INTERP_DELAY_MS)) / 1000 });
  }
  return frames;
};

describe('remoteTrack (#1408 RR-11)', () => {
  it('Scenario: steady opponent at 4.5 m/s, 1 Hz updates, 150 ms jitter — speed within 0.3, position within 1 m', () => {
    // The jitter is on delivery: the room stamps each sample on its own clock
    // (FR4), and the update reaches this client 0–150 ms late.
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 150 }), { minLength: 1, maxLength: 12 }), (delivery) => {
        const frames = row({ speed: 4.5, seconds: 40, stampJitter: [0], deliveryJitter: delivery, emaSpeed: true });
        return frames.slice(90).every((f) => Math.abs(f.speed - 4.5) <= 0.3 && Math.abs(f.metres - f.truth) <= 1);
      }),
      { numRuns: 60 },
    );
  });

  // Laptop run 15 Dec 2026: two tabs drawing ~8 frames a second each drew the
  // other boat 4-13 m behind. A fixed 0.3 m cap per frame is 2.4 m/s at 8 fps,
  // slower than a rower: the cap is a speed once frames are long.
  it('keeps up at 4.5 m/s when frames come only every 125 ms', () => {
    const track = createRemoteTrack();
    let worst = 0;
    for (let t = 0; t <= 30_000; t += 125) {
      if (t % 500 === 0) addSample(track, { atMs: t, metres: (4.5 * t) / 1000, speedMps: 4.5 });
      const d = stepTrack(track, t);
      if (d && t > 5_000) worst = Math.max(worst, Math.abs(d.distanceM - (4.5 * (t - INTERP_DELAY_MS)) / 1000));
    }
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('bounded error when the sample stamps themselves wobble ±75 ms (the room\'s 3 s speed average)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 150 }), { minLength: 1, maxLength: 12 }),
        fc.array(fc.integer({ min: -75, max: 75 }), { minLength: 1, maxLength: 12 }),
        (delivery, stamp) => {
          const frames = row({ speed: 4.5, seconds: 40, stampJitter: stamp, deliveryJitter: delivery, emaSpeed: true });
          return frames.slice(90).every((f) => Math.abs(f.speed - 4.5) <= 0.5 && Math.abs(f.metres - f.truth) <= 1);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('monotone and bounded per frame, whatever the samples say', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            gapMs: fc.integer({ min: 1, max: MAX_EXTRAPOLATION_MS }),
            metres: fc.double({ min: -50, max: 3000, noNaN: true }),
            speed: fc.double({ min: -5, max: 10, noNaN: true }),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        fc.integer({ min: 5, max: 40 }),
        (samples, frameMs) => {
          const track = createRemoteTrack();
          let at = 0;
          let last: number | null = null;
          let i = 0;
          for (let t = 0; t < 30_000; t += frameMs) {
            while (i < samples.length && at + samples[i]!.gapMs <= t) {
              at += samples[i]!.gapMs;
              addSample(track, { atMs: at, metres: samples[i]!.metres, speedMps: samples[i]!.speed });
              i += 1;
            }
            const d = stepTrack(track, t);
            if (!d) continue;
            if (last !== null && (d.distanceM < last || d.distanceM - last > MAX_STEP_M + 1e-9)) return false;
            last = d.distanceM;
          }
          return true;
        },
      ),
      { numRuns: 100 },
    );
  });

  // Laptop run 6, 15 Dec 2026 (#1424): a tab that joined while the other
  // drew no frames held the other boat on a 2.4 s old sample, then chased the
  // fresh one at the per-frame cap: 11 m behind, ~4 s to catch up.
  it('a boat silent past the reckoning cap is re-placed by its next sample, not chased', () => {
    const track = createRemoteTrack();
    addSample(track, { atMs: 0, metres: 18.7, speedMps: 4 });
    let drawn = 0;
    for (let t = 2400; t < 3900; t += 100) drawn = stepTrack(track, t)!.distanceM;
    expect(drawn).toBeLessThan(26); // held: 18.7 + 4 m/s x 1.5 s
    addSample(track, { atMs: 3900, metres: 34.3, speedMps: 4 });
    const t = 4000;
    const at = stepTrack(track, t)!.distanceM;
    // The render time sits inside the silence: drawn where the two samples put it.
    const want = 18.7 + ((34.3 - 18.7) * (t - INTERP_DELAY_MS)) / 3900;
    expect(Math.abs(at - want)).toBeLessThan(0.01);
    // and from there it tracks normally, within 1 m of the truth.
    addSample(track, { atMs: 4400, metres: 36.3, speedMps: 4 });
    for (let u = 4100; u <= 5000; u += 100) {
      const d = stepTrack(track, u)!.distanceM;
      expect(Math.abs(d - (34.3 + (4 * (u - INTERP_DELAY_MS - 3900)) / 1000))).toBeLessThan(1);
    }
  });

  it('after any silence it still moves only forward, and is bounded per frame while samples keep coming', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ gapMs: fc.integer({ min: 1, max: 6000 }), speed: fc.double({ min: 0, max: 7, noNaN: true }) }), {
          minLength: 2,
          maxLength: 20,
        }),
        fc.integer({ min: 5, max: 40 }),
        (gaps, frameMs) => {
          const track = createRemoteTrack();
          let at = 0;
          let metres = 0;
          let last: number | null = null;
          let i = 0;
          for (let t = 0; t < 60_000; t += frameMs) {
            let silent = false;
            while (i < gaps.length && at + gaps[i]!.gapMs <= t) {
              const g = gaps[i]!;
              at += g.gapMs;
              metres += (g.speed * g.gapMs) / 1000;
              silent ||= g.gapMs > MAX_EXTRAPOLATION_MS;
              addSample(track, { atMs: at, metres, speedMps: g.speed });
              i += 1;
            }
            const d = stepTrack(track, t);
            if (!d) continue;
            if (last !== null && d.distanceM < last - 1e-9) return false;
            // A jump only on the frame that takes a sample ending a silence.
            if (last !== null && !silent && d.distanceM - last > MAX_STEP_M + 1e-6) return false;
            last = d.distanceM;
          }
          return true;
        },
      ),
      { numRuns: 100 },
    );
  });

  it('interpolates between the samples either side and caps extrapolation at 1.5 s', () => {
    const s: TrackSample[] = [
      { atMs: 0, metres: 0, speedMps: 4 },
      { atMs: 1000, metres: 4, speedMps: 4 },
    ];
    expect(targetAt(s, 500)!.metres).toBeCloseTo(2, 9);
    expect(targetAt(s, 2000)!.metres).toBeCloseTo(8, 9);
    expect(targetAt(s, 9000)!.metres).toBeCloseTo(10, 9);
    expect(targetAt(s, 9000)!.speedMps).toBe(0);
    expect(targetAt(s, -5)!.metres).toBe(0);
    expect(targetAt([], 0)).toBeNull();
  });

  it('ignores a repeat or an older sample, and keeps a short history', () => {
    const track = createRemoteTrack();
    for (let i = 0; i < 20; i += 1) addSample(track, { atMs: i * 1000, metres: i, speedMps: 1 });
    addSample(track, { atMs: 19_000, metres: 19, speedMps: 1 });
    addSample(track, { atMs: 3000, metres: 3, speedMps: 1 });
    expect(track.samples).toHaveLength(8);
    expect(track.samples.at(-1)!.atMs).toBe(19_000);
  });

  it('FR5 — the smoother draws any remote rower, no further reckoning, and forgets those who left', () => {
    const smoother = createRemoteSmoother();
    const rower = (id: string, distanceM: number, tReceived: number): RemoteRower => ({
      playerId: id,
      displayName: id,
      routeId: 'r',
      distanceM,
      speedMps: 4,
      tClient: tReceived,
      tReceived,
    });
    smoother.step([rower('a', 0, 0)], 0);
    const out = smoother.step([rower('a', 4, 1000)], 1000);
    expect(out[0]!.maxExtrapolationMs).toBe(0);
    expect(out[0]!.distanceM).toBeGreaterThan(0);
    expect(out[0]!.distanceM).toBeLessThan(4);
    expect(smoother.step([], 1016)).toEqual([]);
    // A rower seen again starts fresh at its target.
    expect(smoother.step([rower('a', 100, 2000)], 2000)[0]!.distanceM).toBe(100);
  });

  describe('#1418 (RR-20) route position and direction', () => {
    it('FR7: moves only the way its newest sample says, bounded per frame, and stays on the route', () => {
      fc.assert(
        fc.property(
          fc.array(
            fc.record({
              gapMs: fc.integer({ min: 1, max: MAX_EXTRAPOLATION_MS }),
              metres: fc.double({ min: -50, max: 3000, noNaN: true }),
              speed: fc.double({ min: -5, max: 10, noNaN: true }),
              dir: fc.constantFrom<1 | -1>(1, -1),
            }),
            { minLength: 1, maxLength: 20 },
          ),
          fc.integer({ min: 5, max: 40 }),
          fc.double({ min: 100, max: 3000, noNaN: true }),
          (samples, frameMs, lengthM) => {
            const track = createRemoteTrack();
            let at = 0;
            let last: number | null = null;
            let i = 0;
            for (let t = 0; t < 30_000; t += frameMs) {
              while (i < samples.length && at + samples[i]!.gapMs <= t) {
                at += samples[i]!.gapMs;
                const s = samples[i]!;
                addSample(track, { atMs: at, metres: s.metres, speedMps: s.speed, dir: s.dir });
                i += 1;
              }
              const d = stepTrack(track, t, undefined, lengthM);
              if (!d) continue;
              if (d.distanceM < 0 || d.distanceM > lengthM) return false;
              if (d.speedMps < 0) return false;
              if (last !== null) {
                const moved = (d.distanceM - last) * d.dir;
                if (moved < -1e-9 || Math.abs(d.distanceM - last) > MAX_STEP_M + 1e-9) return false;
              }
              last = d.distanceM;
            }
            return true;
          },
        ),
        { numRuns: 100 },
      );
    });

    it('a boat coming down the route is reckoned toward its start', () => {
      const s: TrackSample[] = [
        { atMs: 0, metres: 4_704, speedMps: 4, dir: -1 },
        { atMs: 1000, metres: 4_700, speedMps: 4, dir: -1 },
      ];
      expect(targetAt(s, 2000)!.metres).toBeCloseTo(4_696, 9);
      expect(targetAt(s, 2000)!.speedMps).toBeCloseTo(-4, 9);
    });

    it('FR4: a boat turning in a basin waits at the route end until its dir flips', () => {
      const track = createRemoteTrack();
      addSample(track, { atMs: 0, metres: 4_990, speedMps: 4, dir: 1 });
      addSample(track, { atMs: 1000, metres: 4_994, speedMps: 4, dir: 1 });
      // Past the end the boat would be reckoned on to 5,000.4 m; it is held at 5,000.
      expect(stepTrack(track, 3_000, undefined, 5_000)).toMatchObject({ distanceM: 5_000, speedMps: 0, dir: 1 });
      addSample(track, { atMs: 20_000, metres: 4_996, speedMps: 4, dir: -1 });
      const later = stepTrack(track, 30_000, undefined, 5_000)!;
      expect(later.dir).toBe(-1);
      expect(later.distanceM).toBeLessThan(5_000);
    });

    it('the smoother keeps each rower on the route and its direction', () => {
      const smoother = createRemoteSmoother();
      const r: RemoteRower = {
        playerId: 'a',
        displayName: 'a',
        routeId: 'r',
        distanceM: 10,
        speedMps: 5,
        dir: -1,
        tClient: 0,
        tReceived: 0,
      };
      const out = smoother.step([r], 10_000, 5_000);
      expect(out[0]).toMatchObject({ distanceM: 2.5, dir: -1 });
      expect(smoother.step([r], 20_000, 5_000)[0]!.distanceM).toBeGreaterThanOrEqual(0);
    });
  });
});

