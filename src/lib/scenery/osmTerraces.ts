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

/**
 * The flat-roofed and shed kit buildings, which need no built row: the kit
 * building repeated side by side is the same geometry (sheds in a row make
 * a northlight sawtooth, as sheds do). Up to `REPEAT_MAX_COUNT` along and
 * `REPEAT_MAX_ROWS` deep.
 */
export const REPEATED_KIT_IDS: ReadonlySet<string> = new Set([
  'd-osm-residential-medium',
  'd-osm-house-medium',
  'd-osm-residential-large',
  'd-osm-commercial-small',
  'd-osm-commercial-medium',
  'd-osm-commercial-large',
  'd-osm-apartments-large',
  'd-osm-industrial-small',
  'd-osm-industrial-medium',
  'd-osm-industrial-large',
]);
export const REPEAT_MAX_COUNT = 4;
export const REPEAT_MAX_ROWS = 3;
/**
 * A large-band kit building (a slab, a tower block) costs thousands of
 * triangles a copy: twelve of them for one footprint added 0.45 ms to the
 * cockpit shot (reports/gfx/ot3). Two by two at most.
 */
export const REPEAT_MAX_LARGE = 2;
/** How far repeated copies overlap, so their walls meet under the parapets' overhang. */
export const REPEAT_OVERLAP = 1.04;

/** The kit buildings that have terraces. */
export const TERRACE_KIT_IDS: ReadonlySet<string> = new Set([
  'd-osm-residential-small',
  'd-osm-house-small',
  'd-osm-apartments-small',
  'd-osm-apartments-medium',
]);

// `regional-roofs` adds a roof form to a gabled row: `-x2-d2-hip`; `house-porches` a `-porch`,
// `house-shutters` a `-shutters`, `row-dormers` a `-dormers`, `more-dormers` a `-sheds`.
const TERRACE_ID = /^(d-osm-[a-z]+-[a-z]+)-x([123])(-d2)?(?:-(?:hip|low|steep|gambrel))?(?:-porch|-shutters|-dormers|-sheds)?$/;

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
 *
 * `aspect` is the model's own width over its depth (`terrace-turn-fit`):
 * turned, the footprint's depth runs along the model's width, so its stretch
 * there is `sz / aspect`, and across `sx * aspect`. At 1 (the default) the
 * turned row was measured as if the model were square, and a 12 m by 8 m
 * shop stood seven narrow copies down a 35 m side.
 */
export const chooseTerrace = (
  sx: number,
  sz: number,
  maxCount = 3,
  maxRows = 2,
  aspect = 1,
): { count: number; rows: number; turn: boolean } => {
  // The worst axis first; between equals, the one that fits the other better.
  const better = (a: number, b: number, than: readonly [number, number]): boolean => {
    const worst = Math.max(misfit(a), misfit(b));
    if (worst < than[0] - 1e-9) return true;
    return worst <= than[0] + 1e-9 && misfit(a) + misfit(b) < than[1] - 1e-9;
  };
  const fit = (a: number, b: number): [number, number] => [Math.max(misfit(a), misfit(b)), misfit(a) + misfit(b)];
  let best = { count: 1, rows: 1, turn: false };
  let bestFit = fit(sx, sz);
  for (const turn of [false, true]) {
    const along = turn ? sz / aspect : sx;
    const across = turn ? sx * aspect : sz;
    for (let rows = 1; rows <= maxRows; rows += 1) {
      for (let count = 1; count <= maxCount; count += 1) {
        if (count * rows === 1) continue;
        if (better(along / count, across / rows, bestFit)) {
          best = { count, rows, turn };
          bestFit = fit(along / count, across / rows);
        }
      }
    }
  }
  return best;
};
