/**
 * `margin-variants` (docs/graphics-roadmap.md) — the grass margin
 * (`f48-grass-margin`, `bank-grass`) is one 4.2 m strip laid square every
 * 3.6 m, at one size so neighbours join without a step: along a bare bank
 * the same 48 blades repeated every few metres, a row of identical clumps.
 * The kit has it in three lies (`-b` gathered into tussocks with gaps, `-c`
 * low with a few tall stalks); each piece takes one by where it stands. Pure.
 */

export const GRASS_MARGIN_VARIANTS = ['f48-grass-margin', 'f48-grass-margin-b', 'f48-grass-margin-c'] as const;

/** `id` as its piece at (x, z) lies: one of the margin's variants, or `id` itself if it is not the margin. */
export const marginVariantId = (id: string, x: number, z: number): string => {
  if (id !== GRASS_MARGIN_VARIANTS[0]) return id;
  const h = Math.sin(Math.round(x * 4) * 12.9898 + Math.round(z * 4) * 78.233) * 43758.5453;
  const pick = Math.floor((h - Math.floor(h)) * GRASS_MARGIN_VARIANTS.length);
  return GRASS_MARGIN_VARIANTS[Math.min(GRASS_MARGIN_VARIANTS.length - 1, pick)]!;
};
