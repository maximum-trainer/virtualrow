/**
 * #1143 (RV-24) — race formats: regatta lanes, a synchronised start, false
 * starts, interpolated finishes, live standings, head-race staggered starts
 * and the server's impossible-pace check. Pure: the Worker (server
 * authority, FR5) and the client both run these, so both agree.
 *
 * The maintainer's decisions (12-12): any route the host picks (2,000 m default),
 * signed-in rowers only, World Rowing masters handicaps picked per entry.
 */

export const RACE_DEFAULT_METRES = 2000;
export const MAX_LANES = 6;
/** A head race takes more crews than a six-lane regatta. */
export const MAX_HEAD_ENTRIES = 20;
/** FR3 — head-race crews start 10 s apart. */
export const HEAD_START_INTERVAL_S = 10;
/** "Attention" is called this long before "Go" when no interval was chosen (the default). */
export const ATTENTION_LEAD_MS = 3000;
/** #1411 (RR-14) FR3 — "Go to the start" lasts this long before "Attention". */
export const GO_TO_START_MS = 10_000;
/** #1411 FR3 — "Go" follows "Attention" after a server-chosen interval in this range. */
export const GO_INTERVAL_MIN_MS = 2000;
export const GO_INTERVAL_MAX_MS = 4000;
/** #1411 FR5 — the hardest a crew can accelerate from a standing start, m/s². */
export const STANDING_START_ACCEL = 4;
/** FR1 — rowing more than this between "Attention" and "Go" is a false start. */
export const FALSE_START_METRES = 1;
/** FR1 — two false starts exclude the crew. */
export const FALSE_STARTS_TO_EXCLUDE = 2;
/** Lane spacing on open water; it narrows to fit a narrow river. */
export const PREFERRED_LANE_SPACING_M = 8;
/** Water kept clear between the outer lanes and the bank. */
export const LANE_BANK_MARGIN_M = 3;
/** The narrowest spacing that still keeps two sculls (blade tip to tip ~ 3 m) apart. */
export const MIN_LANE_SPACING_M = 3.5;

/**
 * #1401 (RR-04) FR1 — the fastest instantaneous pace a reading may show:
 * 9.0 m/s, a 0:55.6 split. The PM5 pace is per stroke, so it peaks well above
 * any race average; this sits above every recorded erg sprint (the 100 m
 * record, 0:12.7, averages 7.9 m/s from a standing start). Only this check
 * and `backwards` drop a reading.
 */
export const PEAK_SPEED_MPS = 9.0;

/**
 * #1401 FR2 — Concept2 RowErg world bests (men, heavyweight, open), seconds,
 * by standard distance. Sources (checked 14 Dec 2026): 100 m 0:12.7 (Keith
 * Dauson, 2020) and 5,000 m 15:58.2 (Eskil Borgh, 2020) from Concept2's
 * world-record list; 500 m 1:09.8 (Phil Clapp; Concept2 blog "500 Meter
 * RowErg Record Broken"); 1,000 m 2:39.3 and 6,000 m 18:08.7 as tabled by
 * Ray Fair's age-graded RowErg records (fairmodel.econ.yale.edu); 2,000 m
 * 5:33.4 (Simon van Dorp, 2026; previously 5:35.8, Dunkley-Smith 2018). The
 * 10,000 m figure is not to hand: it is taken at the 30-minute record's pace
 * (9,577 m, Oliver Zeidler 2020), which a 10 km best cannot beat by much,
 * and the 5 % margin covers the rest.
 */
export const ERG_RECORD_SECONDS: Readonly<Record<number, number>> = {
  100: 12.7,
  500: 69.8,
  1000: 159.3,
  2000: 333.4,
  5000: 958.2,
  6000: 1088.7,
  10000: (10000 / 9577) * 1800,
};

/** Kept for #1143 callers: the 2,000 m best (as originally cited, 5:35.8). */
export const ERG_WORLD_RECORD_2K_S = 335.8;
/** #1401 FR2 — record pace plus this margin is the sustained limit. */
export const SUSTAINED_MARGIN = 1.05;
/** #1401 FR2 — the sustained limit is judged on the average over this window. */
export const SUSTAINED_WINDOW_S = 30;
/** Under this much history the average is too noisy to judge. */
export const SUSTAINED_MIN_SPAN_S = 10;

