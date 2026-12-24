/**
 * `regional-trees` (docs/graphics-roadmap.md) — the kit trees a course plants
 * follow its climate.
 *
 * The scenery profiles name generic species ("oak", "pine", "ornamental"),
 * and `TREE_SPECIES_MODELS` / `LEAF_TYPE_MODELS` turn them into the same
 * English oak, London plane and eastern white pine everywhere: the Tiber and
 * Lady Bird Lake looked like the Thames. The kit has had the trees of other
 * places for a while (olive, stone pine, live oak, palm, beech, lime, birch,
 * American sycamore, red maple); this picks them by where the course is.
 *
 * Like `sceneryRegion.ts` it reads the route's own midpoint against coarse
 * boxes: offline, deterministic and testable. The boxes decide which trees
 * stand on a bank, not anyone's whereabouts. Pure.
 */
import type { Coordinate } from '../types/index';
import { testSeamsEnabled } from '../deployEnv';

export const TREE_CLIMATES = [
  'oceanic',
  'continental',
  'boreal',
  'mediterranean',
  'na-east',
  'na-south',
  'na-west',
  'na-pacific',
  'tropical',
  'australia',
  'east-asia',
  'southern-africa',
  'arid',
  'south-america',
  'other',
] as const;
export type TreeClimate = (typeof TREE_CLIMATES)[number];

interface Box {
  readonly climate: TreeClimate;
  readonly lat: readonly [number, number];
  readonly lng: readonly [number, number];
}

/**
 * Tested in order, the first box holding the midpoint wins: the narrower
 * climates before the wide ones they sit in.
 */
const BOXES: readonly Box[] = [
  { climate: 'tropical', lat: [-23.5, 23.5], lng: [-180, 180] },
  // Temperate Australia, south of the tropic: Penrith, the Yarra, the Swan.
  { climate: 'australia', lat: [-44, -23.5], lng: [112, 154] },
  // Japan, Korea and eastern China north of the tropic: Toda, the Huangpu.
  { climate: 'east-asia', lat: [23.5, 46], lng: [100, 146] },
  // South Africa south of the tropic: Roodeplaat, Misverstand, the Cape.
  { climate: 'southern-africa', lat: [-35, -23.5], lng: [15, 33] },
  // California and the dry south-west: live oak, sycamore, palm.
  { climate: 'na-west', lat: [23.5, 42], lng: [-125, -114] },
  // The Pacific Northwest, Oregon to British Columbia: Seattle's courses.
  { climate: 'na-pacific', lat: [42, 60], lng: [-135, -116] },
  // The Gulf and the south-east: live oak, palm.
  { climate: 'na-south', lat: [23.5, 33.5], lng: [-114, -75] },
  { climate: 'na-east', lat: [33.5, 52], lng: [-114, -52] },
  // Scandinavia, Finland and the Baltic, and anywhere further north.
  { climate: 'boreal', lat: [57, 72], lng: [4, 60] },
  // The Mediterranean basin: up to the Po's south bank and the Alps' foot.
  { climate: 'mediterranean', lat: [30, 44.5], lng: [-10, 37] },
  // Germany, the Alps, Poland, Czechia, Hungary and the north of Italy.
  { climate: 'continental', lat: [44.5, 57], lng: [6.5, 40] },
  // Britain, Ireland, the Low Countries and France.
  { climate: 'oceanic', lat: [42, 61], lng: [-11, 6.5] },
  // The dry belt north of the tropic and south of the Mediterranean: the
  // Middle East, Iran and Pakistan (Baghdad, Dubai, Isfahan, Lahore), and
  // the Sahara's Nile below 30 degrees (Aswan). Cairo sits on the
  // Mediterranean box's edge and keeps its olives and stone pines.
  { climate: 'arid', lat: [23.5, 37], lng: [37, 75] },
  { climate: 'arid', lat: [23.5, 30], lng: [-18, 37] },
  // The Indo-Gangetic plain north of the tropic (Delhi, Lucknow, Patna):
  // monsoon country, neem and rain tree, so the tropical set.
  { climate: 'tropical', lat: [23.5, 31], lng: [75, 92] },
  // Temperate South America: the Rio de la Plata (Tigre, Montevideo),
  // southern Brazil and central Chile, where eucalyptus, planes and
  // poplars line the water.
  { climate: 'south-america', lat: [-56, -23.5], lng: [-76, -34] },
];

