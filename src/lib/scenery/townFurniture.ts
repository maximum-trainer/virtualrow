/**
 * `town-furniture` — the street furniture of a town waterfront: a lamp post
 * every 30 m or so along a residential or commercial bank, a bench facing
 * the water between every third pair of lamps, and a litter bin beside
 * every other bench. The kit has had these three models (f37-f39) since
 * #216, but nothing placed them; a town reach read as a wall and lawn with
 * nobody's things on it.
 *
 * Pure: the plan along one bank, in metres from its start. The placement
 * (`sceneryPlacement.ts`) stands each item in the furniture band behind the
 * bank's edge, `insetMetres` back from the band's inner edge.
 */
import type { SceneryProfile } from '../adapters/routeEnrichmentService';
import { seededRandom } from './seededRandom';

export const TOWN_LAMP_ID = 'f38-lamp-post';
export const TOWN_BENCH_ID = 'f37-park-bench';
export const TOWN_BIN_ID = 'f39-litter-bin';

/** Metres between lamp posts; each one is jittered by up to 1.5 m either way. */
export const TOWN_LAMP_SPACING_M = 30;
const LAMP_JITTER_M = 1.5;
/** A bench between every this many pairs of lamps (≈ 90 m). */
const BENCH_EVERY_GAPS = 3;
/** How far along from its bench a bin stands. */
const BIN_BESIDE_BENCH_M = 1.5;

/** The lamps stand nearest the water, the benches behind them, the bins behind those. */
const INSET_M = { [TOWN_LAMP_ID]: 0.6, [TOWN_BENCH_ID]: 1.6, [TOWN_BIN_ID]: 2.4 } as const;

export interface TownFurnitureItem {
  id: typeof TOWN_LAMP_ID | typeof TOWN_BENCH_ID | typeof TOWN_BIN_ID;
  alongMetres: number;
  /** Metres back from the furniture band's inner edge. */
  insetMetres: number;
  /** A bench turns its seat to the water; a lamp or bin stands square to the bank. */
  facesWater: boolean;
  seed: number;
}

export const isTownProfile = (profile: SceneryProfile): boolean => profile === 'residential' || profile === 'commercial';

const item = (id: TownFurnitureItem['id'], alongMetres: number, seed: number): TownFurnitureItem => ({
  id,
  alongMetres,
  insetMetres: INSET_M[id],
  facesWater: id === TOWN_BENCH_ID,
  seed,
});

export const townFurnitureItems = (
  lengthMetres: number,
  profileAt: (alongMetres: number) => SceneryProfile,
  seed: number,
): TownFurnitureItem[] => {
  if (!(lengthMetres > 0)) return [];
  const out: TownFurnitureItem[] = [];
  const town = (along: number) => along >= 0 && along <= lengthMetres && isTownProfile(profileAt(along));
  let previousLamp: number | null = null;
  let benches = 0;
  for (let k = 0; ; k++) {
    const base = TOWN_LAMP_SPACING_M / 2 + k * TOWN_LAMP_SPACING_M;
    if (base > lengthMetres) break;
    const lampSeed = seed + k * 17;
    const along = Math.min(lengthMetres, base + (seededRandom(lampSeed) - 0.5) * 2 * LAMP_JITTER_M);
    if (!town(along)) {
      previousLamp = null;
      continue;
    }
    // Between this lamp and the one before, every third gap: a bench, and
    // beside every other bench a bin.
    if (previousLamp !== null && (k - 1) % BENCH_EVERY_GAPS === 1) {
      const benchAt = (previousLamp + along) / 2;
      if (town(benchAt)) {
        out.push(item(TOWN_BENCH_ID, benchAt, lampSeed + 5));
        if (benches % 2 === 0 && town(benchAt + BIN_BESIDE_BENCH_M)) {
          out.push(item(TOWN_BIN_ID, benchAt + BIN_BESIDE_BENCH_M, lampSeed + 7));
        }
        benches += 1;
      }
    }
    out.push(item(TOWN_LAMP_ID, along, lampSeed));
    previousLamp = along;
  }
  return out;
};