/** #1401 FR2 — record pace + 5 % at the standard distance nearest `distanceM`, m/s. */
export const sustainedLimitMps = (distanceM: number): number => {
  let best = 2000;
  for (const d of Object.keys(ERG_RECORD_SECONDS).map(Number)) {
    if (Math.abs(d - distanceM) < Math.abs(best - distanceM)) best = d;
  }
  return (best / (ERG_RECORD_SECONDS[best] ?? ERG_WORLD_RECORD_2K_S)) * SUSTAINED_MARGIN;
};

/** The 2,000 m sustained limit (about 6.3 m/s); the #1143 name for it. */
export const MAX_PLAUSIBLE_SPEED_MPS = sustainedLimitMps(2000);

/**
 * #1401 FR2 — the crew's average speed over the last SUSTAINED_WINDOW_S of
 * accepted readings is faster than record pace + 5 % for the race distance.
 * `history` is oldest first and ends with the newest reading.
 */
export const failsSustained = (history: readonly RaceSample[], distanceM: number): boolean => {
  const newest = history[history.length - 1];
  if (!newest) return false;
  let oldest: RaceSample | null = null;
  for (const h of history) {
    if (newest.t - h.t <= SUSTAINED_WINDOW_S) {
      oldest = h;
      break;
    }
  }
  if (!oldest) return false;
  const span = newest.t - oldest.t;
  if (span < SUSTAINED_MIN_SPAN_S) return false;
  return (newest.metres - oldest.metres) / span > sustainedLimitMps(distanceM);
};

// ---------------------------------------------------------------- lanes

/** A 32-bit FNV-1a hash of a string, for a reproducible draw seed. */
export const hashSeed = (text: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
};

const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * #1431 (RR-15b) FR3 — the draw order 1..n of any number of entrants (a head
 * race's start order). The same race id and the same entrants always draw
 * the same order, wherever it runs.
 */
export const drawOrder = (entrantIds: readonly string[], raceId: string): ReadonlyMap<string, number> => {
  const ids = [...new Set(entrantIds)].sort();
  const rand = mulberry32(hashSeed(raceId));
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  return new Map(ids.map((id, i) => [id, i + 1]));
};

/**
 * FR1 — draw lanes 1..n for up to six entrants, reproducibly. #1431 FR3 —
 * more than MAX_LANES is refused (null), never cut short: a seventh crew
 * races in a heat (`regatta.ts`), it is not dropped by the draw.
 */
export const drawLanes = (entrantIds: readonly string[], raceId: string): ReadonlyMap<string, number> | null =>
  new Set(entrantIds).size > MAX_LANES ? null : drawOrder(entrantIds, raceId);

/**
 * Sideways offsets (metres, lane 1 most negative) for `lanes` lanes on water
 * `waterWidthM` wide: 8 m apart on open water, squeezed to fit a narrow
 * river (maintainer 12-12: any route), never closer than MIN_LANE_SPACING_M.
 */
export const laneOffsets = (lanes: number, waterWidthM: number | null): number[] => {
  const n = Math.max(1, Math.min(MAX_LANES, Math.floor(lanes)));
  if (n === 1) return [0];
  const known = waterWidthM !== null && Number.isFinite(waterWidthM);
  const fit = known ? Math.max(0, waterWidthM - 2 * LANE_BANK_MARGIN_M) / (n - 1) : PREFERRED_LANE_SPACING_M;
  // #1404 (RR-07) FR5 — the bank wins over the minimum spacing: more crews
  // than `lanesThatFit` sit closer together, never on the bank. The lobby caps
  // a regatta at `lanesThatFit`, so that only happens on a narrowing reach.
  const spacing = Math.min(PREFERRED_LANE_SPACING_M, n <= lanesThatFit(waterWidthM) ? Math.max(MIN_LANE_SPACING_M, fit) : fit);
  return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * spacing);
};

/**
 * #1404 FR4 — how many lanes fit side by side on water this wide, at
 * MIN_LANE_SPACING_M with LANE_BANK_MARGIN_M clear of each bank. Unknown
 * width (no map data) is open water.
 */
export const lanesThatFit = (waterWidthM: number | null): number => {
  if (waterWidthM === null || !Number.isFinite(waterWidthM)) return MAX_LANES;
  const usable = waterWidthM - 2 * LANE_BANK_MARGIN_M;
  if (usable < MIN_LANE_SPACING_M) return 1;
  return Math.min(MAX_LANES, Math.floor(usable / MIN_LANE_SPACING_M + 1e-9) + 1);
};

