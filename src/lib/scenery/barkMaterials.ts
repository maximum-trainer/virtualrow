/**
 * #916 FR2 — which of the four bark families a tier-e kit tree's trunk reads
 * from, from `public/assets/flora/bark/<family>.ktx2` (+ `.png` fallback).
 *
 * The engine draws the trunk texture where a mesh vertex is flagged textured
 * in `sceneryMesh` (#846 FR5 path). For the current set of CadQuery tier-e
 * trees the trunks have no UVs yet — `scripts/build_scenery.py` still
 * exports flat-colour cylinders — so the mapping is a pure contract the
 * follow-up GLB-UV pass and the llm-cad run (#919) read: "when an
 * `e##` tree's trunk gets UVs, point its material at this family." Trunk-less
 * kit entries (reeds, mown grass, autumn leaf litter) return `null` so the
 * contract is complete.
 */

export type BarkFamily = 'deciduous' | 'coniferous' | 'birch' | 'palm';

export const BARK_FAMILIES: readonly BarkFamily[] = ['deciduous', 'coniferous', 'birch', 'palm'];

/** The relative path the engine fetches each family from (see `public/assets/flora/bark/`). */
export const barkKtx2Path = (family: BarkFamily): string => `assets/flora/bark/${family}.ktx2`;
export const barkPngPath = (family: BarkFamily): string => `assets/flora/bark/${family}.png`;

/**
 * Trunk family for each tier-e kit id. `null` when the model has no trunk
 * (reed bed, grass tile, leaf-litter scatter).
 *
 * Deciduous covers plane, willow, poplar, oak, maple, alder, pollarded willow
 * (all broadleaves). Coniferous covers the two pines and the cypress. Birch
 * and palm are their own families: the first for its papery lenticels, the
 * second for its fibrous ringed trunk.
 */
export const KIT_TREE_BARK: Readonly<Record<string, BarkFamily | null>> = Object.freeze({
  'e01-london-plane': 'deciduous',
  'e02-weeping-willow': 'deciduous',
  'e03-lombardy-poplar': 'deciduous',
  'e04-english-oak': 'deciduous',
  'e05-red-maple': 'deciduous',
  'e06-white-birch': 'birch',
  'e07-eastern-white-pine': 'coniferous',
  'e08-scots-pine': 'coniferous',
  'e09-alder-scrub': 'deciduous',
  'e10-italian-cypress': 'coniferous',
  'e11-reed-bed-clump': null,
  'e12-pollarded-willow': 'deciduous',
  'e13-mown-bank-grass': null,
  'e14-autumn-leaf-litter': null,
  'e15-palm': 'palm',
  // #891 Wave 1 — six more deciduous and three evergreen species (D1-b).
  'e16-european-beech': 'deciduous',
  'e17-horse-chestnut': 'deciduous',
  'e18-lime-linden': 'deciduous',
  'e19-silver-birch': 'birch',
  'e20-field-maple': 'deciduous',
  'e24-american-sycamore': 'deciduous',
  'e27-live-oak': 'deciduous',
  'e32-rain-tree': 'deciduous',
  'e34-river-red-gum': 'deciduous',
  'e35-japanese-zelkova': 'deciduous',
  'e36-umbrella-thorn': 'deciduous',
  'e33-douglas-fir': 'coniferous',
  'e37-norway-spruce': 'coniferous',
  'e38-bald-cypress': 'coniferous',
  'e28-mediterranean-stone-pine': 'coniferous',
  'e29-olive': 'deciduous',
  // The woodland blocks: flat-coloured trunks, so their far form is drawn (a
  // textured model keeps its LOD0 at any range).
  'e30-woodland-block-broadleaved': null,
  'e31-woodland-block-coniferous': null,
  // #891 §1 — autumn-palette variants of the deciduous species. They share
  // the summer twin's bark; only the crown palette changes.
  'e01-london-plane-autumn': 'deciduous',
  'e02-weeping-willow-autumn': 'deciduous',
  'e03-lombardy-poplar-autumn': 'deciduous',
  'e04-english-oak-autumn': 'deciduous',
  'e05-red-maple-autumn': 'deciduous',
  'e06-white-birch-autumn': 'birch',
  'e09-alder-scrub-autumn': 'deciduous',
  'e16-european-beech-autumn': 'deciduous',
  'e17-horse-chestnut-autumn': 'deciduous',
  'e18-lime-linden-autumn': 'deciduous',
  'e19-silver-birch-autumn': 'birch',
  'e20-field-maple-autumn': 'deciduous',
  'e24-american-sycamore-autumn': 'deciduous',
  'e22-weeping-willow-bare-winter': 'deciduous',
});

/** Return the bark family for a kit tree id, or `null` when it has no trunk. */
export const barkFamilyFor = (kitId: string): BarkFamily | null => {
  const found = KIT_TREE_BARK[kitId];
  return found ?? null;
};

/**
 * `bark-natural` — each family's texture, averaged in linear light over the
 * PNG's texels (`barkMaterials.test.ts` recomputes it from the file). A
 * textured trunk's colour is multiplied by its texel in the shader, so the
 * vertex colour divides by this mean: the trunk then averages its authored
 * colour and the texture adds only its grain, not a second tint.
 */
export const BARK_TEXTURE_MEAN: Readonly<Record<BarkFamily, readonly [number, number, number]>> = Object.freeze({
  deciduous: [0.2056, 0.1328, 0.0718],
  coniferous: [0.175, 0.0703, 0.0269],
  birch: [0.4346, 0.4142, 0.3754],
  palm: [0.141, 0.0696, 0.0264],
});

/** #847 NFR2 — the bark set's total KTX2 budget. */
export const BARK_SET_BUDGET_BYTES = 1024 * 1024;
