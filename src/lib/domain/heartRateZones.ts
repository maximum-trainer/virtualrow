// #1610 — heart-rate training zones for the live tile.
//
// D1 (maintainer, 12-20): intervals.icu's rowing heart-rate zones for a signed-in
// rower, with a max heart rate set in the profile as the fallback. Zones are
// a list of upper bounds in bpm, as intervals.icu stores them: zone n holds
// the beats above bound n-1 and up to bound n. A beat over the top bound is
// still the top zone.
//
// Pure, framework-free.

export type ZoneSource = 'intervals' | 'maxHr';

export interface HeartRateZones {
  /** Ascending upper bounds, bpm. Zone n (1-based) ends at `upper[n - 1]`. */
  readonly upper: readonly number[];
  readonly source: ZoneSource;
}

export type BodySex = 'M' | 'F';
export type TrainingLevel = 'high' | 'low';

export interface HeartRateProfile {
  /** The max heart rate the rower set, or null. */
  readonly maxHr: number | null;
  /** The rowing zones last read from intervals.icu, or null. */
  readonly zones: readonly number[] | null;
  // #1761 D3 — the body inputs the VO2max estimate needs ride the same sealed,
  // synced profile (no new storage or D1 column). Optional so older copies parse.
  /** Body weight the rower set, kg; intervals.icu's latest weight wins when known. */
  readonly weightKg?: number | null;
  readonly sex?: BodySex | null;
  /** Concept2's "highly trained" or not; defaults to low. */
  readonly trainingLevel?: TrainingLevel;
}

export const EMPTY_HEART_RATE_PROFILE: HeartRateProfile = {
  maxHr: null,
  zones: null,
  weightKg: null,
  sex: null,
  trainingLevel: 'low',
};

/** A body weight the field accepts, kg (the rankings form's range). */
export const WEIGHT_KG_RANGE = { min: 25, max: 250 } as const;

export const isValidWeightKg = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= WEIGHT_KG_RANGE.min && n <= WEIGHT_KG_RANGE.max;

/** A max heart rate the field accepts. */
export const MAX_HR_RANGE = { min: 120, max: 230 } as const;

/**
 * The fallback zones from a max heart rate: five zones ending at 60, 70, 80,
 * 90 and 100 % of it (the usual five-zone split, and Concept2's).
 */
export const ZONE_SHARES = [0.6, 0.7, 0.8, 0.9, 1] as const;

export const isValidMaxHr = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= MAX_HR_RANGE.min && n <= MAX_HR_RANGE.max;

/** Upper bounds that are usable: finite, positive, strictly rising, at least two. */
export const isValidZones = (z: unknown): z is readonly number[] => {
  if (!Array.isArray(z) || z.length < 2 || z.length > 10) return false;
  let previous = 0;
  for (const v of z) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= previous || v > 260) return false;
    previous = v;
  }
  return true;
};

export const zonesFromMaxHr = (maxHr: number): HeartRateZones => ({
  upper: ZONE_SHARES.map((share) => Math.round(maxHr * share)),
  source: 'maxHr',
});

/** D1 — intervals.icu's zones first, the profile's max heart rate next, else none. */
export const resolveZones = (profile: HeartRateProfile): HeartRateZones | null => {
  if (profile.zones && isValidZones(profile.zones)) return { upper: profile.zones, source: 'intervals' };
  if (isValidMaxHr(profile.maxHr)) return zonesFromMaxHr(profile.maxHr);
  return null;
};

/**
 * #1761 / #1762 (fix 2027-01-02) — the max heart rate the estimates use: the
 * top of the resolved zones, so intervals.icu's rowing zones count when the
 * profile has no max HR set (intervals.icu's top bound is its max HR).
 */
export const effectiveMaxHr = (profile: HeartRateProfile): number | null => {
  const top = resolveZones(profile)?.upper.at(-1);
  return isValidMaxHr(top) ? top : null;
};

export interface HeartRateZone {
  /** 1-based. */
  readonly zone: number;
  /** "Z2" — the text carries the zone, so colour is never the only signal (FR2). */
  readonly label: string;
  /** How many zones there are, for the colour scale. */
  readonly of: number;
}

/** The zone a heart rate is in, or null with no zones or no heart rate. */
export const zoneOf = (bpm: number | null | undefined, zones: HeartRateZones | null): HeartRateZone | null => {
  if (!zones || bpm === null || bpm === undefined || !Number.isFinite(bpm) || bpm <= 0) return null;
  const of = zones.upper.length;
  let zone = of;
  for (let i = 0; i < of; i++) {
    if (bpm <= (zones.upper[i] ?? Infinity)) {
      zone = i + 1;
      break;
    }
  }
  return { zone, label: `Z${zone}`, of };
};

/**
 * intervals.icu's rowing zones from its sport-settings list
 * (`GET /api/v1/athlete/{id}/sport-settings`): the entry whose `types`
 * name Rowing, its `hr_zones`. Null when there is none, or it is unusable.
 */
export const rowingZonesFromSportSettings = (body: unknown): readonly number[] | null => {
  if (!Array.isArray(body)) return null;
  for (const entry of body) {
    if (typeof entry !== 'object' || entry === null) continue;
    const types: unknown = 'types' in entry ? entry.types : undefined;
    if (!Array.isArray(types) || !types.some((t) => typeof t === 'string' && /row/i.test(t))) continue;
    const zones: unknown = 'hr_zones' in entry ? entry.hr_zones : undefined;
    return isValidZones(zones) ? [...zones] : null;
  }
  return null;
};

/** Parse a stored profile value; anything unusable becomes null. */
export const parseHeartRateProfile = (value: unknown): HeartRateProfile => {
  if (typeof value !== 'object' || value === null) return EMPTY_HEART_RATE_PROFILE;
  const maxHr: unknown = 'maxHr' in value ? value.maxHr : null;
  const zones: unknown = 'zones' in value ? value.zones : null;
  const weightKg: unknown = 'weightKg' in value ? value.weightKg : null;
  const sex: unknown = 'sex' in value ? value.sex : null;
  const trainingLevel: unknown = 'trainingLevel' in value ? value.trainingLevel : null;
  return {
    maxHr: isValidMaxHr(maxHr) ? maxHr : null,
    zones: isValidZones(zones) ? [...zones] : null,
    weightKg: isValidWeightKg(weightKg) ? Math.round(weightKg * 10) / 10 : null,
    sex: sex === 'M' || sex === 'F' ? sex : null,
    trainingLevel: trainingLevel === 'high' ? 'high' : 'low',
  };
};