/** Samples over the course for `courseWaterWidthM`. */
export const COURSE_WIDTH_SAMPLES = 64;

/**
 * #1404 FR3 — the water width the lanes are fitted to: over the race's own
 * stretch of the route (`courseFraction` of it from the start), the 10th
 * percentile of each bank's distance from the course line, so a long narrow
 * reach counts but a single bridge arch does not empty the river (the same
 * rule as the solo fleet, #728). Lanes are centred on the course line, so
 * the nearer bank counts on both sides. Null when the route has no edges.
 */
export const courseWaterWidthM = (
  edgesAt: ((progress: number) => { readonly left: number; readonly right: number }) | undefined,
  courseFraction: number,
  samples = COURSE_WIDTH_SAMPLES,
): number | null => {
  if (!edgesAt) return null;
  const span = Math.max(0, Math.min(1, courseFraction));
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i < samples; i++) {
    const e = edgesAt(((i + 0.5) / samples) * span);
    if (Number.isFinite(e.left)) left.push(e.left);
    if (Number.isFinite(e.right)) right.push(e.right);
  }
  if (left.length === 0 || right.length === 0) return null;
  const p10 = (xs: number[]): number => xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.1)] ?? 0;
  return 2 * Math.min(p10(left), p10(right));
};

// ---------------------------------------------------------------- clock

/** One clock probe: client send/receive times and the server's time, all ms. */
export interface ClockProbe {
  readonly sentMs: number;
  readonly serverMs: number;
  readonly receivedMs: number;
}

/**
 * Server time minus client time, from the probe with the shortest round
 * trip (the NTP rule: its midpoint is the tightest bound). The skew it
 * leaves is at most half that round trip.
 */
export const estimateClockOffset = (probes: readonly ClockProbe[]): { offsetMs: number; errorMs: number } | null => {
  let best: ClockProbe | null = null;
  for (const p of probes) {
    if (p.receivedMs < p.sentMs) continue;
    if (!best || p.receivedMs - p.sentMs < best.receivedMs - best.sentMs) best = p;
  }
  if (!best) return null;
  const rtt = best.receivedMs - best.sentMs;
  return { offsetMs: best.serverMs - (best.sentMs + rtt / 2), errorMs: rtt / 2 };
};

export type StartPhase = 'waiting' | 'attention' | 'go';

/**
 * Where the start sequence is at server time `serverNowMs`, for a "Go" at
 * `goAtServerMs`. #1411 FR3 — with `attentionAtServerMs` the "Attention"
 * starts there (the interval to "Go" varies); without it, ATTENTION_LEAD_MS
 * before "Go".
 */
export const startPhase = (goAtServerMs: number | null, serverNowMs: number, attentionAtServerMs?: number | null): StartPhase => {
  if (goAtServerMs === null) return 'waiting';
  if (serverNowMs >= goAtServerMs) return 'go';
  const attention = attentionAtServerMs ?? goAtServerMs - ATTENTION_LEAD_MS;
  return serverNowMs >= attention ? 'attention' : 'waiting';
};

/** #1524 (UX-16) FR2 — how long after "Go" the place caption stays away. */
export const CAPTION_QUIET_AFTER_GO_MS = 10_000;

/**
 * #1524 (UX-16) FR2 — the start is no time for a bridge's name: the place
 * caption keeps away during "Attention" and the first 10 s after "Go".
 */
export const startIsQuiet = (phase: StartPhase, goAtServerMs: number | null, serverNowMs: number): boolean => {
  if (phase === 'attention') return true;
  if (phase !== 'go' || goAtServerMs === null) return false;
  const since = serverNowMs - goAtServerMs;
  return since >= 0 && since < CAPTION_QUIET_AFTER_GO_MS;
};

/**
 * #1411 FR3 — the interval from "Attention" to "Go" for a uniform random
 * `u` in [0, 1): GO_INTERVAL_MIN_MS to GO_INTERVAL_MAX_MS, so "Go" cannot
 * be anticipated. Anything outside [0, 1] (or not a number) is clamped.
 */
export const goIntervalMs = (u: number): number => {
  const k = Number.isFinite(u) ? Math.min(1, Math.max(0, u)) : 0.5;
  return Math.round(GO_INTERVAL_MIN_MS + k * (GO_INTERVAL_MAX_MS - GO_INTERVAL_MIN_MS));
};