const usable = (c: Coordinate | undefined): c is Coordinate => !!c && Number.isFinite(c.lat) && Number.isFinite(c.lng);

/** The climate at a course's midpoint; `other` without one, or outside every box. */
export const treeClimateFor = (coordinates?: readonly Coordinate[] | null): TreeClimate => {
  const points = (coordinates ?? []).filter(usable);
  const mid = points[Math.floor(points.length / 2)];
  if (!mid) return 'other';
  const box = BOXES.find((b) => mid.lat >= b.lat[0] && mid.lat <= b.lat[1] && mid.lng >= b.lng[0] && mid.lng <= b.lng[1]);
  return box?.climate ?? 'other';
};

/**
 * Per climate, what each generic kit tree becomes. A tree a climate does not
 * list stays as it is; `other` changes nothing.
 */
const SWAPS: Readonly<Record<TreeClimate, Readonly<Record<string, readonly string[]>>>> = {
  oceanic: {
    'e04-english-oak': ['e04-english-oak', 'e16-european-beech'],
    'e01-london-plane': ['e01-london-plane', 'e18-lime-linden', 'e17-horse-chestnut'],
    'e07-eastern-white-pine': ['e08-scots-pine'],
    // The Italian cypress is Mediterranean; Britain's columnar tree is the poplar.
    'e10-italian-cypress': ['e03-lombardy-poplar'],
  },
  // Norway spruce (e37) stands with the Scots pine on central Europe's
  // hill rivers and lakes.
  continental: {
    'e04-english-oak': ['e04-english-oak', 'e16-european-beech', 'e20-field-maple'],
    'e01-london-plane': ['e18-lime-linden', 'e17-horse-chestnut', 'e01-london-plane'],
    'e08-scots-pine': ['e08-scots-pine', 'e37-norway-spruce'],
    'e07-eastern-white-pine': ['e37-norway-spruce', 'e08-scots-pine'],
    'e10-italian-cypress': ['e03-lombardy-poplar', 'e37-norway-spruce'],
  },
  // A Nordic shore is birch, Norway spruce (e37) and Scots pine.
  boreal: {
    'e04-english-oak': ['e19-silver-birch', 'e37-norway-spruce'],
    'e01-london-plane': ['e19-silver-birch', 'e18-lime-linden'],
    'e03-lombardy-poplar': ['e19-silver-birch'],
    'e08-scots-pine': ['e08-scots-pine', 'e37-norway-spruce'],
    'e07-eastern-white-pine': ['e37-norway-spruce', 'e08-scots-pine'],
    'e10-italian-cypress': ['e37-norway-spruce'],
  },
  mediterranean: {
    'e04-english-oak': ['e29-olive', 'e28-mediterranean-stone-pine', 'e04-english-oak'],
    'e01-london-plane': ['e01-london-plane', 'e10-italian-cypress'],
    'e08-scots-pine': ['e28-mediterranean-stone-pine'],
    'e07-eastern-white-pine': ['e28-mediterranean-stone-pine'],
  },
  'na-east': {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e02-weeping-willow'],
    'e04-english-oak': ['e04-english-oak', 'e05-red-maple', 'e24-american-sycamore'],
    'e01-london-plane': ['e24-american-sycamore', 'e05-red-maple'],
    'e08-scots-pine': ['e07-eastern-white-pine'],
    'e10-italian-cypress': ['e07-eastern-white-pine'],
  },
  // Bald cypress (e38) is the tree of the South's rivers and bayous.
  'na-south': {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e02-weeping-willow'],
    'e04-english-oak': ['e27-live-oak', 'e38-bald-cypress', 'e24-american-sycamore'],
    'e01-london-plane': ['e27-live-oak', 'e15-palm'],
    'e03-lombardy-poplar': ['e38-bald-cypress'],
    'e10-italian-cypress': ['e15-palm'],
    'e08-scots-pine': ['e07-eastern-white-pine'],
  },
  'na-west': {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e02-weeping-willow'],
    'e04-english-oak': ['e27-live-oak'],
    'e01-london-plane': ['e24-american-sycamore', 'e15-palm'],
    'e08-scots-pine': ['e07-eastern-white-pine'],
  },
  // Douglas fir (e33) lines Northwest rivers, with bigleaf maple, for
  // which the field maple stands in (both turn yellow).
  'na-pacific': {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e02-weeping-willow'],
    'e04-english-oak': ['e33-douglas-fir', 'e20-field-maple'],
    'e01-london-plane': ['e20-field-maple', 'e33-douglas-fir'],
    'e16-european-beech': ['e33-douglas-fir'],
    'e17-horse-chestnut': ['e20-field-maple', 'e33-douglas-fir'],
    'e18-lime-linden': ['e20-field-maple'],
    'e08-scots-pine': ['e33-douglas-fir'],
    'e07-eastern-white-pine': ['e33-douglas-fir'],
    'e10-italian-cypress': ['e33-douglas-fir'],
  },
  // The rain tree (e32) is the broad shade tree of tropical riverbanks;
  // every temperate broadleaf becomes it, the palm or the live oak.
  tropical: {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e32-rain-tree'],
    'e04-english-oak': ['e32-rain-tree', 'e15-palm', 'e27-live-oak'],
    'e01-london-plane': ['e32-rain-tree', 'e15-palm'],
    'e16-european-beech': ['e32-rain-tree', 'e27-live-oak'],
    'e17-horse-chestnut': ['e32-rain-tree'],
    'e18-lime-linden': ['e32-rain-tree', 'e15-palm'],
    'e20-field-maple': ['e32-rain-tree'],
    'e05-red-maple': ['e32-rain-tree', 'e15-palm'],
    'e24-american-sycamore': ['e32-rain-tree'],
    'e06-white-birch': ['e15-palm'],
    'e19-silver-birch': ['e15-palm'],
    'e03-lombardy-poplar': ['e15-palm'],
    'e10-italian-cypress': ['e15-palm'],
    'e08-scots-pine': ['e15-palm'],
    'e07-eastern-white-pine': ['e15-palm'],
  },
  // The river red gum (e34) lines Australia's rivers; every European
  // broadleaf becomes it. Willows (the Yarra's, the Nepean's) and pines
  // (radiata plantations) stay.
  australia: {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e34-river-red-gum'],
    'e04-english-oak': ['e34-river-red-gum'],
    'e01-london-plane': ['e34-river-red-gum'],
    'e16-european-beech': ['e34-river-red-gum'],
    'e17-horse-chestnut': ['e34-river-red-gum'],
    'e18-lime-linden': ['e34-river-red-gum'],
    'e20-field-maple': ['e34-river-red-gum'],
    'e05-red-maple': ['e34-river-red-gum'],
    'e24-american-sycamore': ['e34-river-red-gum'],
  },
  // Zelkova (e35, keyaki) lines East Asian rivers and avenues. The plane
  // stays beside it (Shanghai's avenues are planes), and so do willows
  // and pines.
  'east-asia': {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e02-weeping-willow'],
    'e04-english-oak': ['e35-japanese-zelkova'],
    'e01-london-plane': ['e35-japanese-zelkova', 'e01-london-plane'],
    'e16-european-beech': ['e35-japanese-zelkova'],
    'e17-horse-chestnut': ['e35-japanese-zelkova'],
    'e18-lime-linden': ['e35-japanese-zelkova'],
    'e20-field-maple': ['e35-japanese-zelkova', 'e05-red-maple'],
    'e24-american-sycamore': ['e35-japanese-zelkova'],
    // The Japanese cedar's place; the zelkova stands in, as for the broadleaves.
    'e10-italian-cypress': ['e35-japanese-zelkova'],
  },
  // The umbrella thorn (e36) is low and flat; the gums (e34), planted all
  // over South Africa, give the banks their height. Willows and pines stay.
  'southern-africa': {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e36-umbrella-thorn'],
    'e04-english-oak': ['e36-umbrella-thorn', 'e34-river-red-gum'],
    'e01-london-plane': ['e34-river-red-gum', 'e36-umbrella-thorn'],
    'e16-european-beech': ['e36-umbrella-thorn'],
    'e17-horse-chestnut': ['e36-umbrella-thorn', 'e34-river-red-gum'],
    'e18-lime-linden': ['e34-river-red-gum'],
    'e20-field-maple': ['e36-umbrella-thorn'],
    'e05-red-maple': ['e36-umbrella-thorn'],
    'e24-american-sycamore': ['e34-river-red-gum'],
  },
  // Date palms along the water, olives and thorn trees behind: no
  // temperate broadleaf in the dry belt.
  arid: {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e36-umbrella-thorn'],
    'e04-english-oak': ['e15-palm', 'e29-olive', 'e36-umbrella-thorn'],
    'e01-london-plane': ['e15-palm', 'e36-umbrella-thorn'],
    'e16-european-beech': ['e29-olive'],
    'e17-horse-chestnut': ['e15-palm'],
    'e18-lime-linden': ['e15-palm', 'e29-olive'],
    'e20-field-maple': ['e36-umbrella-thorn'],
    'e05-red-maple': ['e36-umbrella-thorn'],
    'e24-american-sycamore': ['e15-palm'],
    'e08-scots-pine': ['e28-mediterranean-stone-pine'],
    'e07-eastern-white-pine': ['e28-mediterranean-stone-pine'],
  },
  // Planted eucalyptus, planes and Lombardy poplars along the Lujan and
  // the Plata; the willows stay.
  'south-america': {
    // Pollarding is European: here the riverside willow grows unpruned, or the river's own tree.
    'e12-pollarded-willow': ['e02-weeping-willow'],
    'e04-english-oak': ['e34-river-red-gum', 'e01-london-plane', 'e03-lombardy-poplar'],
    'e01-london-plane': ['e01-london-plane', 'e34-river-red-gum'],
    'e16-european-beech': ['e34-river-red-gum'],
    'e17-horse-chestnut': ['e01-london-plane'],
    'e18-lime-linden': ['e34-river-red-gum', 'e03-lombardy-poplar'],
    'e20-field-maple': ['e34-river-red-gum'],
    'e05-red-maple': ['e34-river-red-gum'],
  },
  other: {},
};

