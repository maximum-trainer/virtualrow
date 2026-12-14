/**
 * #846 FR3, FR8 — the colours an OSM-extruded building is painted in.
 *
 * Twelve trios of (base course, wall, roof), three variants for each of the
 * four profiles (`residential | commercial | industrial | fallback`, D2-a),
 * each with an accent colour the shader paints window frames and trim in so
 * the trim reads as its own colour rather than the wall tint.
 *
 * Which variant a building wears comes from a stable hash of its id
 * (`buildingPaletteFor`). The cached route enrichment carries no OSM `@id`
 * (NFR3 keeps that schema unchanged), so a building without one is keyed by
 * its footprint centre to the decimetre (`buildingIdFor`): the same building
 * gets the same colours on every ride.
 *
 * This file is the single source of truth: `BUILDING_PALETTE_WGSL` writes the
 * shader's arrays from the same table, so the two cannot drift.
 */
import type { BuildingProfile } from './buildingKit';

type Rgb = readonly [number, number, number];

export interface BuildingPaletteEntry {
  /** The lowest half metre of wall. */
  readonly base: Rgb;
  readonly wall: Rgb;
  readonly roof: Rgb;
  /** Window frames and trim. */
  readonly accent: Rgb;
}

/** Variants per profile. */
export const BUILDING_PALETTE_VARIANTS = 3;

/** Profile order; the shader reads `slot / 3` as this index. */
export const BUILDING_PALETTE_PROFILES: readonly BuildingProfile[] = ['residential', 'commercial', 'industrial', 'fallback'];

/** Slot `profile * 3 + variant`. */
export const BUILDING_PALETTE: readonly BuildingPaletteEntry[] = [
  // residential: sandstone, red brick, white render
  { base: [0.74, 0.68, 0.6], wall: [0.84, 0.76, 0.68], roof: [0.42, 0.3, 0.24], accent: [0.93, 0.91, 0.85] },
  { base: [0.52, 0.36, 0.3], wall: [0.72, 0.47, 0.39], roof: [0.31, 0.31, 0.34], accent: [0.95, 0.95, 0.92] },
  { base: [0.7, 0.7, 0.66], wall: [0.9, 0.88, 0.82], roof: [0.5, 0.29, 0.21], accent: [0.2, 0.32, 0.27] },
  // commercial: pale concrete, buff stone, blue-grey cladding
  { base: [0.65, 0.68, 0.72], wall: [0.8, 0.82, 0.84], roof: [0.32, 0.34, 0.38], accent: [0.3, 0.32, 0.36] },
  { base: [0.7, 0.64, 0.54], wall: [0.86, 0.8, 0.68], roof: [0.36, 0.36, 0.38], accent: [0.18, 0.2, 0.24] },
  { base: [0.5, 0.56, 0.62], wall: [0.64, 0.71, 0.79], roof: [0.28, 0.3, 0.34], accent: [0.82, 0.84, 0.86] },
  // industrial: grey block, dark brick, green sheet metal
  { base: [0.55, 0.52, 0.5], wall: [0.62, 0.6, 0.58], roof: [0.22, 0.22, 0.22], accent: [0.36, 0.44, 0.53] },
  { base: [0.45, 0.32, 0.28], wall: [0.6, 0.41, 0.35], roof: [0.26, 0.27, 0.28], accent: [0.8, 0.78, 0.72] },
  { base: [0.42, 0.48, 0.44], wall: [0.55, 0.63, 0.57], roof: [0.3, 0.32, 0.3], accent: [0.86, 0.86, 0.84] },
  // fallback: neutral, warm and cool greys
  { base: [0.7, 0.7, 0.7], wall: [0.78, 0.78, 0.78], roof: [0.45, 0.45, 0.45], accent: [0.9, 0.9, 0.88] },
  { base: [0.68, 0.66, 0.62], wall: [0.76, 0.74, 0.7], roof: [0.4, 0.38, 0.36], accent: [0.88, 0.86, 0.82] },
  { base: [0.64, 0.66, 0.7], wall: [0.74, 0.76, 0.8], roof: [0.38, 0.4, 0.44], accent: [0.86, 0.88, 0.9] },
];

/** A 32-bit integer avalanche (lowbias32): a stable, well-spread hash. */
export const hashBuildingId = (id: number): number => {
  let x = Math.trunc(id) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
};

/** The id a building is keyed by: its own when it has one, else its footprint centre to the decimetre. */
export const buildingIdFor = (spec: { readonly id?: number; readonly x: number; readonly z: number }): number => {
  if (spec.id !== undefined && Number.isFinite(spec.id)) return Math.trunc(spec.id) >>> 0;
  const xi = Math.round(spec.x * 10) | 0;
  const zi = Math.round(spec.z * 10) | 0;
  return (Math.imul(xi, 73856093) ^ Math.imul(zi, 19349663)) >>> 0;
};

/** FR8 — the palette slot (`profile * 3 + variant`) a building with `id` wears. */
export const buildingPaletteFor = (id: number, profile: BuildingProfile = 'fallback'): number => {
  const p = Math.max(0, BUILDING_PALETTE_PROFILES.indexOf(profile));
  return p * BUILDING_PALETTE_VARIANTS + (hashBuildingId(id) % BUILDING_PALETTE_VARIANTS);
};