/** #1411 FR3 — an interval someone else chose, held to the allowed range. */
export const clampGoInterval = (ms: number): number =>
  Number.isFinite(ms) ? Math.min(GO_INTERVAL_MAX_MS, Math.max(GO_INTERVAL_MIN_MS, ms)) : ATTENTION_LEAD_MS;

/**
 * #1411 FR5 — the most metres a crew can show `t` seconds after "Go" from a
 * standing start: ½·a·t² at STANDING_START_ACCEL, plus FALSE_START_METRES of slack.
 */
export const standingStartMaxMetres = (t: number): number =>
  0.5 * STANDING_START_ACCEL * Math.max(0, t) ** 2 + FALSE_START_METRES;

/** #1411 FR5 — the first reading after "Go" shows more than a standing start allows. */
export const isFlyingStart = (t: number, metres: number): boolean => metres > standingStartMaxMetres(t);

// ---------------------------------------------------------------- false starts

export interface FalseStartState {
  readonly falseStarts: number;
  /** Metres on the monitor when "Attention" was called. */
  readonly attentionMetres: number | null;
  /** A false start already counted for this start attempt. */
  readonly flagged: boolean;
}

export const FALSE_START_INITIAL: FalseStartState = { falseStarts: 0, attentionMetres: null, flagged: false };

export type StartVerdict = 'ok' | 'warning' | 'excluded';

export const startVerdict = (s: FalseStartState): StartVerdict =>
  s.falseStarts >= FALSE_STARTS_TO_EXCLUDE ? 'excluded' : s.falseStarts > 0 ? 'warning' : 'ok';

/**
 * FR1 — fold one reading into the false-start state. Moving more than
 * FALSE_START_METRES after "Attention" and before "Go" counts once per start
 * attempt; `restart` (the host re-calls the start) clears the attempt but
 * keeps the count.
 */
export const observeStart = (
  s: FalseStartState,
  phase: StartPhase,
  metres: number,
  restart = false,
): FalseStartState => {
  const base = restart ? { ...s, attentionMetres: null, flagged: false } : s;
  if (phase !== 'attention') return phase === 'waiting' ? { ...base, attentionMetres: null, flagged: false } : base;
  if (base.attentionMetres === null) return { ...base, attentionMetres: metres };
  if (!base.flagged && metres - base.attentionMetres > FALSE_START_METRES) {
    return { ...base, falseStarts: base.falseStarts + 1, flagged: true };
  }
  return base;
};

// ---------------------------------------------------------------- finishes and standings

/** #1408 (RR-11) FR1 — the time constant of a crew's average speed, seconds. */
export const SPEED_AVERAGE_S = 3;

/**
 * #1408 FR1 — fold a new accepted sample into a crew's average speed
 * (exponential, about `SPEED_AVERAGE_S`). The first pair seeds it; a sample
 * at or before the last one leaves it alone. Never negative.
 */
export const averageSpeed = (prevSpeed: number, last: RaceSample | null, sample: RaceSample): number => {
  if (last === null) return 0;
  const dt = sample.t - last.t;
  if (!(dt > 0)) return prevSpeed;
  const inst = Math.max(0, (sample.metres - last.metres) / dt);
  if (prevSpeed === 0) return inst;
  return prevSpeed + (1 - Math.exp(-dt / SPEED_AVERAGE_S)) * (inst - prevSpeed);
};

export interface RaceSample {
  /** Seconds since this crew's start. */
  readonly t: number;
  readonly metres: number;
}

/**
 * FR2 — the time the crew crossed `distance`, interpolated between the two
 * readings either side (RV-06's rule), or null if it has not got there.
 */
export const interpolatedFinish = (samples: readonly RaceSample[], distance: number): number | null => {
  for (let i = 0; i < samples.length; i++) {
    const b = samples[i]!;
    if (b.metres < distance) continue;
    if (i === 0) return b.t;
    const a = samples[i - 1]!;
    const span = b.metres - a.metres;
    return span > 0 ? a.t + ((distance - a.metres) / span) * (b.t - a.t) : b.t;
  }
  return null;
};

/** Seconds rounded to the 0.1 s a result shows. */
export const toTenths = (seconds: number): number => Math.round(seconds * 10) / 10;

