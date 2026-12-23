/**
 * #1184 FR3 — the waterline margin: what lines each bank where the land
 * meets the water. A bank walks in runs of {@link MARGIN_RUN_METRES}; each
 * run is one of
 *
 *   - `reed`  — a continuous reed/sedge fringe (`f03-bank-reed-margin`
 *               end to end, with the odd reed clump in front);
 *   - `lean`  — bank trees leaning out over the water every 20–60 m, in
 *               wooded reaches;
 *   - `bare`  — open bank: nothing extra;
 *   - `wall`  — a built bank (town, commercial): its masonry and piling
 *               already come from the profile's bank-edge kit, so the
 *               margin adds nothing and these metres do not count.
 *
 * Reeds cover at least {@link MIN_REED_SHARE} of the bank that is not
 * walled (the AC); a route short on reed after the seeded draw has its
 * longest bare runs turned to reed until it has. Deterministic per side.
 * Pure.
 */
import type { SceneryProfile } from '../adapters/routeEnrichmentService';
import { seededRandom } from './seededRandom';

export type MarginKind = 'reed' | 'lean' | 'bare' | 'wall';

export interface MarginRun {
  readonly kind: MarginKind;
  /** Metres along the route where the run starts and ends. */
  readonly startMetres: number;
  readonly endMetres: number;
}

/** A run is this long, metres. */
export const MARGIN_RUN_METRES: readonly [number, number] = [40, 160];
/** Reed covers at least this share of the bank that is not walled (#1184 FR3). */
export const MIN_REED_SHARE = 0.4;
/** Leaning bank trees stand this far apart along a wooded run, metres (#1184 FR3). */
export const LEAN_SPACING_METRES: readonly [number, number] = [20, 60];
/** How far a leaning tree tips toward the water, radians (about 9°–17°). */
export const LEAN_RADIANS: readonly [number, number] = [0.15, 0.3];
/** One reed-margin piece covers about this much bank, metres (its kit model is 8 m long). */
export const REED_PIECE_METRES = 7;
/** A reed clump stands in front of the fringe this often, metres. */
export const REED_CLUMP_EVERY_METRES = 15;

export const REED_MARGIN_ID = 'f03-bank-reed-margin';
/**
 * `bank-grass` — the uncut grass a towpath keeps at the water (a 4.2 m kit
 * strip of blade cards, `f48`), laid end to end along bare and wooded runs.
 */
export const GRASS_MARGIN_ID = 'f48-grass-margin';
/** One grass-margin piece covers about this much bank, metres. */
export const GRASS_PIECE_METRES = 3.6;
/** This share of the pieces is left out: mown or trodden stretches. */
export const GRASS_GAP_SHARE = 0.2;
export const REED_CLUMP_ID = 'e11-reed-bed-clump';
/**
 * `bank-berm` — a flat bank sits 0.1 m above the water (`BANK_LIFT_METRES`),
 * so from a boat the land met the water with no edge at all. The kit's
 * grassy berm (`f49`, an 8 m tile 0.6 m high), laid end to end along bare
 * and wooded runs, gives the waterline a low grass bank with a wet-earth
 * band at the water, whose back slope sinks under the ground.
 */
export const BERM_ID = 'f49-grassy-berm';
/** One berm tile covers this much bank, metres: its 8 m with a little overlap. */
export const BERM_PIECE_METRES = 7.6;
/** How far the tile reaches from its origin toward the water (its footprint's maxZ), metres. */
export const BERM_WATER_REACH_M = 1.5;
/** How far the tile's toe runs under the water past the waterline, metres. */
export const BERM_TOE_M = 0.25;
/**
 * The berm's crown, as (metres from the waterline, height above the water)
 * — the f49 recipe's profile (scripts/scenery_kit/tier_f.py), moved so its
 * surface crosses the water level at 0. Keep the two in step.
 */
export const BERM_PROFILE_M: readonly (readonly [number, number])[] = [
  [-1500, -250], [-1100, 150], [-1000, 150], [-700, 420], [-350, 560],
  [0, 600], [400, 570], [1100, 380], [2000, 120], [2600, -100],
].map(([y, z]) => [(y! + 1500) / 1000 - BERM_TOE_M, z! / 1000] as const);

/** The berm's height above the water `metresFromWater` in from the waterline; flat past its ends. */
export const bermHeightAt = (metresFromWater: number): number => {
  const p = BERM_PROFILE_M;
  if (metresFromWater <= p[0]![0]) return p[0]![1];
  for (let k = 1; k < p.length; k += 1) {
    const [d1, h1] = p[k]!;
    if (metresFromWater <= d1) {
      const [d0, h0] = p[k - 1]!;
      return h0 + ((metresFromWater - d0) / (d1 - d0)) * (h1 - h0);
    }
  }
  return p[p.length - 1]![1];
};

/** What a run of `profile` bank becomes, from a uniform draw `u`. */
export const marginKindFor = (profile: SceneryProfile, u: number): MarginKind => {
  switch (profile) {
    case 'commercial':
    case 'residential':
      return 'wall';
    case 'wetland':
      return u < 0.9 ? 'reed' : 'bare';
    case 'forest':
      return u < 0.55 ? 'lean' : u < 0.95 ? 'reed' : 'bare';
    case 'beach':
      return u < 0.2 ? 'reed' : 'bare';
    default:
      return u < 0.5 ? 'reed' : u < 0.7 ? 'lean' : 'bare';
  }
};

