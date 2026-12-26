/**
 * `townscape-variants` (docs/graphics-roadmap.md) — the low town across the
 * water (`f50-townscape-strip`, the ring's and the low skylines' strip) was
 * one 100 m street of houses repeated every 90 m along both banks. The kit
 * has two more from the same recipe (`_townscape` in
 * scripts/scenery_kit/tier_f.py): a leafy suburb of fewer, wider houses among
 * more trees, and a close-built terrace of narrow three-storey houses. Each
 * piece takes one of the three by where it stands. Pure.
 */
export const TOWNSCAPE_ID = 'f50-townscape-strip';
export const TOWNSCAPE_VARIANTS = [TOWNSCAPE_ID, `${TOWNSCAPE_ID}-b`, `${TOWNSCAPE_ID}-c`] as const;

/** The kit model the townscape piece at (x, z) draws with; any other id itself. */
export const townscapeVariantId = (id: string, x: number, z: number): string => {
  if (id !== TOWNSCAPE_ID) return id;
  const s = Math.sin(Math.round(x) * 41.237 + Math.round(z) * 17.913) * 24634.6345;
  return TOWNSCAPE_VARIANTS[Math.floor((s - Math.floor(s)) * TOWNSCAPE_VARIANTS.length)] ?? id;
};