export interface CrewProgress {
  readonly id: string;
  /** Metres rowed now. */
  readonly metres: number;
  /** Interpolated finish seconds since this crew's start, once finished. */
  readonly finishSeconds: number | null;
  /** Head race: seconds after the first crew's start that this crew started. */
  readonly startOffsetSeconds?: number;
  readonly excluded?: boolean;
  /** #1398 (RR-01) — did not start / did not finish: placed after the racing crews, without a position. */
  readonly outcome?: CrewOutcome | null;
  /** #1405 (RR-08) FR1 — seconds of own time at each HEAD_MARK_INTERVAL_M mark passed (index 0 is 250 m). */
  readonly marks?: readonly number[];
  /** #1405 FR2 — seconds since this crew's own start; null before it. */
  readonly elapsedSeconds?: number | null;
  /** #1413 (RR-16) FR2 — the crew's handicap allowance over the whole race, seconds. */
  readonly creditSeconds?: number;
}

/** #1405 (RR-08) FR1 — head-race crews are compared on time at every 250 m. */
export const HEAD_MARK_INTERVAL_M = 250;

/**
 * #1405 FR1 — the own-time seconds at which a crew passed each mark between
 * two accepted readings, interpolated; `passed` marks are already recorded.
 * The line itself is the finish (`interpolatedFinish`), not a mark. The
 * first reading is measured from the crew's own start (0 m at 0 s).
 */
export const markCrossings = (previous: RaceSample | null, next: RaceSample, distanceM: number, passed: number): number[] => {
  const a = previous ?? { t: 0, metres: 0 };
  const out: number[] = [];
  for (let k = passed + 1; k * HEAD_MARK_INTERVAL_M < distanceM && k * HEAD_MARK_INTERVAL_M <= next.metres; k++) {
    const m = k * HEAD_MARK_INTERVAL_M;
    const span = next.metres - a.metres;
    out.push(span > 0 && m > a.metres ? a.t + ((m - a.metres) / span) * (next.t - a.t) : next.t);
  }
  return out;
};

export interface StandingsOptions {
  /** #1405 — a head race: unfinished crews are compared on time, not metres. */
  readonly head?: boolean;
  /** #1405 FR5 — metres past the line never count toward a gap. */
  readonly distanceM?: number;
  /**
   * #1413 FR2 — order the crews still racing on adjusted time: each crew's
   * allowance is credited pro rata by the distance it has rowed.
   */
  readonly handicapped?: boolean;
}

/** #1413 FR2 — the allowance a crew has earned after `metres` of a `distanceM` race. */
export const creditSoFar = (creditSeconds: number, metres: number, distanceM: number): number =>
  distanceM > 0 ? creditSeconds * Math.min(1, Math.max(0, metres) / distanceM) : 0;

/** #1398 (RR-01) — a crew that never started (DNS) or stopped before the line (DNF). */
export type CrewOutcome = 'dns' | 'dnf';

/** FR1 — a crew with no accepted reading this long after its own "Go" did not start. */
export const DNS_AFTER_MS = 30_000;
/** FR2 — a started crew silent this long did not finish. */
export const DNF_SILENCE_MS = 60_000;
/** FR3 — the slowest pace the time limit allows for: 2.5 m/s, three times over. */
export const TIME_LIMIT_SPEED_MPS = 2.5;
export const TIME_LIMIT_FLOOR_MS = 10 * 60_000;

/** FR3 — the race closes this long after the last crew's "Go": max(10 min, 3 × distance / 2.5 m/s). */
export const raceTimeLimitMs = (distanceM: number): number =>
  Math.max(TIME_LIMIT_FLOOR_MS, ((3 * Math.max(0, distanceM)) / TIME_LIMIT_SPEED_MPS) * 1000);

export interface Standing {
  readonly id: string;
  readonly position: number | null;
  readonly gapMetres: number;
  readonly gapSeconds: number | null;
  /** #1405 FR3 — a head-race gap taken on time at this mark (metres); null when estimated from average speeds. */
  readonly gapAtM?: number | null;
}

/**
 * FR2 — live order: finished crews by finish time, then the rest by metres;
 * DNF then DNS crews after them, and excluded crews last, all without a
 * position (#1398 FR7). Gaps are to the leader: seconds
 * between finish times once both finished, otherwise metres turned into
 * seconds at the leader's average speed.
 */
