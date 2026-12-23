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