/** `ids` as `climate` plants them: each swapped for its local trees, in order, once each. */
export const regionalTreeIds = (ids: readonly string[], climate: TreeClimate): string[] => {
  const swaps = SWAPS[climate];
  return [...new Set(ids.flatMap((id) => swaps[id] ?? [id]))];
};

/**
 * `ground-climate` — how dry a climate's summer grass is, 0 (lush, rain all
 * year) to 1 (straw). The bank shader dries its grass toward straw by it.
 * The Mediterranean, California, Australia and the South African veld burn
 * brown by midsummer; the Gulf coast only a little.
 */
const GROUND_DRYNESS: Readonly<Record<TreeClimate, number>> = {
  oceanic: 0,
  continental: 0,
  boreal: 0,
  mediterranean: 0.45,
  'na-east': 0,
  'na-south': 0.15,
  'na-west': 0.55,
  'na-pacific': 0,
  tropical: 0,
  australia: 0.6,
  'east-asia': 0,
  'southern-africa': 0.65,
  arid: 0.8,
  'south-america': 0.1,
  other: 0,
};

export const groundDrynessFor = (climate: TreeClimate): number => GROUND_DRYNESS[climate];

/**
 * The lab's `GFX_CLIMATE`: `window.__ROWER3D_CLIMATE` rides a recorded course
 * as another climate, for the regions no recorded course is in (Australia,
 * East Asia, southern Africa). A test seam: undefined without
 * `__PLAYWRIGHT_TESTING`, in production, or for a climate it does not know.
 */
export const climateOverride = (win: unknown = globalThis.window): TreeClimate | undefined => {
  if (!testSeamsEnabled(win) || typeof win !== 'object' || win === null) return undefined;
  const raw: unknown = Reflect.get(win, '__ROWER3D_CLIMATE');
  return TREE_CLIMATES.find((c) => c === raw);
};
