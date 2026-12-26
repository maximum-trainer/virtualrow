/**
 * `regional-reeds` (docs/graphics-roadmap.md) — the waterline fringe by
 * climate. `f03-bank-reed-margin` is a northern Phragmites fringe and lined
 * every course in the world; it is the second most placed kit model (after
 * the grass margin). The kit has four more on the same 8.4 m sedge mat
 * (`f03_*` in scripts/scenery_kit/tier_f.py): giant cane, cattails, papyrus
 * and tussock sedge. Placement is unchanged: the fringe's pieces are renamed
 * when the course's scenery is grouped. Pure.
 */
import type { TreeClimate } from './treeClimate';
import { REED_MARGIN_ID } from './waterlineMargin';

const CANE = 'f03-bank-reed-margin-cane';
const CATTAIL = 'f03-bank-reed-margin-cattail';
const PAPYRUS = 'f03-bank-reed-margin-papyrus';
const TUSSOCK = 'f03-bank-reed-margin-tussock';

/** The fringe each climate grows; a climate not named keeps the Phragmites. */
const FRINGE_BY_CLIMATE: Readonly<Partial<Record<TreeClimate, string>>> = {
  mediterranean: CANE,
  arid: CANE,
  'na-east': CATTAIL,
  'na-south': CATTAIL,
  'na-west': CATTAIL,
  'na-pacific': CATTAIL,
  tropical: PAPYRUS,
  'southern-africa': PAPYRUS,
  australia: TUSSOCK,
  'south-america': TUSSOCK,
};

/** The regional fringes in the kit. */
export const REED_FRINGE_VARIANTS: ReadonlySet<string> = new Set([CANE, CATTAIL, PAPYRUS, TUSSOCK]);

/** The kit model a placed `id` draws with on a course in `climate`. */
export const regionalReedId = (id: string, climate: TreeClimate): string =>
  id === REED_MARGIN_ID ? (FRINGE_BY_CLIMATE[climate] ?? id) : id;

/**
 * Each climate's mix of fringes, by weight: its own the most, with the
 * Phragmites and sedge that grow beside it. One species piece after piece
 * stood as a wall along the bank (Rome: 1205 pieces of giant cane, 2-3 m
 * tall); real stands are patchy. Phragmites is native almost everywhere,
 * Australia included. A climate not named keeps the Phragmites alone.
 */
const FRINGE_MIX: Readonly<Partial<Record<TreeClimate, Readonly<Record<string, number>>>>> = {
  mediterranean: { [CANE]: 4, [REED_MARGIN_ID]: 3, [TUSSOCK]: 2 },
  arid: { [CANE]: 5, [TUSSOCK]: 4 },
  'na-east': { [CATTAIL]: 6, [REED_MARGIN_ID]: 3 },
  'na-south': { [CATTAIL]: 6, [REED_MARGIN_ID]: 2, [TUSSOCK]: 1 },
  'na-west': { [CATTAIL]: 5, [TUSSOCK]: 3 },
  'na-pacific': { [CATTAIL]: 6, [REED_MARGIN_ID]: 3 },
  tropical: { [PAPYRUS]: 5, [REED_MARGIN_ID]: 3 },
  'southern-africa': { [PAPYRUS]: 5, [REED_MARGIN_ID]: 3, [TUSSOCK]: 1 },
  australia: { [TUSSOCK]: 5, [REED_MARGIN_ID]: 3 },
  'south-america': { [TUSSOCK]: 5, [REED_MARGIN_ID]: 3, [CATTAIL]: 1 },
};

/** The fringe the piece of `id` at (x, z) grows on a course in `climate`: one of the climate's mix, by where it stands. */
export const regionalReedAt = (id: string, climate: TreeClimate, x: number, z: number): string => {
  if (id !== REED_MARGIN_ID) return id;
  const mix = FRINGE_MIX[climate];
  if (!mix) return regionalReedId(id, climate);
  const entries = Object.entries(mix);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  const h = Math.sin(Math.round(x * 2) * 91.345 + Math.round(z * 2) * 47.853) * 24634.6345;
  let pick = (h - Math.floor(h)) * total;
  for (const [fringe, w] of entries) {
    pick -= w;
    if (pick < 0) return fringe;
  }
  return entries[0]![0];
};
