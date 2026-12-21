/**
 * `osm-terraces` (docs/graphics-roadmap.md) — an OSM building is the kit
 * model stretched to its footprint, width and depth apart from height
 * (`buildingKit.ts`). On the Charles demo half of them came out at least 1.9
 * times wider than tall against the model, a 0.9 m window drawn as a 3 m
 * slot. Most long footprints are a semi-detached pair or a terrace: the kit
 * has `-x2` and `-x3` models of its commonest buildings, two and three side
 * by side along x, and `-x1-d2` .. `-x3-d2`, two such rows back to back
 * for a footprint deep as well (`SCENERY_TERRACE=1 scripts/build_scenery.py`,
 * served from `buildings/terraces/`). A footprint takes the one that
 * stretches it least.
 */
import type { SceneryModelFootprint } from '../utils/sceneryManifest';

/** The kit buildings that have terraces. */
export const TERRACE_KIT_IDS: ReadonlySet<string> = new Set([
  'd-osm-residential-small',
  'd-osm-house-small',
  'd-osm-apartments-small',
  'd-osm-apartments-medium',
]);

const TERRACE_ID = /^(d-osm-[a-z]+-[a-z]+)-x([123])(-d2)?$/;

/** A terrace's kit building, how many stand in a row, and how many rows deep. */
export interface Terrace {
  kit: string;
  count: number;
  rows: number;
}

/** The terrace an id names; null for any other id (and for one house, one row). */
export const terraceOf = (id: string): Terrace | null => {
  const m = TERRACE_ID.exec(id);
  if (!m || !TERRACE_KIT_IDS.has(m[1]!)) return null;
  const count = Number(m[2]);
  const rows = m[3] ? 2 : 1;
  return count * rows > 1 ? { kit: m[1]!, count, rows } : null;
};

/** The id of `count` of a kit building in a row, `rows` rows deep. */
export const terraceId = (kit: string, count: number, rows: number): string =>
  count * rows > 1 ? `${kit}-x${count}${rows > 1 ? '-d2' : ''}` : kit;

/** The footprint of `count` of a kit building along x, `rows` rows deep. */
export const terraceFootprint = (kit: SceneryModelFootprint, count: number, rows = 1): SceneryModelFootprint => {
  const extentX = kit.extentX * count;
  const extentZ = kit.extentZ * rows;
  return {
    ...kit,
    minX: kit.minX * count,
    maxX: kit.maxX * count,
    extentX,
    centreX: kit.centreX * count,
    minZ: kit.minZ * rows,
    maxZ: kit.maxZ * rows,
    extentZ,
    centreZ: kit.centreZ * rows,
    radius: Math.max(extentX, extentZ) / 2,
  };
};

const misfit = (s: number): number => Math.abs(Math.log(s));

/**
 * How many of the kit building to stand in a footprint the model alone
 * would stretch `sx` along its row (x) and `sz` across it, both against its
 * height: `count` in a row, `rows` rows deep, and `turn` when the row should
 * run along the footprint's depth (the model a quarter turned). One house,
 * unless a terrace stretches it less.
 */
export const chooseTerrace = (sx: number, sz: number): { count: number; rows: number; turn: boolean } => {
  let best = { count: 1, rows: 1, turn: false };
  let bestFit = Math.max(misfit(sx), misfit(sz));
  for (const turn of [false, true]) {
    const along = turn ? sz : sx;
    const across = turn ? sx : sz;
    for (const rows of [1, 2]) {
      for (const count of [1, 2, 3]) {
        if (count * rows === 1) continue;
        const fit = Math.max(misfit(along / count), misfit(across / rows));
        if (fit < bestFit - 1e-9) {
          best = { count, rows, turn };
          bestFit = fit;
        }
      }
    }
  }
  return best;
};
