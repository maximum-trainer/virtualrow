/**
 * Stroke drive-to-recovery ratio (#1128, RV-09).
 *
 * The oar sweep used to be `mid + half·cos(2π·phase)`, so drive and
 * recovery took exactly the same time. Real sculling at UT2 (18–20 spm)
 * runs closer to a 1:2 ratio — the drive is quick, the recovery slow —
 * and the even rhythm was the single biggest reason the rower looked
 * mechanical.
 *
 * This module is pure math: it decides what fraction of the stroke the
 * drive occupies, smooths it, and warps the [0, 1) phase so the drive
 * occupies `[0, driveFraction)` with `easeInQuad` (slow catch, fast
 * finish) and the recovery occupies `[driveFraction, 1)` with
 * `easeOutCubic` (fast hands-away, slow slide). The callers (`oarSweep`
 * and `crewStrokePose`) still see a conventional `[0, 1)` phase where
 * 0 is the catch and 0.5 is the finish — they just receive a warped one.
 *
 * PM5 stroke-data (0x0035) carries `driveTime` and `strokeRecoveryTime`;
 * when present, their ratio wins (FR2). Without timings — the FTMS path
 * or a non-PM5 session — the module falls back to a rate curve linear
 * in spm from 0.33 at 18 spm to 0.45 at 36 spm.
 */

/** Allowed range for driveFraction. */
export const DRIVE_FRACTION_MIN = 0.25;
export const DRIVE_FRACTION_MAX = 0.55;

/** Rate-curve anchors (FR2 fallback). */
export const RATE_CURVE_MIN_SPM = 18;
export const RATE_CURVE_MAX_SPM = 36;
export const RATE_CURVE_MIN_DRIVE_FRACTION = 0.33;
export const RATE_CURVE_MAX_DRIVE_FRACTION = 0.45;

/** 1 s first-order lag constant for the smoother (FR5). */
export const DRIVE_FRACTION_LAG_SECONDS = 1.0;

/** Rolling window for PM5-timing-based driveFraction (strokes, FR2). */
export const DRIVE_FRACTION_WINDOW_STROKES = 3;

const clampDriveFraction = (v: number): number =>
  Math.min(DRIVE_FRACTION_MAX, Math.max(DRIVE_FRACTION_MIN, v));

/**
 * The PM5's `driveTime` and `strokeRecoveryTime` reduce to a per-stroke
 * driveFraction = driveTime / (driveTime + strokeRecoveryTime). Missing
 * or non-positive inputs return `null` so the caller can fall back.
 */
export const driveFractionFromTimings = (
  driveTime: number | undefined,
  strokeRecoveryTime: number | undefined,
): number | null => {
  if (
    driveTime === undefined ||
    strokeRecoveryTime === undefined ||
    !Number.isFinite(driveTime) ||
    !Number.isFinite(strokeRecoveryTime) ||
    driveTime <= 0 ||
    strokeRecoveryTime <= 0
  ) {
    return null;
  }
  const total = driveTime + strokeRecoveryTime;
  if (total <= 0) return null;
  return clampDriveFraction(driveTime / total);
};

/**
 * Rate-curve fallback for the FTMS path, ghost boats and fleet boats
 * (FR2 and FR6). Linear in spm between two anchors, clamped at the ends.
 */
export const driveFractionFromRate = (spm: number): number => {
  if (!Number.isFinite(spm)) return RATE_CURVE_MIN_DRIVE_FRACTION;
  if (spm <= RATE_CURVE_MIN_SPM) return RATE_CURVE_MIN_DRIVE_FRACTION;
  if (spm >= RATE_CURVE_MAX_SPM) return RATE_CURVE_MAX_DRIVE_FRACTION;
  const t = (spm - RATE_CURVE_MIN_SPM) / (RATE_CURVE_MAX_SPM - RATE_CURVE_MIN_SPM);
  return (
    RATE_CURVE_MIN_DRIVE_FRACTION +
    t * (RATE_CURVE_MAX_DRIVE_FRACTION - RATE_CURVE_MIN_DRIVE_FRACTION)
  );
};

/**
 * Rolling mean of the last N measured driveFractions. Caller feeds one
 * sample per PM5 stroke-data frame and reads the current mean. A single
 * sample returns itself (no warm-up bias).
 */
export class DriveFractionAccumulator {
  private samples: number[] = [];
  private readonly window: number;

  constructor(window = DRIVE_FRACTION_WINDOW_STROKES) {
    this.window = Math.max(1, window);
  }

  record(value: number): void {
    if (!Number.isFinite(value)) return;
    this.samples.push(clampDriveFraction(value));
    if (this.samples.length > this.window) {
      this.samples.shift();
    }
  }

  getMean(): number | null {
    if (this.samples.length === 0) return null;
    let sum = 0;
    for (const v of this.samples) sum += v;
    return sum / this.samples.length;
  }

  reset(): void {
    this.samples = [];
  }
}

/**
 * One-pole low-pass smoother (FR5) so a step in the raw driveFraction
 * never jumps the pose. Seeded on the first non-null target.
 */
export class DriveFractionSmoother {
  private value: number | null = null;

  update(target: number, dtSeconds: number): number {
    const clamped = clampDriveFraction(target);
    if (this.value === null || !Number.isFinite(dtSeconds) || dtSeconds <= 0) {
      this.value = clamped;
      return this.value;
    }
    const alpha = 1 - Math.exp(-dtSeconds / DRIVE_FRACTION_LAG_SECONDS);
    this.value += (clamped - this.value) * alpha;
    return this.value;
  }

  get current(): number {
    return this.value ?? RATE_CURVE_MIN_DRIVE_FRACTION;
  }

  reset(): void {
    this.value = null;
  }
}

/**
 * `puppet-rower` — the same contract as {@link warpPhase} with gentler easing.
 * The oar's cosine already eases both ends of the stroke; warping it again by a
 * cube left the crew creeping at the catch for the last 40% of the recovery.
 * Hands still leave quickly and the slide still slows into the catch.
 */
export const warpPuppetPhase = (phase: number, driveFraction: number): number => {
  const df = clampDriveFraction(driveFraction);
  const p = phase - Math.floor(phase);
  if (p < df) return 0.5 * Math.pow(p / df, 1.2);
  return 0.5 + 0.5 * (1 - Math.pow(1 - (p - df) / (1 - df), 1.25));
};

/**
 * Warp `phase` ∈ [0, 1) so the drive occupies [0, driveFraction) with
 * easeInQuad and the recovery occupies [driveFraction, 1) with
 * easeOutCubic. Both sub-phases map to the conventional [0, 0.5) / [0.5, 1)
 * expected by `oarSweep` and `crewStrokePose`, so no change to those
 * callers is required — they still see 0 = catch, 0.5 = finish.
 *
 * Guarantees:
 *   warpPhase(0, df)  = 0
 *   warpPhase(df, df) = 0.5  (continuous seam)
 *   warpPhase(1, df)  = 1    (continuous wrap at the catch)
 */
export const warpPhase = (phase: number, driveFraction: number): number => {
  const df = clampDriveFraction(driveFraction);
  const p = phase - Math.floor(phase); // wrap to [0, 1)
  if (p < df) {
    const local = p / df; // [0, 1)
    const eased = local * local; // easeInQuad
    return eased * 0.5;
  }
  const local = (p - df) / (1 - df); // [0, 1)
  const u = 1 - local;
  const eased = 1 - u * u * u; // easeOutCubic
  return 0.5 + eased * 0.5;
};