export const standings = (crews: readonly CrewProgress[], leaderElapsedSeconds: number | null, options: StandingsOptions = {}): Standing[] => {
  const cap = (m: number): number => (options.distanceM === undefined ? m : Math.min(m, options.distanceM));
  const racing = crews.filter((c) => !c.excluded && !c.outcome).map((c) => ({ ...c, metres: cap(c.metres) }));
  const finished = racing.filter((c) => c.finishSeconds !== null).sort((a, b) => (a.finishSeconds ?? 0) - (b.finishSeconds ?? 0));
  const out = racing.filter((c) => c.finishSeconds === null);
  // #1405 FR1, FR2 — a head race: crews that are off compared on time at the
  // furthest mark they have all passed, else on average speed; crews still
  // waiting for their start go last.
  const started = (c: CrewProgress): boolean => !options.head || (c.elapsedSeconds ?? 0) > 0;
  const speed = (c: CrewProgress): number => ((c.elapsedSeconds ?? 0) > 0 ? c.metres / (c.elapsedSeconds ?? 1) : 0);
  const off = out.filter(started);
  const common = options.head && off.length > 0 ? Math.min(...off.map((c) => c.marks?.length ?? 0)) : 0;
  const credit = (c: CrewProgress, metres: number): number =>
    options.handicapped && options.distanceM !== undefined ? creditSoFar(c.creditSeconds ?? 0, metres, options.distanceM) : 0;
  // #1413 FR2 — a head-race mark time, less the allowance earned by that mark.
  const markTime = (c: CrewProgress): number => (c.marks?.[common - 1] ?? Infinity) - credit(c, common * HEAD_MARK_INTERVAL_M);
  // #1413 FR2 — a regatta crew's adjusted deficit: the seconds it trails the
  // furthest boat at that boat's average speed, less the allowance earned so far.
  const furthest = Math.max(0, ...out.map((c) => c.metres));
  const refSpeed = leaderElapsedSeconds && leaderElapsedSeconds > 0 ? furthest / leaderElapsedSeconds : 0;
  const adjusting = !options.head && options.handicapped === true && refSpeed > 0 && finished.length === 0;
  const deficit = (c: CrewProgress): number => (furthest - c.metres) / refSpeed - credit(c, c.metres);
  off.sort((a, b) => {
    if (adjusting) return deficit(a) - deficit(b) || b.metres - a.metres;
    if (!options.head) return b.metres - a.metres;
    if (common > 0) return markTime(a) - markTime(b) || b.metres - a.metres;
    return speed(b) - speed(a);
  });
  const sorted = [...finished, ...off, ...out.filter((c) => !started(c)).sort((a, b) => b.metres - a.metres)];
  const leader = sorted[0];
  const leaderSpeed = leader
    ? leader.finishSeconds !== null && leader.finishSeconds > 0
      ? leader.metres / leader.finishSeconds
      : options.head && (leader.elapsedSeconds ?? 0) > 0
        ? speed(leader)
        : leaderElapsedSeconds && leaderElapsedSeconds > 0
          ? leader.metres / leaderElapsedSeconds
          : null
    : null;
  const ranked = sorted.map((c, i): Standing => {
    const gapMetres = leader ? Math.max(0, leader.metres - c.metres) : 0;
    // #1413 FR2 — adjusted gap in seconds; the raw gap in metres may run the other way.
    if (adjusting && leader) {
      return { id: c.id, position: i + 1, gapMetres: leader.metres - c.metres, gapSeconds: deficit(c) - deficit(leader) };
    }
    if (leader?.finishSeconds != null && c.finishSeconds !== null) {
      return { id: c.id, position: i + 1, gapMetres, gapSeconds: c.finishSeconds - leader.finishSeconds };
    }
    if (options.head && leader && c !== leader) {
      const lead = leader.marks?.[common - 1];
      const mine = c.marks?.[common - 1];
      if (common > 0 && lead !== undefined && mine !== undefined) {
        return { id: c.id, position: i + 1, gapMetres, gapSeconds: mine - lead, gapAtM: common * HEAD_MARK_INTERVAL_M };
      }
      // FR2 — the time this crew would take over the leader's metres, against the leader's own.
      const v = speed(c);
      const leaderTime = leader.finishSeconds ?? leader.elapsedSeconds ?? null;
      const gapSeconds = v > 0 && leaderTime !== null ? Math.max(0, leader.metres / v - leaderTime) : null;
      return { id: c.id, position: i + 1, gapMetres, gapSeconds, gapAtM: null };
    }
    const gapSeconds = leaderSpeed && leaderSpeed > 0 ? gapMetres / leaderSpeed : null;
    return { id: c.id, position: i + 1, gapMetres, gapSeconds };
  });
  const unplaced = (c: CrewProgress): Standing => ({ id: c.id, position: null, gapMetres: 0, gapSeconds: null });
  const dnf = crews.filter((c) => !c.excluded && c.outcome === 'dnf').map(unplaced);
  const dns = crews.filter((c) => !c.excluded && c.outcome === 'dns').map(unplaced);
  const excluded = crews.filter((c) => c.excluded).map(unplaced);
  return [...ranked, ...dnf, ...dns, ...excluded];
};

