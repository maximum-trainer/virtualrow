/**
 * #847 FR3, FR4, FR5, FR6, FR10 — how a tree's leaves are coloured.
 *
 * The kit's tier-e trees carry physically linear leaf colours that ACES
 * crushes to black, which the blanket `VEGETATION_ALBEDO_GAIN` (3.5×) used to
 * lift: every species to one brightness, every tree to one green. Here the
 * crown keeps its species' own hue but is brought to a display-referred
 * brightness (FR5), and each tree is then nudged in hue and value by a
 * stable seed from where it stands (FR3): neighbours in a clump stay close,
 * trees a few hundred metres apart differ. The shadowed side of a crown
 * turns cooler, not just darker (FR5), a soft rim lights its edge against
 * the sky (FR10), and the season tints the lot (FR4). The sprite flora uses
 * the same season curve, so a tree does not change colour at the LOD seam
 * (FR6).
 *
 * The functions are the CPU twins of `VEGETATION_WGSL`; tests pin both.
 * Trunks keep the old gain (`VEGETATION_ALBEDO_GAIN`, NFR3).
 */

type Rgb = readonly [number, number, number];

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASONS: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];
/** D4-a — today's look. */
export const DEFAULT_SEASON: Season = 'summer';
export const seasonIndex = (s: Season | string | undefined): number => {
  const i = s === undefined ? -1 : SEASONS.indexOf(s as Season);
  return i >= 0 ? i : SEASONS.indexOf(DEFAULT_SEASON);
};

/**
 * #1185 FR5 — the natural season for `date` at latitude `lat`:
 * - Tropical band (|lat| < 15°) is always summer.
 * - Northern hemisphere: Mar–May spring, Jun–Aug summer, Sep–Nov autumn, Dec–Feb winter.
 * - Southern hemisphere: reversed.
 *
 * Month is read from `date.getMonth()` (0..11, local time) so a northern rower
 * on 10 December gets winter, and a southern one gets summer.
 */
export const seasonFor = (date: Date, lat: number): Season => {
  if (Math.abs(lat) < 15) return 'summer';
  // UTC month so the season does not depend on the machine's time zone.
  const month = date.getUTCMonth();
  // Northern ordering for Mar..May / Jun..Aug / Sep..Nov / Dec..Feb.
  const northern: Season =
    month >= 2 && month <= 4
      ? 'spring'
      : month >= 5 && month <= 7
        ? 'summer'
        : month >= 8 && month <= 10
          ? 'autumn'
          : 'winter';
  if (lat >= 0) return northern;
  // Southern hemisphere: spring↔autumn, summer↔winter.
  if (northern === 'spring') return 'autumn';
  if (northern === 'autumn') return 'spring';
  if (northern === 'summer') return 'winter';
  return 'summer';
};

/**
 * #1185 FR5 — what the rower picks; `auto` means "resolve from today and the
 * route's latitude". A route's own `scenery.season` wins over `auto` so an
 * authored scene is not overridden by the date.
 */
export type SeasonChoice = Season | 'auto';
export const SEASON_CHOICES: readonly SeasonChoice[] = ['auto', ...SEASONS];
export const isSeasonChoice = (v: unknown): v is SeasonChoice =>
  v === 'auto' || (typeof v === 'string' && (SEASONS as readonly string[]).includes(v));

/**
 * Kit trees that keep their crowns in winter (conifers, cypress, palm, reeds,
 * and since #1185 the evergreen broadleaves and the stone pine, which used to
 * drop their leaves with the oaks), and the bank's reed margin, reed
 * stands and grass tufts (as leaf cards they would otherwise thin to twigs).
 */
