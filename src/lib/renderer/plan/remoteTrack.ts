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
 * for at most `maxExtrapolationMs` (1.5 s, RR-03), then held while its speed
 * falls to 0 over the same again (#1421 RR-23 FR2, `glideAfter`).
 *
 * The drawn boat follows that target at the samples' speed and corrects any
 * position error (FR3): a large one is blended out over `BLEND_MS`, a small
 * one (under `SMALL_ERROR_M`) at no more than `SMALL_CORRECTION_MPS`, so
 * timing noise does not show as speed noise. The drawn boat moves only the
 * way its newest sample says it is going (#1418 RR-20 FR7: `dir` 1 up the
 * route, -1 down it), never jumps more than `maxStepM` in a frame, and
 * stays on the route when its length is known (FR3, FR4: a boat turning in a
 * basin waits at the route's end until its `dir` flips). After a long gap
 * between frames (a hidden tab) it goes straight to the target.
 *
 * Laws (property tests in `remoteTrack.property.test.ts`): moves only along
 * `dir`, bounded per-frame step, bounded error under jittered sample times,
 * stays within the route.
 */

import type { RemoteRower } from '../../adapters/presenceService';

export const INTERP_DELAY_MS = 300;
export const MAX_EXTRAPOLATION_MS = 1500;
export const BLEND_MS = 500;
export const MAX_STEP_M = 0.3;
/**
 * Past 40 ms frames the per-frame cap is a speed instead: a fixed 0.3 m is
 * 2.4 m/s at 8 fps, slower than a rower, and the boat fell metres behind
 * (laptop two-tab run, 15 Dec 2026). 7.5 m/s x 40 ms = `MAX_STEP_M`.
 */
export const MAX_STEP_MPS = 7.5;
export const maxStepM = (dtMs: number): number => Math.max(MAX_STEP_M, (MAX_STEP_MPS * dtMs) / 1000);
export const SMALL_ERROR_M = 1;
export const SMALL_CORRECTION_MPS = 0.15;
/** A gap between frames longer than this is not a frame: go straight to the target. */
export const FRAME_GAP_MS = 250;
const HISTORY = 8;

export interface TrackSample {
  /** Local-clock time the sample describes, ms. */
  readonly atMs: number;
  /** Route position, m. */
  readonly metres: number;
  /** Speed, m/s (a negative one reads as 0). */
  readonly speedMps: number;
  /** #1418 (RR-20) — the way the boat moves along the route; unset = 1. */
  readonly dir?: 1 | -1;
}

export interface RemoteTrack {
  samples: TrackSample[];
  drawnM: number | null;
  drawnAtMs: number;
  drawnSpeedMps: number;
  /**
   * How long the boat had been silent when its newest sample came, ms, until
   * a frame has used it: past the reckoning cap the boat was held still, so
   * that sample re-places it (`stepTrack`).
   */
  silenceMs: number;
}

export const createRemoteTrack = (): RemoteTrack => ({ samples: [], drawnM: null, drawnAtMs: 0, drawnSpeedMps: 0, silenceMs: 0 });

/** Add a sample; a repeat or an older one is ignored. Keeps the last few. */
export const addSample = (track: RemoteTrack, sample: TrackSample): void => {
  const last = track.samples[track.samples.length - 1];
  if (last && (sample.atMs < last.atMs || (sample.atMs === last.atMs && sample.metres === last.metres))) return;
  if (last && sample.atMs === last.atMs) track.samples[track.samples.length - 1] = sample;
  else {
    if (last) track.silenceMs = Math.max(track.silenceMs, sample.atMs - last.atMs);
    track.samples.push(sample);
  }
  if (track.samples.length > HISTORY) track.samples.splice(0, track.samples.length - HISTORY);
};

const nonNegative = (v: number): number => (v > 0 ? v : 0);
/** #1418 — a sample's velocity along the route: its speed, signed by its `dir`. */
const velocityOf = (s: TrackSample): number => nonNegative(s.speedMps) * (s.dir ?? 1);
const onRoute = (m: number, lengthM: number | undefined): number =>
  lengthM === undefined || !(lengthM > 0) ? m : m < 0 ? 0 : m > lengthM ? lengthM : m;

/**
 * Where the samples put the boat at `renderMs`, and its velocity there
 * (signed: negative while it moves down the route).
 */
export const targetAt = (
  samples: readonly TrackSample[],
  renderMs: number,
  maxExtrapolationMs: number = MAX_EXTRAPOLATION_MS,
  routeLengthM?: number,
): { metres: number; speedMps: number } | null => {
  const first = samples[0];
  if (!first) return null;
  // Before the first sample the boat waits on it.
  if (renderMs <= first.atMs) return { metres: onRoute(first.metres, routeLengthM), speedMps: 0 };
  for (let i = 1; i < samples.length; i += 1) {
    const b = samples[i]!;
    if (renderMs > b.atMs) continue;
    const a = samples[i - 1]!;
    const span = b.atMs - a.atMs;
    const f = span > 0 ? (renderMs - a.atMs) / span : 1;
    return {
      metres: onRoute(a.metres + (b.metres - a.metres) * f, routeLengthM),
      speedMps: velocityOf(a) + (velocityOf(b) - velocityOf(a)) * f,
    };
  }
  const last = samples[samples.length - 1]!;
  const velocity = velocityOf(last);
  const glide = glideAfter(velocity, renderMs - last.atMs, maxExtrapolationMs);
  const held = onRoute(last.metres + glide.metres, routeLengthM);
  // Held at the route's end (a basin turn, #1418 FR4), it is still.
  const atEnd =
    routeLengthM !== undefined && routeLengthM > 0 && ((velocity > 0 && held >= routeLengthM) || (velocity < 0 && held <= 0));
  return { metres: held, speedMps: atEnd ? 0 : glide.speedMps };
};

/**
 * #1421 (RR-23) FR2 / #1400 (RR-03) FR3 — where a boat is reckoned `aheadMs`
 * past its last sample at `velocity`: moving at that speed for `capMs`, then
 * held there while its speed falls evenly to 0 over the next `capMs` (so its
 * rower stops rowing a moment after the boat stops, not with a jolt). It is
 * never drawn more than velocity × cap past its last word, however long the
 * rower is silent. A cap of 0 means no reckoning: the boat stays put at the
 * speed it was given.
 */
export const glideAfter = (
  velocity: number,
  aheadMs: number,
  capMs: number = MAX_EXTRAPOLATION_MS,
): { metres: number; speedMps: number } => {
  const cap = Math.max(0, capMs);
  const ahead = Math.max(0, aheadMs);
  if (cap === 0) return { metres: 0, speedMps: velocity };
  if (ahead <= cap) return { metres: (velocity * ahead) / 1000, speedMps: velocity };
  return { metres: (velocity * cap) / 1000, speedMps: velocity * Math.max(0, 1 - (ahead - cap) / cap) };
};

/** #1418 FR7 — hold `wanted` to moves along `dir` from `prev`, at most `maxStep`. */
const alongDir = (prev: number, wanted: number, dir: 1 | -1, maxStep: number): number =>
  dir === 1 ? Math.min(prev + maxStep, Math.max(prev, wanted)) : Math.max(prev - maxStep, Math.min(prev, wanted));

/**
 * Advance the drawn boat to `nowMs`. Returns its drawn route position, its
 * speed (never negative) and the way it is moving.
 */
export const stepTrack = (
  track: RemoteTrack,
  nowMs: number,
  maxExtrapolationMs: number = MAX_EXTRAPOLATION_MS,
  routeLengthM?: number,
): { distanceM: number; speedMps: number; dir: 1 | -1 } | null => {
  const target = targetAt(track.samples, nowMs - INTERP_DELAY_MS, maxExtrapolationMs, routeLengthM);
  if (!target) return null;
  // #1418 FR7 — the newest sample says which way the boat may move.
  const dir = track.samples[track.samples.length - 1]?.dir ?? 1;
  const prev = track.drawnM === null ? null : onRoute(track.drawnM, routeLengthM);
  const dtMs = nowMs - track.drawnAtMs;
  // A boat silent for longer than it may be reckoned was held still, and its
  // next sample says where it really is: go there, as after a long frame gap,
  // instead of chasing it at the per-frame cap. A tab that joined while the
  // other drew no frames started from a sample seconds old and took ~4 s to
  // catch up (laptop run 6, 15 Dec 2026: drawn 11 m behind).
  const resync = maxExtrapolationMs > 0 && track.silenceMs > maxExtrapolationMs;
  if (prev === null || dtMs > FRAME_GAP_MS || resync) {
    track.silenceMs = 0;
    const next = prev === null ? target.metres : alongDir(prev, target.metres, dir, Number.POSITIVE_INFINITY);
    track.drawnM = next;
    track.drawnAtMs = nowMs;
    track.drawnSpeedMps = Math.abs(target.speedMps);
    return { distanceM: next, speedMps: track.drawnSpeedMps, dir };
  }
  if (dtMs <= 0) return { distanceM: prev, speedMps: track.drawnSpeedMps, dir };
  const dt = dtMs / 1000;
  const predicted = prev + target.speedMps * dt;
  const err = target.metres - predicted;
  const big = Math.abs(err) > SMALL_ERROR_M;
  const rate = big ? err / (BLEND_MS / 1000) : Math.sign(err) * Math.min(Math.abs(err) / (BLEND_MS / 1000), SMALL_CORRECTION_MPS);
  const wanted = predicted + rate * dt;
  const next = onRoute(alongDir(prev, wanted, dir, maxStepM(dtMs)), routeLengthM);
  track.drawnM = next;
  track.drawnAtMs = nowMs;
  // Held in place (a silent rower past the cap), it reports the samples'
  // slowing speed, so its rower eases off before it sits easy (#1421 FR2).
  track.drawnSpeedMps = next === prev ? Math.abs(target.speedMps) : Math.abs(next - prev) / dt;
  return { distanceM: next, speedMps: track.drawnSpeedMps, dir };
};

/**
 * FR5 — one smoother for every remote rower, race crew or presence rower.
 * Feed it each frame's roster; it hands back the rowers at their drawn
 * metres (with no further dead-reckoning) and forgets rowers that left.
 */
export const createRemoteSmoother = () => {
  const tracks = new Map<string, RemoteTrack>();
  return {
    /** `routeLengthM` keeps every boat on the route (#1418 FR3); omitted, no clamp. */
    step(roster: readonly RemoteRower[], nowMs: number, routeLengthM?: number): RemoteRower[] {
      const seen = new Set<string>();
      const out = roster.map((r): RemoteRower => {
        seen.add(r.playerId);
        let track = tracks.get(r.playerId);
        if (!track) {
          track = createRemoteTrack();
          tracks.set(r.playerId, track);
        }
        addSample(track, {
          atMs: r.tReceived,
          metres: r.distanceM,
          speedMps: r.speedMps,
          ...(r.dir === undefined ? {} : { dir: r.dir }),
        });
        const drawn = stepTrack(track, nowMs, r.maxExtrapolationMs ?? MAX_EXTRAPOLATION_MS, routeLengthM);
        if (!drawn) return r;
        // The drawn boat is already where it should be: no further reckoning.
        return { ...r, distanceM: drawn.distanceM, speedMps: drawn.speedMps, maxExtrapolationMs: 0 };
      });
      for (const id of [...tracks.keys()]) if (!seen.has(id)) tracks.delete(id);
      return out;
    },
  };
};