/** FR3 — the head-race start offset of the crew `order` places down the start list (0 first). */
export const headStartOffsetSeconds = (order: number): number => Math.max(0, Math.floor(order)) * HEAD_START_INTERVAL_S;

// ---------------------------------------------------------------- server pace check

export type PaceCheck = { readonly ok: true } | { readonly ok: false; readonly reason: 'pace' | 'distance' | 'backwards' };

/**
 * #1401 (RR-04) FR1 — drop a reading that shows an impossible instantaneous
 * pace (faster than PEAK_SPEED_MPS), either on the monitor's own pace or in
 * the metres it covered since the last accepted reading, or that goes
 * backwards. The sustained check (`failsSustained`) only flags a crew.
 * `previous` is null for the first.
 */
export const checkReading = (
  previous: RaceSample | null,
  next: RaceSample,
  paceSPer500: number | null,
): PaceCheck => {
  if (paceSPer500 !== null && paceSPer500 > 0 && 500 / paceSPer500 > PEAK_SPEED_MPS) return { ok: false, reason: 'pace' };
  if (!previous) return next.metres <= PEAK_SPEED_MPS * Math.max(next.t, 1) ? { ok: true } : { ok: false, reason: 'distance' };
  if (next.metres < previous.metres) return { ok: false, reason: 'backwards' };
  const dt = next.t - previous.t;
  // Readings arrive about once a second; allow one second of slack for jitter.
  if (next.metres - previous.metres > PEAK_SPEED_MPS * (Math.max(dt, 0) + 1)) return { ok: false, reason: 'distance' };
  return { ok: true };
};

/** #1410 (RR-13) FR4 — how far the boat runs on past the line before it stops, metres. */
export const WIND_DOWN_M = 50;

/**
 * #1410 FR4 — where the boat is drawn once it is over the line: it eases to a
 * stop `WIND_DOWN_M` past the finish, however far the monitor goes on.
 * Monotone, continuous at the line, never past `distanceM + WIND_DOWN_M`.
 */
export const windDownMetres = (rawMetres: number, distanceM: number): number => {
  if (!(rawMetres > distanceM)) return rawMetres;
  return distanceM + WIND_DOWN_M * (1 - Math.exp(-(rawMetres - distanceM) / WIND_DOWN_M));
};

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
export const ordinal = (n: number): string => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const last = n % 10;
  const suffix = teen ? 'th' : last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
};

/** A race time in tenths: 7:41.3. */
/**
 * #1525 (UX-17) FR1 — a crew's average split: seconds per 500 m from its race
 * time and the distance. Null without a finish or a distance.
 */
export const averageSplitSeconds = (finishSeconds: number | null, distanceM: number): number | null =>
  finishSeconds !== null && distanceM > 0 ? (finishSeconds * 500) / distanceM : null;

export const formatRaceTime = (seconds: number): string => {
  const t = toTenths(seconds);
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
};

/** #1410 FR4 — the finish banner's line: "2nd, 7:41.3, +4.2 s" (the winner shows no gap). */
export const raceFinishText = (result: { place: number | null; finishSeconds: number; gapSeconds: number | null }): string => {
  const parts = [
    ...(result.place !== null ? [ordinal(result.place)] : []),
    formatRaceTime(result.finishSeconds),
    ...(result.gapSeconds !== null && result.gapSeconds > 0 ? [`+${toTenths(result.gapSeconds).toFixed(1)} s`] : []),
  ];
  return parts.join(', ');
};