export const EVERGREEN_KIT_IDS: readonly string[] = [
  'e07-eastern-white-pine',
  'e08-scots-pine',
  'e10-italian-cypress',
  'e11-reed-bed-clump',
  'e15-palm',
  'f03-bank-reed-margin',
  'f03-bank-reed-margin-cane',
  'f03-bank-reed-margin-cattail',
  'f03-bank-reed-margin-papyrus',
  'f03-bank-reed-margin-tussock',
  'f18-grass-tuft-clump',
  'f20-reed-stand',
  'f48-grass-margin',
  'f48-grass-margin-b',
  'f48-grass-margin-c',
  'e27-live-oak',
  'e32-rain-tree',
  'e34-river-red-gum',
  'e33-douglas-fir',
  'e37-norway-spruce',
  'e28-mediterranean-stone-pine',
  'e29-olive',
  'e31-woodland-block-coniferous',
];

/** #1185 FR4 — kit conifers, whose needles sit in {@link CONIFER_BG_RANGE}. */
export const CONIFER_KIT_IDS: readonly string[] = [
  'e07-eastern-white-pine',
  'e08-scots-pine',
  'e10-italian-cypress',
  'e28-mediterranean-stone-pine',
  'e31-woodland-block-coniferous',
  'e33-douglas-fir',
  'e37-norway-spruce',
];
/** #1185 FR4 — blue/green ratio of a conifer's needles: a natural green, not teal. */
export const CONIFER_BG_RANGE: readonly [number, number] = [0.45, 0.7];
/** #1185 FR4 — blue/green ratio of a deciduous tree's summer leaves. */
export const DECIDUOUS_BG_RANGE: readonly [number, number] = [0.3, 0.65];

/**
 * #1185 FR2 — what a kit material is, from what the asset pipeline wrote:
 * `extras.leaf` first, then the name's prefix (`leaf:` foliage, `bark:` or
 * `trunk:` wood). `undefined` when the material says neither, and the
 * caller falls back to {@link isLeafColour}.
 */
export const materialLeafRole = (
  name: string | undefined,
  extras: { readonly leaf?: unknown } | undefined,
): 'leaf' | 'wood' | undefined => {
  if (extras && typeof extras.leaf === 'boolean') return extras.leaf ? 'leaf' : 'wood';
  if (name?.startsWith('leaf:')) return 'leaf';
  if (name?.startsWith('bark:') || name?.startsWith('trunk:')) return 'wood';
  return undefined;
};

/** Per-vertex material code in the third UV lane (`sceneryMesh`): 2 a deciduous leaf, 3 an evergreen one. */
export const LEAF_CODE_DECIDUOUS = 2;
export const LEAF_CODE_EVERGREEN = 3;
/**
 * `foliage-cards` — a leaf-cluster card: an alpha-tested quad cut from the
 * leaf atlas (`scripts/build-tree-cards.mjs`). The merge marks its vertices
 * {@link LEAF_CARD_MARK}; the vegetation look then codes them the leaf code
 * plus {@link LEAF_CARD_CODE_OFFSET} (6 deciduous, 7 evergreen), past the
 * scull's blade (4) and loom (5).
 */
export const LEAF_CARD_CODE_OFFSET = 4;
export const LEAF_CARD_MARK = 6;

/** Whether a material is a leaf card (`extras.card`, set by the card-tree builder). */
export const materialLeafCard = (extras: { readonly leaf?: unknown; readonly card?: unknown } | undefined): boolean => extras?.card === true;

const lum = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Is this authored colour foliage? Green leads both red and blue. */
export const isLeafColour = ([r, g, b]: Rgb): boolean => g > r * 1.05 && g > b * 1.05;

/** Linear luminance a crown is brought to before shading (display-referred after ACES). */
export const CROWN_LUMINANCE = 0.2;

/** FR5 — the crown colour: the species' authored hue at {@link CROWN_LUMINANCE}. */
/**
 * `species-tone` — the brightness a species' crown is brought to: every crown
 * at {@link CROWN_LUMINANCE} made an oak, a birch and a spruce one green. The
 * kit's own colours say which is darker; the spread is eased and kept inside
 * the per-tree jitter's range, so a tree still differs from its neighbour.
 */
export const speciesLuminance = (authored: Rgb): number =>
  Math.min(0.245, Math.max(0.145, CROWN_LUMINANCE * (Math.max(lum(authored), 1e-4) / 0.45) ** 0.6));

