/**
 * #965 — real-world canopy heights per tier-E tree model and the per-species
 * jitter band. The woodland and bank-strip tree plans scale every kit instance
 * to `targetHeightM / modelHeightM`, then multiply by a seeded jitter inside
 * `[1 - jitterPct, 1 + jitterPct]`.
 *
 * `modelHeightM` is the as-authored bounding-box Y of
 * `public/assets/scenery/tier-e/<id>.glb`, read via `scripts/measure-glb.mjs`
 * on 2026-11-30 and normalised against each model's manifest X extent (the
 * GLBs are gltfpack-quantised; the raw Y is in integer quantisation units).
 * `targetHeightM` is a single "mature canopy" number taken from Woodland
 * Trust / Royal Horticultural Society (RHS) / USDA PLANTS references — the
 * median of each species' typical mature range. `jitterPct` is wider for
 * naturally variable species (oak, Scots pine) and narrower for columnar
 * ones (cypress, Lombardy poplar).
 *
 * Pure. No GLB or renderer dependency.
 */

export interface TreeSpeciesScaleEntry {
  /** Bounding-box Y of the authored GLB in metres. */
  readonly modelHeightM: number;
  /** Mature canopy height, metres (D1-a). */
  readonly targetHeightM: number;
  /** Half-width of the per-instance scale jitter, 0..1 (D2-b). */
  readonly jitterPct: number;
}

/**
 * Per-species canopy table. Source citations are inline per entry; each number
 * is the median of the mature range so a planted stand of one species has the
 * right central height whatever the jitter rolls.
 */
export const TREE_SPECIES_SCALE: Readonly<Record<string, TreeSpeciesScaleEntry>> = {
  // London plane — Platanus × acerifolia. Street / park broadleaf, 20–35 m
  // mature. Source: Woodland Trust species guide.
  'e01-london-plane': { modelHeightM: 20.5, targetHeightM: 25, jitterPct: 0.18 },
  // Weeping willow — Salix babylonica. Riverside, 15–25 m. Source: RHS.
  'e02-weeping-willow': { modelHeightM: 11.3, targetHeightM: 20, jitterPct: 0.15 },
  // Lombardy poplar — Populus nigra 'Italica'. Columnar, 20–30 m.
  // Source: Woodland Trust.
  'e03-lombardy-poplar': { modelHeightM: 25.5, targetHeightM: 25, jitterPct: 0.1 },
  // English oak — Quercus robur. Native broadleaf, 20–25 m mature.
  // Source: Woodland Trust.
  'e04-english-oak': { modelHeightM: 17.5, targetHeightM: 22, jitterPct: 0.2 },
  // Red maple — Acer rubrum. North-American broadleaf, 18–27 m.
  // Source: USDA PLANTS.
  'e05-red-maple': { modelHeightM: 17, targetHeightM: 20, jitterPct: 0.18 },
  // White / silver birch — Betula pendula. Slender, 15–20 m.
  // Source: Woodland Trust.
  'e06-white-birch': { modelHeightM: 16, targetHeightM: 17, jitterPct: 0.15 },
  // Eastern white pine — Pinus strobus. Conifer, 25–40 m.
  // Source: USDA PLANTS.
  'e07-eastern-white-pine': { modelHeightM: 28.1, targetHeightM: 30, jitterPct: 0.2 },
  // Scots pine — Pinus sylvestris. Native conifer, 20–35 m, wide spread.
  // Source: Woodland Trust.
  'e08-scots-pine': { modelHeightM: 19.1, targetHeightM: 25, jitterPct: 0.25 },
  // Alder scrub — Alnus glutinosa (coppiced / scrub form), 3–6 m.
  // Source: Woodland Trust (shrub form).
  'e09-alder-scrub': { modelHeightM: 6.6, targetHeightM: 5, jitterPct: 0.2 },
  // Italian cypress — Cupressus sempervirens. Columnar spire, 12–18 m.
  // Source: RHS.
  'e10-italian-cypress': { modelHeightM: 15, targetHeightM: 15, jitterPct: 0.08 },
  // Pollarded willow — Salix spp. pollarded. Hedgerow / riverside stump,
  // 3–5 m with a bushy crown. Source: Woodland Trust (management form).
  'e12-pollarded-willow': { modelHeightM: 5.2, targetHeightM: 4, jitterPct: 0.2 },
  // Palm (date palm stand-in) — Phoenix dactylifera / canariensis, 10–20 m.
  // Source: RHS.
  'e15-palm': { modelHeightM: 12.8, targetHeightM: 15, jitterPct: 0.18 },
  // European beech — Fagus sylvatica. Native broadleaf, 25–35 m.
  // Source: Woodland Trust.
  'e16-european-beech': { modelHeightM: 20.5, targetHeightM: 28, jitterPct: 0.18 },
  // Horse chestnut — Aesculus hippocastanum. 25–30 m. Source: RHS.
  'e17-horse-chestnut': { modelHeightM: 18.3, targetHeightM: 25, jitterPct: 0.18 },
  // Lime / linden — Tilia × europaea. 20–35 m. Source: Woodland Trust.
  'e18-lime-linden': { modelHeightM: 20.7, targetHeightM: 25, jitterPct: 0.18 },
  // Silver birch — Betula pendula (narrow form), 15–25 m.
  // Source: Woodland Trust.
  'e19-silver-birch': { modelHeightM: 17.4, targetHeightM: 18, jitterPct: 0.15 },
  // Field maple — Acer campestre. Hedgerow broadleaf, 15–25 m.
  // Source: Woodland Trust.
  'e20-field-maple': { modelHeightM: 13.9, targetHeightM: 18, jitterPct: 0.18 },
  // American sycamore — Platanus occidentalis. Floodplain broadleaf, 25–35 m.
  // Source: USDA PLANTS.
  'e24-american-sycamore': { modelHeightM: 21.7, targetHeightM: 30, jitterPct: 0.18 },
  // Live oak — Quercus virginiana. Low spreading crown, 15–20 m.
  // Source: USDA PLANTS.
  'e27-live-oak': { modelHeightM: 12.1, targetHeightM: 18, jitterPct: 0.18 },
  'e32-rain-tree': { modelHeightM: 18.4, targetHeightM: 18, jitterPct: 0.2 },
  'e33-douglas-fir': { modelHeightM: 38.6, targetHeightM: 34, jitterPct: 0.2 },
  'e37-norway-spruce': { modelHeightM: 29.7, targetHeightM: 27, jitterPct: 0.2 },
  'e38-bald-cypress': { modelHeightM: 23.3, targetHeightM: 22, jitterPct: 0.2 },
  'e34-river-red-gum': { modelHeightM: 23.3, targetHeightM: 24, jitterPct: 0.2 },
  'e35-japanese-zelkova': { modelHeightM: 20.2, targetHeightM: 20, jitterPct: 0.18 },
  'e36-umbrella-thorn': { modelHeightM: 9.9, targetHeightM: 10, jitterPct: 0.2 },
  // Mediterranean stone pine — Pinus pinea. Umbrella conifer, 15–25 m.
  // Source: RHS.
  'e28-mediterranean-stone-pine': { modelHeightM: 16.2, targetHeightM: 20, jitterPct: 0.18 },
  // Olive — Olea europaea. Short spreading, 5–8 m. Source: RHS.
  'e29-olive': { modelHeightM: 7, targetHeightM: 6.5, jitterPct: 0.15 },
  // #891 §1 — seasonal variants share their summer twin's geometry (same
  // generator, swapped foliage palette), so modelHeightM / targetHeightM /
  // jitterPct match the summer entry above. e22 is the winter-only bare
  // willow: same willow trunk, pendulous bare twigs instead of a crown.
  'e01-london-plane-autumn':      { modelHeightM: 20.5, targetHeightM: 25,   jitterPct: 0.18 },
  'e02-weeping-willow-autumn':    { modelHeightM: 11.3, targetHeightM: 20,   jitterPct: 0.15 },
  'e03-lombardy-poplar-autumn':   { modelHeightM: 25.5, targetHeightM: 25,   jitterPct: 0.1  },
  'e04-english-oak-autumn':       { modelHeightM: 17.5, targetHeightM: 22,   jitterPct: 0.2  },
  'e05-red-maple-autumn':         { modelHeightM: 17,   targetHeightM: 20,   jitterPct: 0.18 },
  'e06-white-birch-autumn':       { modelHeightM: 16,   targetHeightM: 17,   jitterPct: 0.15 },
  'e09-alder-scrub-autumn':       { modelHeightM: 6.6,  targetHeightM: 5,    jitterPct: 0.2  },
  'e16-european-beech-autumn':    { modelHeightM: 20.5, targetHeightM: 28,   jitterPct: 0.18 },
  'e17-horse-chestnut-autumn':    { modelHeightM: 18.3, targetHeightM: 25,   jitterPct: 0.18 },
  'e18-lime-linden-autumn':       { modelHeightM: 20.7, targetHeightM: 25,   jitterPct: 0.18 },
  'e19-silver-birch-autumn':      { modelHeightM: 17.4, targetHeightM: 18,   jitterPct: 0.15 },
  'e20-field-maple-autumn':       { modelHeightM: 13.9, targetHeightM: 18,   jitterPct: 0.18 },
  'e24-american-sycamore-autumn': { modelHeightM: 21.7, targetHeightM: 30,   jitterPct: 0.18 },
  'e22-weeping-willow-bare-winter': { modelHeightM: 11.3, targetHeightM: 18, jitterPct: 0.15 },
};

