/**
 * #1408 (RR-11) — draw remote boats from a short sample history instead of
 * jumping to each new state.
 *
 * Pure, GPU-free, framework-free (inside the StrykerJS plan-layer scope).
 * Each remote rower keeps its last few samples, stamped on the local clock
 * (a race converts the room's server time with the connection's clock
 * offset, so two clients draw the same gap — FR4). The boat is drawn
 * `INTERP_DELAY_MS` in the past, between the two samples either side of that
 * time (FR2); past the newest sample it is extrapolated at the sample's speed
 * for at most `maxExtrapolationMs` (1.5 s, RR-03).
 *
 * The drawn boat follows that target at the samples' speed and corrects any
 * position error (FR3): a large one is blended out over `BLEND_MS`, a small
 * one (under `SMALL_ERROR_M`) at no more than `SMALL_CORRECTION_MPS`, so
 * timing noise does not show as speed noise. The drawn boat never moves
 * backwards and never jumps more than `MAX_STEP_M` in a frame; after a long
 * gap between frames (a hidden tab) it goes straight to the target.
 *
 * Laws (property tests in `remoteTrack.property.test.ts`): monotone, bounded
 * per-frame step, bounded error under jittered sample times.
 */

import type { RemoteRower } from '../../adapters/presenceService';

export const INTERP_DELAY_MS = 300;
export const MAX_EXTRAPOLATION_MS = 1500;
export const BLEND_MS = 500;
export const MAX_STEP_M = 0.3;
export const SMALL_ERROR_M = 1;
export const SMALL_CORRECTION_MPS = 0.15;
/** A gap between frames longer than this is not a frame: go straight to the target. */
export const FRAME_GAP_MS = 250;
const HISTORY = 8;

export interface TrackSample {
  /** Local-clock time the sample describes, ms. */
  readonly atMs: number;
  readonly metres: number;
  readonly speedMps: number;
}

export interface RemoteTrack {
  samples: TrackSample[];
  drawnM: number | null;
  drawnAtMs: number;
  drawnSpeedMps: number;
}

export const createRemoteTrack = (): RemoteTrack => ({ samples: [], drawnM: null, drawnAtMs: 0, drawnSpeedMps: 0 });

/** Add a sample; a repeat or an older one is ignored. Keeps the last few. */
export const addSample = (track: RemoteTrack, sample: TrackSample): void => {
  const last = track.samples[track.samples.length - 1];
  if (last && (sample.atMs < last.atMs || (sample.atMs === last.atMs && sample.metres === last.metres))) return;
  if (last && sample.atMs === last.atMs) track.samples[track.samples.length - 1] = sample;
  else track.samples.push(sample);
  if (track.samples.length > HISTORY) track.samples.splice(0, track.samples.length - HISTORY);
};

const nonNegative = (v: number): number => (v > 0 ? v : 0);

/** Where the samples put the boat at `renderMs`, and how fast it was going there. */
export const targetAt = (
  samples: readonly TrackSample[],
  renderMs: number,
  maxExtrapolationMs: number = MAX_EXTRAPOLATION_MS,
): { metres: number; speedMps: number } | null => {
  const first = samples[0];
  if (!first) return null;
  // Before the first sample the boat waits on it.
  if (renderMs <= first.atMs) return { metres: first.metres, speedMps: 0 };
  for (let i = 1; i < samples.length; i += 1) {
    const b = samples[i]!;
    if (renderMs > b.atMs) continue;
    const a = samples[i - 1]!;
    const span = b.atMs - a.atMs;
    const f = span > 0 ? (renderMs - a.atMs) / span : 1;
    return {
      metres: a.metres + (b.metres - a.metres) * f,
      speedMps: nonNegative(a.speedMps + (b.speedMps - a.speedMps) * f),
    };
  }
  const last = samples[samples.length - 1]!;
  const speed = nonNegative(last.speedMps);
  const ahead = Math.min(renderMs - last.atMs, Math.max(0, maxExtrapolationMs));
  return { metres: last.metres + (speed * ahead) / 1000, speedMps: ahead < renderMs - last.atMs ? 0 : speed };
};

/** Advance the drawn boat to `nowMs`. Returns its drawn metres and speed. */
export const stepTrack = (
  track: RemoteTrack,
  nowMs: number,
  maxExtrapolationMs: number = MAX_EXTRAPOLATION_MS,
): { distanceM: number; speedMps: number } | null => {
  const target = targetAt(track.samples, nowMs - INTERP_DELAY_MS, maxExtrapolationMs);
  if (!target) return null;
  const prev = track.drawnM;
  const dtMs = nowMs - track.drawnAtMs;
  if (prev === null || dtMs > FRAME_GAP_MS) {
    const next = prev === null ? target.metres : Math.max(prev, target.metres);
    track.drawnM = next;
    track.drawnAtMs = nowMs;
    track.drawnSpeedMps = target.speedMps;
    return { distanceM: next, speedMps: target.speedMps };
  }
  if (dtMs <= 0) return { distanceM: prev, speedMps: track.drawnSpeedMps };
  const dt = dtMs / 1000;
  const predicted = prev + target.speedMps * dt;
  const err = target.metres - predicted;
  const big = Math.abs(err) > SMALL_ERROR_M;
  const rate = big ? err / (BLEND_MS / 1000) : Math.sign(err) * Math.min(Math.abs(err) / (BLEND_MS / 1000), SMALL_CORRECTION_MPS);
  const wanted = predicted + rate * dt;
  const next = Math.min(prev + MAX_STEP_M, Math.max(prev, wanted));
  track.drawnM = next;
  track.drawnAtMs = nowMs;
  track.drawnSpeedMps = (next - prev) / dt;
  return { distanceM: next, speedMps: track.drawnSpeedMps };
};

/**
 * FR5 — one smoother for every remote rower, race crew or presence rower.
 * Feed it each frame's roster; it hands back the rowers at their drawn
 * metres (with no further dead-reckoning) and forgets rowers that left.
 */
export const createRemoteSmoother = () => {
  const tracks = new Map<string, RemoteTrack>();
  return {
    step(roster: readonly RemoteRower[], nowMs: number): RemoteRower[] {
      const seen = new Set<string>();
      const out = roster.map((r): RemoteRower => {
        seen.add(r.playerId);
        let track = tracks.get(r.playerId);
        if (!track) {
          track = createRemoteTrack();
          tracks.set(r.playerId, track);
        }
        addSample(track, { atMs: r.tReceived, metres: r.distanceM, speedMps: r.speedMps });
        const drawn = stepTrack(track, nowMs, r.maxExtrapolationMs ?? MAX_EXTRAPOLATION_MS);
        if (!drawn) return r;
        // The drawn boat is already where it should be: no further reckoning.
        return { ...r, distanceM: drawn.distanceM, speedMps: drawn.speedMps, maxExtrapolationMs: 0 };
      });
      for (const id of [...tracks.keys()]) if (!seen.has(id)) tracks.delete(id);
      return out;
    },
  };
};