export const crownColour = (authored: Rgb, luminance = CROWN_LUMINANCE): [number, number, number] => {
  const k = luminance / Math.max(lum(authored), 1e-4);
  return [authored[0] * k, authored[1] * k, authored[2] * k];
};

/**
 * `bark-natural` — a trunk's colour. The kit writes bark as its sRGB hex
 * (oak `#5A4A3A` → 0.35), which the old {@link VEGETATION_ALBEDO_GAIN} path read
 * as linear light and lifted 3.5×: a luminance near 1, five times its own crown,
 * which the tone map turned into glowing orange poles. Here the hex is decoded
 * to linear, desaturated by half (decoding raises the channel ratios), given a
 * little gain and held in [{@link BARK_LUMA_MIN}, {@link BARK_LUMA_MAX}]: real
 * bark albedos, oak dark under its crown, plane and birch pale. Tuned in the
 * lab against the bank shots (reports/gfx/bark1-4). Pure.
 */
export const BARK_GAIN = 1.25;
export const BARK_SATURATION = 0.5;
export const BARK_LUMA_MIN = 0.06;
export const BARK_LUMA_MAX = 0.45;
const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const barkColour = (authored: Rgb): [number, number, number] => {
  const linear: Rgb = [srgbToLinear(authored[0]), srgbToLinear(authored[1]), srgbToLinear(authored[2])];
  const l = lum(linear);
  const target = Math.min(BARK_LUMA_MAX, Math.max(BARK_LUMA_MIN, l * BARK_GAIN));
  if (l < 1e-6) return [target, target, target];
  const k = target / l;
  return [
    (l + (linear[0] - l) * BARK_SATURATION) * k,
    (l + (linear[1] - l) * BARK_SATURATION) * k,
    (l + (linear[2] - l) * BARK_SATURATION) * k,
  ];
};