/**
 * D8-a — an unknown species falls back to a mid-broadleaf target and the
 * default jitter band. The GLB still draws; the caller's one-shot
 * `console.warn` surfaces the missing entry in dev.
 */
export const DEFAULT_SPECIES_SCALE: TreeSpeciesScaleEntry = {
  modelHeightM: 15,
  targetHeightM: 15,
  jitterPct: 0.15,
};

/** FR3 — per-instance jitter is the narrower of the species band and ±15 %. */
export const GLOBAL_TREE_JITTER_PCT = 0.15;

/**
 * FR2 — pure scale from the real-world target, the measured model height and
 * a per-instance jitter in [-1, 1]. The jitter is scaled by the narrower of
 * the species's `jitterPct` and `GLOBAL_TREE_JITTER_PCT`.
 */
export const speciesScaleForModel = (
  modelHeightM: number,
  targetHeightM: number,
  jitterPct: number,
  jitterUnit: number,
): number => {
  if (!(modelHeightM > 0) || !(targetHeightM > 0)) return 1;
  const base = targetHeightM / modelHeightM;
  const band = Math.min(Math.max(jitterPct, 0), GLOBAL_TREE_JITTER_PCT);
  const clamped = Math.max(-1, Math.min(1, jitterUnit));
  return base * (1 + band * clamped);
};

/**
 * Lookup helper that falls back to {@link DEFAULT_SPECIES_SCALE} for an
 * unknown id and tracks the ids it warned about so callers can `console.warn`
 * once per missing species rather than once per instance (FR6).
 */
export const scaleEntryFor = (
  id: string,
  warnedSink?: Set<string>,
): TreeSpeciesScaleEntry => {
  const entry = TREE_SPECIES_SCALE[id];
  if (entry) return entry;
  if (warnedSink && !warnedSink.has(id)) {
    warnedSink.add(id);
  }
  return DEFAULT_SPECIES_SCALE;
};
