/**
 * #1184 (RV2-08) FR2 — fallback land cover.
 *
 * With no OSM land cover, synthesise a deterministic biome sequence per
 * route (seeded by route id): reaches of 300–900 m chosen from at least
 * six types, each with its own species mix, density and ground tint.
 *
 * - Same route id → same sequence on reload.
 * - Two different ids → different sequences.
 * - No reach longer than {@link REACH_MAX_METRES}.
 * - First six reaches cover six distinct biome types (shuffled), so routes
 *   past ~5 km always show at least five distinct biomes.
 *
 * The real-OSM path never calls this; a route with Overpass data wins
 * through its own per-segment profile. See
 * `routeEnrichmentService.fallbackProfileForSegment`.
 */

import { hashRouteId } from '../scenery/seededRandom';
import type { SceneryProfile } from '../types/index';

/** Minimum reach length, metres. */
export const REACH_MIN_METRES = 300;
/** Maximum reach length, metres. */
export const REACH_MAX_METRES = 900;

/**
 * Default six-biome pool (FR2): water meadow (farmland), mixed woodland,
 * parkland, farmland with hedgerows (farmland again — but see {@link
 * resolvePool}: the pool deduplicates), reedbed (wetland), village edge.
 * Orchard stands in for the sixth so the pool is six distinct profiles.
 */
export const DEFAULT_BIOME_POOL: readonly SceneryProfile[] = [
  'farmland',
  'woodland',
  'parkland',
  'wetland',
  'village',
  'orchard',
];

export interface BiomeReach {
  readonly startMeters: number;
  readonly endMeters: number;
  readonly profile: SceneryProfile;
}

/**
 * Deterministic PRNG: splitmix32 over a 32-bit seed. Advancing is a pure
 * function of the state, so a closure around `state` yields the same
 * sequence from the same seed every call.
 */
const prng = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    z = (z ^ (z >>> 16)) >>> 0;
    return z / 4294967296;
  };
};

/** Fisher-Yates shuffle with a seeded PRNG. */
const shuffled = <T>(items: readonly T[], rand: () => number): T[] => {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const a = out[i] as T;
    const b = out[j] as T;
    out[i] = b;
    out[j] = a;
  }
  return out;
};

/**
 * The biome pool to draw from. Tag-named biomes come first (curator intent),
 * then the default pool fills any remaining slots, deduplicated. The result
 * holds at least six distinct profiles.
 */
export const resolvePool = (
  tagBiomes: readonly SceneryProfile[],
): readonly SceneryProfile[] => {
  const seen = new Set<SceneryProfile>();
  const out: SceneryProfile[] = [];
  const push = (p: SceneryProfile): void => {
    if (!seen.has(p)) {
      seen.add(p);
      out.push(p);
    }
  };
  tagBiomes.forEach(push);
  DEFAULT_BIOME_POOL.forEach(push);
  return out;
};

/**
 * Build the sequence of reaches for a route. The first six reaches take
 * the six slots of a shuffled pool in order (guaranteeing six distinct
 * profiles up to ~5.4 km); subsequent reaches pick at random from the
 * pool, skipping the previous profile so no two adjacent reaches share
 * a biome.
 */
export const seededBiomeScheduleFor = (
  routeId: string | null | undefined,
  totalDistanceMeters: number,
  tagBiomes: readonly SceneryProfile[] = [],
): readonly BiomeReach[] => {
  if (totalDistanceMeters <= 0) return [];
  const pool = resolvePool(tagBiomes);
  const rand = prng(hashRouteId(routeId));
  const firstSix = shuffled(pool, rand).slice(0, 6);
  const reaches: BiomeReach[] = [];
  let cursor = 0;
  let index = 0;
  while (cursor < totalDistanceMeters) {
    const length = REACH_MIN_METRES + rand() * (REACH_MAX_METRES - REACH_MIN_METRES);
    const end = Math.min(totalDistanceMeters, cursor + length);
    let profile: SceneryProfile;
    const nextInSix = firstSix[index];
    if (nextInSix !== undefined) {
      profile = nextInSix;
    } else {
      // Pick from the pool, skipping whatever the previous reach drew.
      const previousReach = reaches[reaches.length - 1];
      const previous = previousReach?.profile;
      const candidates = pool.filter((p) => p !== previous);
      const pick = candidates[Math.floor(rand() * candidates.length)] ?? candidates[0] ?? pool[0];
      if (pick === undefined) break;
      profile = pick;
    }
    reaches.push({ startMeters: cursor, endMeters: end, profile });
    cursor = end;
    index += 1;
  }
  return reaches;
};

/**
 * Index into a cached schedule for {@link routeId}: the profile for the
 * reach whose range contains `midMeters`, or `null` if the mid-point is
 * past the end of the schedule.
 */
export const profileAt = (
  schedule: readonly BiomeReach[],
  midMeters: number,
): SceneryProfile | null => {
  for (const reach of schedule) {
    if (midMeters >= reach.startMeters && midMeters < reach.endMeters) return reach.profile;
  }
  // The last reach ends exactly at totalDistance; a mid-point that lands
  // on the end belongs to that reach.
  const last = schedule[schedule.length - 1];
  if (last && midMeters === last.endMeters) return last.profile;
  return null;
};