const hash = (x: number, z: number): number => {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Metres across which a clump shares most of its jitter. */
export const CLUMP_M = 40;
/**
 * Largest value change, as a share. #1185 FR1 narrowed this from 0.5 (±50 %,
 * which drove oaks near-black next to pale neighbours) to ±18 %: the hue jitter
 * still breaks a row of one green, without a luminance cliff.
 */
export const JITTER_VALUE = 0.18;
/** Largest hue swing toward yellow or blue, as a share of the channel. */
export const JITTER_HUE = 0.14;

/**
 * #1185 FR1 — a post-jitter luminance floor and ceiling in linear-light. A
 * crown whose jittered luma falls outside is pulled back to the nearest
 * bound by a uniform channel scale, keeping its hue. Chosen so the span
 * covers the authored CROWN_LUMINANCE (0.2) with room for the ±18 % jitter
 * and clamps anything beyond — no black crowns, no over-bright ones.
 */
export const JITTER_LUMA_MIN = 0.14;
export const JITTER_LUMA_MAX = 0.26;

/** FR3 — a tree at (x, z): seed in −1..1, mostly from its clump, partly its own. */
export const treeSeed = (x: number, z: number): number =>
  (hash(Math.floor(x / CLUMP_M), Math.floor(z / CLUMP_M)) * 0.65 + hash(x, z) * 0.35) * 2 - 1;

/**
 * FR3 — `crown` nudged by `seed`: warmer and lighter one way, cooler and
 * darker the other. #1185 FR1 bounds the post-jitter linear luminance to
 * {@link JITTER_LUMA_MIN}..{@link JITTER_LUMA_MAX} so neighbours stay within
 * ±25 % of the species mean. The clamp is a uniform scale so the hue
 * jitter is preserved.
 */
export const jitterCrown = (crown: Rgb, seed: number): [number, number, number] => {
  const v = 1 + seed * JITTER_VALUE;
  const r = crown[0] * v * (1 + seed * JITTER_HUE);
  const g = crown[1] * v;
  const b = crown[2] * v * (1 - seed * JITTER_HUE);
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (l <= 0) return [r, g, b];
  const k = l < JITTER_LUMA_MIN ? JITTER_LUMA_MIN / l : l > JITTER_LUMA_MAX ? JITTER_LUMA_MAX / l : 1;
  return [r * k, g * k, b * k];
};

const mix = (a: Rgb, b: Rgb, t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

export const AUTUMN_AMBER: Rgb = [0.42, 0.2, 0.04];
export const AUTUMN_RED: Rgb = [0.4, 0.09, 0.04];
export const WINTER_BROWN: Rgb = [0.32, 0.24, 0.15];
/** #1185 — how far a bare winter crown moves from its own grey to {@link WINTER_BROWN}. */
export const WINTER_BROWN_MIX = 0.85;
/**
 * Share of a deciduous crown still on the tree in winter. #1185 GPU check:
 * the old 0.25, dropped per screen pixel, drew as a dotted screen door; the
 * crown now thins in world-space cells of {@link WINTER_CELL_M} (twig
 * clusters with sky between), so a larger share still reads as bare.
 */
export const WINTER_LEAF_SHARE = 0.3;
/** #1185 — edge of a winter crown's keep/drop cell, metres. */
export const WINTER_CELL_M = 0.9;
/**
 * #1185 — beyond these distances (metres) a winter crown fills back in to a
 * solid twig haze: cells smaller than a pixel would shimmer, and a bare wood
 * reads as a brown-grey mass from afar.
 */
export const WINTER_FILL_NEAR_M = 160;
export const WINTER_FILL_FAR_M = 450;

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** #1185 — the cell hash a winter crown fragment at `p` (world metres) draws against. */
export const winterCellHash = (p: Rgb): number => {
  // #1185 — an integer hash: a sin() hash of cell indices in the thousands
  // loses its precision in f32 on the GPU and kept nearly every cell.
  const cx = Math.floor(p[0] / WINTER_CELL_M) | 0;
  const cy = Math.floor(p[1] / WINTER_CELL_M) | 0;
  const cz = Math.floor(p[2] / WINTER_CELL_M) | 0;
  let h = (Math.imul(cx, 0x8da6b343) ^ Math.imul(cy, 0xd8163841) ^ Math.imul(cz, 0xcb1ab31f)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967295;
};

/**
 * #1185 — does a deciduous winter crown keep its fragment at world position
 * `p`, `dist` metres from the camera? One answer for a whole cell, so the
 * crown breaks into twig clusters, not a per-pixel dot pattern.
 */
export const winterLeafKept = (p: Rgb, dist: number): boolean =>
  winterCellHash(p) <= WINTER_LEAF_SHARE + (1 - WINTER_LEAF_SHARE) * smoothstep(WINTER_FILL_NEAR_M, WINTER_FILL_FAR_M, dist);

/**
 * #1185 GPU check — spring as a channel gain toward a lighter, yellower
 * green, mixed in by {@link SPRING_MIX}. The old 1.25/1.12/0.8 at 0.6 moved a
 * crown by a few RGB steps after ACES: spring read as summer.
 */
export const SPRING_CROWN: Rgb = [1.5, 1.28, 0.55];
export const SPRING_MIX = 0.85;

/**
 * #1185 GPU check — leaves pass light, so a crown is never as dark as a
 * solid. Its own shadow is held to {@link FOLIAGE_SHADOW_STRENGTH}, the
 * ambient reads the sky over most of the crown, not the ground, and the
 * total never falls under {@link FOLIAGE_MIN_SHADE}. The nearest crowns
 * measured luma ~35/255 on the laptop before this.
 */
export const FOLIAGE_SHADOW_STRENGTH = 0.35;
export const FOLIAGE_MIN_SHADE = 0.62;
export const AMBIENT_GROUND: Rgb = [0.22, 0.2, 0.18];
export const AMBIENT_SKY: Rgb = [0.42, 0.46, 0.52];

/**
 * #1185 — the light on a crown fragment: normal's `nY`, `halfLambert` to the
 * sun, `sunLit` from the shadow map (0..1). The scalar sun gain matches the
 * solid shading's `halfLambert² · 0.75`.
 */
export const foliageShade = (nY: number, halfLambert: number, sunLit: number): [number, number, number] => {
  const sky = Math.max(0, Math.min(1, nY * 0.25 + 0.75));
  const leafSun = 1 + (Math.max(0, Math.min(1, sunLit)) - 1) * FOLIAGE_SHADOW_STRENGTH;
  const sun = halfLambert * halfLambert * 0.75 * leafSun;
  return [0, 1, 2].map((i) => Math.max(AMBIENT_GROUND[i]! + (AMBIENT_SKY[i]! - AMBIENT_GROUND[i]!) * sky + sun, FOLIAGE_MIN_SHADE)) as [number, number, number];
};

/**
 * FR4 — `crown` in `season`. Spring is a fresher yellow-green, autumn turns
 * amber to red with the seed, winter browns and thins a deciduous crown
 * (the shader drops all but {@link WINTER_LEAF_SHARE} of its fragments) and
 * dulls an evergreen one. Summer is the identity.
 */
export const seasonalCrown = (crown: Rgb, season: number, seed: number, evergreen: boolean): [number, number, number] => {
  const l = lum(crown);
  if (season === 0) return mix(crown, [crown[0] * SPRING_CROWN[0] + 0.03, crown[1] * SPRING_CROWN[1], crown[2] * SPRING_CROWN[2]], SPRING_MIX);
  if (season === 2) {
    if (evergreen) return mix(crown, [crown[0] * 1.1, crown[1] * 0.95, crown[2] * 0.85], 0.3);
    const turned = mix(AUTUMN_AMBER, AUTUMN_RED, seed * 0.5 + 0.5);
    const k = Math.max(l, 0.12) / lum(turned);
    return mix(crown, [turned[0] * k, turned[1] * k, turned[2] * k], 0.85);
  }
  if (season === 3) {
    const grey: Rgb = [l, l, l];
    return evergreen ? mix(crown, grey, 0.35) : mix(grey, WINTER_BROWN, WINTER_BROWN_MIX);
  }
  return [crown[0], crown[1], crown[2]];
};

/** FR5 — the tint the shadowed side of a crown takes, toward blue-green. */
export const SHADE_TINT: Rgb = [0.78, 0.92, 1.12];
/** FR5 — `colour` with `shadow` (0 lit .. 1 fully in shade) cooled, not just darkened. */
export const shadeCrown = (colour: Rgb, shadow: number): [number, number, number] =>
  mix(colour, [colour[0] * SHADE_TINT[0], colour[1] * SHADE_TINT[1], colour[2] * SHADE_TINT[2]], Math.max(0, Math.min(1, shadow)));

/** FR10 — rim strength at `nDotV` (normal · view): `(1 − n·v)²`, a quarter of the crown lifted toward yellow-green. */
export const RIM_MIX = 0.25;
export const rimLight = (nDotV: number): number => Math.pow(1 - Math.max(0, Math.min(1, nDotV)), 2) * RIM_MIX;

/**
 * #1185 FR6 — the ground's tint per season, as a channel multiplier on the
 * grass and bank albedo: spring fresher and brighter, summer as authored
 * (today's frame), autumn the dry yellow of late summer, winter dulled.
 * #1185 GPU check: the first cut (±10 %) was lost in ACES and grass looked
 * the same in spring, summer and autumn; these are sized to move the
 * tone-mapped grass by well over 10/255.
 */
export const GROUND_SPRING: Rgb = [1.08, 1.24, 0.82];
export const GROUND_AUTUMN: Rgb = [1.45, 1.08, 0.52];
/** Share of the winter ground's colour pulled to its own grey, and its value. */
export const GROUND_WINTER_DESATURATE = 0.55;
export const GROUND_WINTER_VALUE = 0.9;

/** #1185 FR6 — the ground colour `col` in `season` (0 spring .. 3 winter). Summer is the identity. */
export const seasonalGround = (col: Rgb, season: number): [number, number, number] => {
  if (season === 0) return [col[0] * GROUND_SPRING[0], col[1] * GROUND_SPRING[1], col[2] * GROUND_SPRING[2]];
  if (season === 2) return [col[0] * GROUND_AUTUMN[0], col[1] * GROUND_AUTUMN[1], col[2] * GROUND_AUTUMN[2]];
  if (season === 3) {
    const l = lum(col);
    const d = mix(col, [l, l, l], GROUND_WINTER_DESATURATE);
    return [d[0] * GROUND_WINTER_VALUE, d[1] * GROUND_WINTER_VALUE, d[2] * GROUND_WINTER_VALUE];
  }
  return [col[0], col[1], col[2]];
};

const v3 = (c: Rgb): string => `vec3<f32>(${c.map((v) => v.toFixed(3)).join(', ')})`;

/** #1185 FR6 — the WGSL twin of {@link seasonalGround}, for the bank pass. Needs no bindings. */
export const SEASONAL_GROUND_WGSL = /* wgsl */ `
fn seasonalGround(col: vec3<f32>, season: u32) -> vec3<f32> {
  if (season == 0u) { return col * ${v3(GROUND_SPRING)}; }
  if (season == 2u) { return col * ${v3(GROUND_AUTUMN)}; }
  if (season == 3u) {
    let l = dot(col, vec3<f32>(0.2126, 0.7152, 0.0722));
    return mix(col, vec3<f32>(l), ${GROUND_WINTER_DESATURATE.toFixed(3)}) * ${GROUND_WINTER_VALUE.toFixed(3)};
  }
  return col;
}
`;

/**
 * The shader twin. `seasonalCrown(crown, season, seed, evergreen)`,
 * `jitterCrown`, `shadeCrown`, `rimLight`, `treeSeed`. Needs no bindings.
 */
export const VEGETATION_WGSL = /* wgsl */ `
const CROWN_LUMINANCE: f32 = ${CROWN_LUMINANCE.toFixed(3)};
const CLUMP_M: f32 = ${CLUMP_M.toFixed(1)};
const JITTER_VALUE: f32 = ${JITTER_VALUE.toFixed(3)};
const JITTER_HUE: f32 = ${JITTER_HUE.toFixed(3)};
const JITTER_LUMA_MIN: f32 = ${JITTER_LUMA_MIN.toFixed(3)};
const JITTER_LUMA_MAX: f32 = ${JITTER_LUMA_MAX.toFixed(3)};
const AUTUMN_AMBER: vec3<f32> = ${v3(AUTUMN_AMBER)};
const AUTUMN_RED: vec3<f32> = ${v3(AUTUMN_RED)};
const WINTER_BROWN: vec3<f32> = ${v3(WINTER_BROWN)};
const WINTER_LEAF_SHARE: f32 = ${WINTER_LEAF_SHARE.toFixed(3)};
const WINTER_BROWN_MIX: f32 = ${WINTER_BROWN_MIX.toFixed(3)};
const WINTER_CELL_M: f32 = ${WINTER_CELL_M.toFixed(3)};
const WINTER_FILL_NEAR_M: f32 = ${WINTER_FILL_NEAR_M.toFixed(1)};
const WINTER_FILL_FAR_M: f32 = ${WINTER_FILL_FAR_M.toFixed(1)};
const SPRING_CROWN: vec3<f32> = ${v3(SPRING_CROWN)};
const SPRING_MIX: f32 = ${SPRING_MIX.toFixed(3)};
const FOLIAGE_SHADOW_STRENGTH: f32 = ${FOLIAGE_SHADOW_STRENGTH.toFixed(3)};
const FOLIAGE_MIN_SHADE: f32 = ${FOLIAGE_MIN_SHADE.toFixed(3)};
const AMBIENT_GROUND: vec3<f32> = ${v3(AMBIENT_GROUND)};
const AMBIENT_SKY: vec3<f32> = ${v3(AMBIENT_SKY)};
const SHADE_TINT: vec3<f32> = ${v3(SHADE_TINT)};
const RIM_MIX: f32 = ${RIM_MIX.toFixed(3)};
fn vegLum(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}
fn vegHash(x: f32, z: f32) -> f32 {
  return fract(sin(x * 127.1 + z * 311.7) * 43758.5453);
}
fn treeSeed(x: f32, z: f32) -> f32 {
  return (vegHash(floor(x / CLUMP_M), floor(z / CLUMP_M)) * 0.65 + vegHash(x, z) * 0.35) * 2.0 - 1.0;
}
fn crownColour(authored: vec3<f32>) -> vec3<f32> {
  return authored * (CROWN_LUMINANCE / max(vegLum(authored), 1e-4));
}
fn jitterCrown(crown: vec3<f32>, seed: f32) -> vec3<f32> {
  let v = 1.0 + seed * JITTER_VALUE;
  let j = crown * v * vec3<f32>(1.0 + seed * JITTER_HUE, 1.0, 1.0 - seed * JITTER_HUE);
  let l = vegLum(j);
  if (l <= 0.0) { return j; }
  let k = select(select(1.0, JITTER_LUMA_MAX / l, l > JITTER_LUMA_MAX), JITTER_LUMA_MIN / l, l < JITTER_LUMA_MIN);
  return j * k;
}
fn seasonalCrown(crown: vec3<f32>, season: u32, seed: f32, evergreen: bool) -> vec3<f32> {
  let l = vegLum(crown);
  if (season == 0u) {
    return mix(crown, crown * SPRING_CROWN + vec3<f32>(0.03, 0.0, 0.0), SPRING_MIX);
  }
  if (season == 2u) {
    if (evergreen) {
      return mix(crown, crown * vec3<f32>(1.1, 0.95, 0.85), 0.3);
    }
    let turned = mix(AUTUMN_AMBER, AUTUMN_RED, seed * 0.5 + 0.5);
    return mix(crown, turned * (max(l, 0.12) / vegLum(turned)), 0.85);
  }
  if (season == 3u) {
    let grey = vec3<f32>(l);
    return select(mix(grey, WINTER_BROWN, WINTER_BROWN_MIX), mix(crown, grey, 0.35), evergreen);
  }
  return crown;
}
fn shadeCrown(colour: vec3<f32>, shadow: f32) -> vec3<f32> {
  return mix(colour, colour * SHADE_TINT, clamp(shadow, 0.0, 1.0));
}
fn rimLight(nDotV: f32) -> f32 {
  let r = 1.0 - clamp(nDotV, 0.0, 1.0);
  return r * r * RIM_MIX;
}
fn winterCellHash(p: vec3<f32>) -> f32 {
  let u = bitcast<vec3<u32>>(vec3<i32>(floor(p / WINTER_CELL_M)));
  var h = (u.x * 0x8da6b343u) ^ (u.y * 0xd8163841u) ^ (u.z * 0xcb1ab31fu);
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  h = h ^ (h >> 16u);
  return f32(h) / 4294967295.0;
}
fn winterLeafKept(p: vec3<f32>, dist: f32) -> bool {
  return winterCellHash(p) <= WINTER_LEAF_SHARE + (1.0 - WINTER_LEAF_SHARE) * smoothstep(WINTER_FILL_NEAR_M, WINTER_FILL_FAR_M, dist);
}
fn foliageShade(nY: f32, halfLambert: f32, sunLit: f32) -> vec3<f32> {
  let sky = clamp(nY * 0.25 + 0.75, 0.0, 1.0);
  let leafSun = mix(1.0, clamp(sunLit, 0.0, 1.0), FOLIAGE_SHADOW_STRENGTH);
  let sun = halfLambert * halfLambert * 0.75 * leafSun;
  return max(mix(AMBIENT_GROUND, AMBIENT_SKY, sky) + vec3<f32>(sun), vec3<f32>(FOLIAGE_MIN_SHADE));
}
`;
