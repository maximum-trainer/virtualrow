// #1144 FR5 / FR6 — cumulative journeys and stage unlocks.
//
// the maintainer 12-12: the first version is one journey, the River Thames from Thames
// Head to the sea, with a new stage every 50 km. Unlocks are the stages
// themselves (cosmetic, never a gate on the rownative catalogue).
//
// The journey's line and landmarks come from open map data, baked by
// `scripts/bake-thames-journey.py` into `src/data/journeys/thames.json`
// (OpenStreetMap via Overture Maps): the real river centreline from the
// Thames Head spring to the estuary, every lock and named bridge on it, and
// a short list of riverside sights, each with its distance along the line.
// Lifetime metres are mapped onto that line, so the marker sits where the
// rower would be on the real river.
//
// Pure, framework-free, strict-ready.

export type LandmarkKind = 'lock' | 'bridge' | 'sight';

export interface JourneyLandmark {
  readonly name: string;
  readonly kind: LandmarkKind;
  /** Metres along the line from the start. */
  readonly metres: number;
  readonly lat: number;
  readonly lng: number;
}

/** The baked file's shape. */
export interface JourneyData {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly start: string;
  readonly end: string;
  readonly totalMetres: number;
  /** [lng, lat] points, start to end. */
  readonly line: readonly (readonly [number, number])[];
  readonly landmarks: readonly JourneyLandmark[];
}

export interface Journey extends JourneyData {
  readonly stageMetres: number;
  /** Haversine metres along `line` at each point. */
  readonly cumulative: readonly number[];
}

export interface JourneyStage {
  readonly index: number;
  readonly startMetres: number;
  readonly endMetres: number;
  readonly from: string;
  readonly to: string;
}

export interface JourneyProgress {
  /** Metres along the journey, capped at its length. */
  readonly metres: number;
  readonly fraction: number;
  /** The stage the rower is in (the last one once complete). */
  readonly stageIndex: number;
  /** Stages open so far: the first is open from 0 m. */
  readonly stagesUnlocked: number;
  readonly position: { readonly lat: number; readonly lng: number };
  readonly complete: boolean;
  /** The last landmark passed, if any. */
  readonly passed: JourneyLandmark | null;
  /** The next landmark ahead, if any. */
  readonly next: JourneyLandmark | null;
}

export const STAGE_METRES = 50_000;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const haversine = (a: readonly [number, number], b: readonly [number, number]): number => {
  const r = 6_371_000;
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
};

/** A journey from its baked data; its length is the measured line. */
export const journeyFromData = (data: JourneyData, stageMetres = STAGE_METRES): Journey => {
  const cumulative: number[] = [0];
  for (let i = 1; i < data.line.length; i++) {
    cumulative.push(cumulative[i - 1]! + haversine(data.line[i - 1]!, data.line[i]!));
  }
  const measured = cumulative[cumulative.length - 1] ?? 0;
  return { ...data, totalMetres: Math.round(measured), stageMetres, cumulative };
};

/** The landmark nearest a point on the line, or the journey's start/end name at its ends. */
const placeNear = (journey: Journey, metres: number): string => {
  if (metres <= 0) return journey.start;
  if (metres >= journey.totalMetres) return journey.end;
  let best: JourneyLandmark | null = null;
  for (const l of journey.landmarks) {
    if (!best || Math.abs(l.metres - metres) < Math.abs(best.metres - metres)) best = l;
  }
  return best?.name ?? `${Math.round(metres / 1000)} km`;
};

/** The journey's stages, each named from and to the nearest landmark. */
export const stagesOf = (journey: Journey): JourneyStage[] => {
  const out: JourneyStage[] = [];
  for (let start = 0, index = 0; start < journey.totalMetres; start += journey.stageMetres, index++) {
    const end = Math.min(journey.totalMetres, start + journey.stageMetres);
    out.push({ index, startMetres: start, endMetres: end, from: placeNear(journey, start), to: placeNear(journey, end) });
  }
  return out;
};

const positionAt = (journey: Journey, metres: number): { lat: number; lng: number } => {
  const { line, cumulative } = journey;
  if (line.length === 0) return { lat: 0, lng: 0 };
  let lo = 0;
  let hi = cumulative.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid]! <= metres) lo = mid;
    else hi = mid;
  }
  const a = line[lo]!;
  const b = line[hi] ?? a;
  const span = cumulative[hi]! - cumulative[lo]!;
  const f = span > 0 ? clamp((metres - cumulative[lo]!) / span, 0, 1) : 0;
  return { lat: a[1] + f * (b[1] - a[1]), lng: a[0] + f * (b[0] - a[0]) };
};

const stagesUnlockedAt = (journey: Journey, metres: number): number => {
  const total = Math.ceil(journey.totalMetres / journey.stageMetres);
  return clamp(Math.floor(metres / journey.stageMetres) + 1, 1, total);
};

/** Where lifetime metres put the rower on the journey. */
export const journeyProgress = (journey: Journey, lifetimeMetres: number): JourneyProgress => {
  const metres = clamp(Number.isFinite(lifetimeMetres) ? lifetimeMetres : 0, 0, journey.totalMetres);
  const unlocked = stagesUnlockedAt(journey, metres);
  let passed: JourneyLandmark | null = null;
  let next: JourneyLandmark | null = null;
  for (const l of journey.landmarks) {
    if (l.metres <= metres) passed = l;
    else if (!next) next = l;
  }
  return {
    metres,
    fraction: journey.totalMetres > 0 ? metres / journey.totalMetres : 0,
    stageIndex: unlocked - 1,
    stagesUnlocked: unlocked,
    position: positionAt(journey, metres),
    complete: metres >= journey.totalMetres,
    passed,
    next,
  };
};

/** Stages a row opened: lifetime metres went from `before` to `after`. */
export const unlocksBetween = (journey: Journey, before: number, after: number): JourneyStage[] => {
  const was = journeyProgress(journey, before).stagesUnlocked;
  const now = journeyProgress(journey, after).stagesUnlocked;
  return stagesOf(journey).filter((s) => s.index >= was && s.index < now);
};
