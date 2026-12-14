// #1408 (RR-11) — opponents glide between room states instead of jumping.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addSample,
  createRemoteSmoother,
  createRemoteTrack,
  INTERP_DELAY_MS,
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
            gapMs: fc.integer({ min: 1, max: 2500 }),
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
});
