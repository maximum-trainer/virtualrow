/**
 * #712 FR7, #725 FR10 — one table from OSM land cover to what the ride draws.
 *
 * Each row maps a `landuse` / `natural` / `leisure` / `wetland` tag to two
 * things: the scenery profile the bank's placement and ground read (the same
 * answer `mapOsmTagsToSceneryProfile` gives for that tag alone, pinned by
 * test), and the shoreline biome the strip of bank at the water's edge is
 * drawn as: grass, reed, gravel, sand or rock.
 *
 * Lookup falls back `specific → parent → bank-default`: `natural=bare_rock`
 * is a specific row; a `natural` value the table does not list takes the
 * `natural=*` parent row; a tag bag with none of the four keys is the bank
 * default (grass, `fallback`). An unknown value is logged once per route id,
 * so a gap in the table shows up without flooding the console.
 */
import type { SceneryProfile } from '../types/index';

export type ShoreBiome = 'grass' | 'reed' | 'gravel' | 'sand' | 'rock' | 'mud';
export const SHORE_BIOMES: readonly ShoreBiome[] = ['grass', 'reed', 'gravel', 'sand', 'rock', 'mud'];
/** One character a biome in a packed shoreline string (`shoreBiomes.ts`). */
export const SHORE_CODE: Record<ShoreBiome, string> = { grass: 'g', reed: 'r', gravel: 'v', sand: 's', rock: 'k', mud: 'm' };
export const SHORE_FROM_CODE: Record<string, ShoreBiome> = { g: 'grass', r: 'reed', v: 'gravel', s: 'sand', k: 'rock', m: 'mud' };

/** The keys the table reads, most specific first: `wetland=reedbed` beats `natural=wetland`. */
export const BIOME_KEYS = ['wetland', 'natural', 'landuse', 'leisure'] as const;
export type BiomeKey = (typeof BIOME_KEYS)[number];

export interface BiomeRow {
  readonly profile: SceneryProfile;
  readonly shore: ShoreBiome;
}

/** `key=value` rows, and a `key=*` parent row per key. */
export const BIOME_MAP: Readonly<Record<string, BiomeRow>> = {
  // wetland=* refines natural=wetland
  'wetland=reedbed': { profile: 'wetland', shore: 'reed' },
  'wetland=marsh': { profile: 'wetland', shore: 'reed' },
  'wetland=swamp': { profile: 'wetland', shore: 'reed' },
  'wetland=saltmarsh': { profile: 'wetland', shore: 'reed' },
  'wetland=wet_meadow': { profile: 'wetland', shore: 'grass' },
  'wetland=tidalflat': { profile: 'wetland', shore: 'mud' },
  'wetland=*': { profile: 'wetland', shore: 'reed' },
  // natural=*
  'natural=wood': { profile: 'woodland', shore: 'grass' },
  'natural=scrub': { profile: 'scrub', shore: 'grass' },
  'natural=heath': { profile: 'scrub', shore: 'grass' },
  'natural=grassland': { profile: 'scrub', shore: 'grass' },
  'natural=wetland': { profile: 'wetland', shore: 'reed' },
  'natural=mud': { profile: 'fallback', shore: 'mud' },
  'natural=beach': { profile: 'beach', shore: 'sand' },
  'natural=sand': { profile: 'beach', shore: 'sand' },
  'natural=dune': { profile: 'fallback', shore: 'sand' },
  'natural=shingle': { profile: 'fallback', shore: 'gravel' },
  'natural=scree': { profile: 'fallback', shore: 'rock' },
  'natural=bare_rock': { profile: 'fallback', shore: 'rock' },
  'natural=rock': { profile: 'fallback', shore: 'rock' },
  'natural=stone': { profile: 'fallback', shore: 'rock' },
  'natural=cliff': { profile: 'fallback', shore: 'rock' },
  'natural=*': { profile: 'fallback', shore: 'grass' },
  // landuse=*
  'landuse=forest': { profile: 'woodland', shore: 'grass' },
  'landuse=scrub': { profile: 'scrub', shore: 'grass' },
  'landuse=heath': { profile: 'scrub', shore: 'grass' },
  'landuse=residential': { profile: 'residential', shore: 'grass' },
  'landuse=commercial': { profile: 'commercial', shore: 'gravel' },
  'landuse=industrial': { profile: 'commercial', shore: 'gravel' },
  'landuse=port': { profile: 'fallback', shore: 'gravel' },
  'landuse=railway': { profile: 'fallback', shore: 'gravel' },
  'landuse=quarry': { profile: 'fallback', shore: 'gravel' },
  'landuse=allotments': { profile: 'parkland', shore: 'grass' },
  'landuse=cemetery': { profile: 'parkland', shore: 'grass' },
  'landuse=orchard': { profile: 'orchard', shore: 'grass' },
  'landuse=vineyard': { profile: 'orchard', shore: 'grass' },
  'landuse=farmland': { profile: 'farmland', shore: 'grass' },
  'landuse=grass': { profile: 'farmland', shore: 'grass' },
  'landuse=meadow': { profile: 'farmland', shore: 'grass' },
  'landuse=*': { profile: 'fallback', shore: 'grass' },
  // leisure=*
  'leisure=park': { profile: 'parkland', shore: 'grass' },
  'leisure=garden': { profile: 'parkland', shore: 'grass' },
  'leisure=recreation_ground': { profile: 'parkland', shore: 'grass' },
  'leisure=golf_course': { profile: 'parkland', shore: 'grass' },
  'leisure=common': { profile: 'parkland', shore: 'grass' },
  'leisure=beach_resort': { profile: 'fallback', shore: 'sand' },
  'leisure=marina': { profile: 'fallback', shore: 'gravel' },
  'leisure=slipway': { profile: 'fallback', shore: 'gravel' },
  'leisure=*': { profile: 'fallback', shore: 'grass' },
};

/** What a tag bag with none of the table's keys is drawn as. */
export const BANK_DEFAULT: BiomeRow = { profile: 'fallback', shore: 'grass' };

export type BiomeMatch = BiomeRow & { readonly level: 'specific' | 'parent' | 'default'; readonly tag?: string };

const logged = new Set<string>();
/** For tests: forget which unknown tags were already logged. */
export const resetBiomeLog = (): void => logged.clear();

/**
 * The biome a tag bag stands for. The first key (in {@link BIOME_KEYS}
 * order) whose value has its own row wins; otherwise the first key present
 * takes its parent row; otherwise the bank default. `routeId` scopes the
 * log of unknown values.
 */
export const biomeForTags = (
  tags: Record<string, string> = {},
  routeId = '',
  log: (message: string) => void = (m) => console.info(m),
): BiomeMatch => {
  for (const key of BIOME_KEYS) {
    const value = tags[key];
    if (value === undefined) continue;
    const row = BIOME_MAP[`${key}=${value}`];
    if (row) return { ...row, level: 'specific', tag: `${key}=${value}` };
  }
  for (const key of BIOME_KEYS) {
    const value = tags[key];
    if (value === undefined) continue;
    const once = `${routeId}|${key}=${value}`;
    if (!logged.has(once)) {
      logged.add(once);
      log(`[biomeMap] route ${routeId || '?'}: no row for ${key}=${value}; using ${key}=*`);
    }
    return { ...BIOME_MAP[`${key}=*`]!, level: 'parent', tag: `${key}=*` };
  }
  return { ...BANK_DEFAULT, level: 'default' };
};