const len = (r: MarginRun): number => r.endMetres - r.startMetres;

/** Share of the non-walled bank that is reed, 0 when it is all walled. */
export const reedShare = (runs: readonly MarginRun[]): number => {
  let reed = 0;
  let open = 0;
  for (const r of runs) {
    if (r.kind === 'wall') continue;
    open += len(r);
    if (r.kind === 'reed') reed += len(r);
  }
  return open > 0 ? reed / open : 0;
};

/**
 * Plan one bank's margin over `lengthMetres`, with `profileAt(alongMetres)`
 * naming the land at a point and `seed` making it this bank's own.
 */
export const planMargin = (
  lengthMetres: number,
  profileAt: (alongMetres: number) => SceneryProfile,
  seed: number,
): MarginRun[] => {
  const runs: { kind: MarginKind; startMetres: number; endMetres: number }[] = [];
  let at = 0;
  let k = 0;
  while (at < lengthMetres) {
    const [lo, hi] = MARGIN_RUN_METRES;
    const end = Math.min(lengthMetres, at + lo + seededRandom(seed + k * 7) * (hi - lo));
    const kind = marginKindFor(profileAt((at + end) / 2), seededRandom(seed + k * 7 + 3));
    runs.push({ kind, startMetres: at, endMetres: end });
    at = end;
    k += 1;
  }
  // AC — at least 40 % reed on the open bank: longest bare, then lean, runs first.
  const candidates = runs
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.kind === 'bare' || r.kind === 'lean')
    .sort((a, b) => (a.r.kind === b.r.kind ? len(b.r) - len(a.r) || a.i - b.i : a.r.kind === 'bare' ? -1 : 1));
  for (const { r } of candidates) {
    if (reedShare(runs) >= MIN_REED_SHARE) break;
    r.kind = 'reed';
  }
  return runs;
};

export interface MarginItem {
  readonly id: string;
  /** Metres along the route. */
  readonly alongMetres: number;
  /** 0 for a piece at the bank's inner edge, 1 a little way up it. */
  readonly inset: number;
  /** Radians a tree tips toward the water; 0 for an upright piece. */
  readonly leanRad: number;
  readonly seed: number;
}

/**
 * The pieces a planned margin puts on the bank: reed-margin pieces end to
 * end with clumps in front on `reed` runs, one leaning tree every 20–60 m on
 * `lean` runs (from the kit trees `treeIdsAt` names for that point, nothing
 * where it names none); with `grassOnBare` (`bank-grass`), grass-margin
 * pieces along `bare` and `lean` runs (long grass under the trees too). Pure.
 */
export const marginItems = (
  runs: readonly MarginRun[],
  treeIdsAt: (alongMetres: number) => readonly string[],
  seed: number,
  opts: { readonly grassOnBare?: boolean; readonly bermOnBare?: boolean } = {},
): MarginItem[] => {
  const out: MarginItem[] = [];
  let s = seed;
  // Its own seed, so the other runs' pieces are the same with the option.
  let g = seed + 7919;
  for (const r of runs) {
    if ((r.kind === 'bare' || r.kind === 'lean') && opts.bermOnBare === true) {
      for (let a = r.startMetres + BERM_PIECE_METRES / 2; a < r.endMetres; a += BERM_PIECE_METRES) {
        out.push({ id: BERM_ID, alongMetres: a, inset: 0, leanRad: 0, seed: 0 });
      }
    }
    if ((r.kind === 'bare' || r.kind === 'lean') && opts.grassOnBare === true) {
      for (let a = r.startMetres + GRASS_PIECE_METRES / 2; a < r.endMetres; a += GRASS_PIECE_METRES) {
        g += 5;
        if (seededRandom(g) < GRASS_GAP_SHARE) continue;
        out.push({ id: GRASS_MARGIN_ID, alongMetres: a, inset: 0, leanRad: 0, seed: g });
      }
    }
    if (r.kind === 'reed') {
      for (let a = r.startMetres + REED_PIECE_METRES / 2; a < r.endMetres; a += REED_PIECE_METRES) {
        s += 5;
        out.push({ id: REED_MARGIN_ID, alongMetres: a, inset: 0, leanRad: 0, seed: s });
      }
      for (let a = r.startMetres + REED_CLUMP_EVERY_METRES / 2; a < r.endMetres; a += REED_CLUMP_EVERY_METRES) {
        s += 5;
        out.push({ id: REED_CLUMP_ID, alongMetres: a, inset: 0, leanRad: 0, seed: s });
      }
    } else if (r.kind === 'lean') {
      const [lo, hi] = LEAN_SPACING_METRES;
      let a = r.startMetres + seededRandom(s + 1) * lo;
      while (a < r.endMetres) {
        s += 5;
        const treeIds = treeIdsAt(a);
        if (treeIds.length === 0) {
          a += lo;
          continue;
        }
        const id = treeIds[Math.floor(seededRandom(s) * treeIds.length) % treeIds.length]!;
        const lean = LEAN_RADIANS[0] + seededRandom(s + 2) * (LEAN_RADIANS[1] - LEAN_RADIANS[0]);
        out.push({ id, alongMetres: a, inset: seededRandom(s + 3), leanRad: lean, seed: s });
        a += lo + seededRandom(s + 4) * (hi - lo);
      }
    }
  }
  return out;
};