/**
 * #942 — per-instance **multiplicative** wall/roof tint for a d-osm kit
 * building. Every instance of `d-osm-house-small` (say) shares the GLB's
 * authored vertex colours; a row of them along a terrace would otherwise
 * read as one repeated block. The tint nudges each instance toward its
 * own hue so neighbours differ, while the authored material and the kit
 * window sentinel are preserved: the shader applies this only to the
 * non-window fragments (`sceneryMesh.wgsl`, negative `tint.a`).
 *
 * The six multipliers are centred on 1.0 so the mean of a crowd stays at
 * the authored colour; a hash-driven ±10 % lightness jitter then spreads
 * neighbouring instances of the same variant apart. The eight-bit
 * strength keeps the GLB readable — the tint adds variety, it doesn't
 * repaint the building.
 */
const OSM_BUILDING_TINT_MULTS: readonly Rgb[] = [
  [1.0, 1.0, 1.0],
  [1.08, 1.02, 0.95],
  [0.95, 0.99, 1.08],
  [1.04, 1.06, 0.96],
  [0.98, 0.94, 0.92],
  [0.94, 0.97, 0.98],
];

export const OSM_BUILDING_TINT_VARIANTS = OSM_BUILDING_TINT_MULTS.length;

/** How far (0..1) the shader blends toward {@link osmBuildingTintFor}'s multiplier. */
export const OSM_BUILDING_TINT_STRENGTH = 0.5;

export interface OsmBuildingTint {
  /** Per-component multiplier (centred on 1.0). */
  readonly rgb: Rgb;
  /** How far toward `rgb` the shader blends (0..1). */
  readonly strength: number;
}

/**
 * Pick an {@link OsmBuildingTint} for a building keyed by `id`. Deterministic:
 * the same id always lands on the same tint. Pure.
 */
export const osmBuildingTintFor = (id: number): OsmBuildingTint => {
  const h = hashBuildingId(id);
  // The modulo keeps the index inside the table.
  const mult = OSM_BUILDING_TINT_MULTS[h % OSM_BUILDING_TINT_VARIANTS]!;
  // A second lane of the hash drives a ±10 % lightness jitter so two
  // instances that share a variant still read apart.
  const jitter = 0.9 + ((h >>> 8) & 0xff) / 0xff * 0.2;
  return {
    rgb: [mult[0] * jitter, mult[1] * jitter, mult[2] * jitter],
    strength: OSM_BUILDING_TINT_STRENGTH,
  };
};

const vec3 = (c: Rgb): string => `vec3<f32>(${c.map((v) => v.toFixed(3)).join(', ')})`;
const array = (name: string, pick: (e: BuildingPaletteEntry) => Rgb): string =>
  `const ${name} = array<vec3<f32>, ${BUILDING_PALETTE.length}>(\n${BUILDING_PALETTE.map((e) => `  ${vec3(pick(e))},`).join('\n')}\n);`;

/** The shader's palette, written from {@link BUILDING_PALETTE}. */
export const BUILDING_PALETTE_WGSL = [
  `const PALETTE_SLOTS: u32 = ${BUILDING_PALETTE.length}u;`,
  `const PALETTE_VARIANTS: u32 = ${BUILDING_PALETTE_VARIANTS}u;`,
  array('PALETTE_BASE', (e) => e.base),
  array('PALETTE_WALL', (e) => e.wall),
  array('PALETTE_ROOF', (e) => e.roof),
  array('PALETTE_ACCENT', (e) => e.accent),
  '',
].join('\n');

/** #1194 FR3 — the colours OSM `building:colour` names most, sRGB 0..255. */
const OSM_COLOUR_NAMES: Readonly<Record<string, readonly [number, number, number]>> = {
  white: [240, 238, 232], cream: [238, 228, 200], beige: [215, 200, 170], ivory: [236, 232, 214],
  grey: [150, 150, 150], gray: [150, 150, 150], lightgrey: [200, 200, 200], lightgray: [200, 200, 200],
  darkgrey: [90, 90, 90], darkgray: [90, 90, 90], silver: [190, 192, 196], black: [45, 45, 45],
  red: [160, 60, 50], maroon: [110, 40, 35], brown: [125, 85, 60], tan: [200, 170, 130],
  yellow: [225, 200, 120], orange: [210, 130, 70], pink: [220, 170, 165],
  blue: [90, 120, 160], green: [100, 130, 90],
};

/** Authored kit walls sit around this linear luminance: the multiplier's reference. */
const KIT_WALL_LINEAR = 0.35;
/** How far the shader moves a wall toward an OSM-tagged colour (0..1). */
export const OSM_COLOUR_TINT_STRENGTH = 0.8;

const srgbToLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/**
 * #1194 FR3 — the per-instance multiplier for an OSM `building:colour`
 * (`#rgb`, `#rrggbb` or a common name), as `[r, g, b, strength]` for the
 * #942 multiplicative tint; null when the value is not a colour we read.
 */
export const osmColourTint = (value: string): [number, number, number, number] | null => {
  const v = value.trim().toLowerCase().replace(/[\s_-]/g, '');
  let rgb: readonly [number, number, number] | undefined = OSM_COLOUR_NAMES[v];
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v)?.[1];
  if (!rgb && hex) {
    const full = hex.length === 3 ? [...hex].map((ch) => ch + ch).join('') : hex;
    rgb = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)) as unknown as [number, number, number];
  }
  if (!rgb) return null;
  const m = rgb.map((c) => Math.min(2.5, Math.max(0.2, srgbToLinear(c) / KIT_WALL_LINEAR)));
  return [m[0]!, m[1]!, m[2]!, OSM_COLOUR_TINT_STRENGTH];
};
