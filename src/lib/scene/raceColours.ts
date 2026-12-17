/**
 * #1409 (RR-12) — race hull colours: one per lane in a regatta, one per start
 * slot in a head race, so the colour on the water is a key to the standings.
 *
 * The six regatta colours come from the Okabe–Ito set (vermillion, yellow,
 * bluish green, blue) plus an off-white and a carbon charcoal. Every pair
 * stays at least 20 ΔE76 apart in CIELAB as seen with normal vision and with
 * deuteranopia and protanopia simulated (Machado et al. 2009, severity 1),
 * also as lit hulls through the scene's tone map, and no two chromatic lanes
 * are within 30° of hue (#1460: sky blue and blue read as one on the water,
 * so lane 3 is off-white); `raceColours.test.ts` checks it. The head-race set extends those six to
 * twenty, every pair at least 20 ΔE76 apart with normal vision.
 */

export const REGATTA_COLOURS = ['#D55E00', '#F0E442', '#F5F5F5', '#009E73', '#0072B2', '#222222'] as const;

export const HEAD_RACE_COLOURS = [
  ...REGATTA_COLOURS,
  '#006666',
  '#33CC66',
  '#66CCCC',
  '#990000',
  '#6699FF',
  '#99CC99',
  '#336633',
  '#996699',
  '#999933',
  '#993399',
  '#CCCCFF',
  '#CC6666',
  '#FF6699',
  '#FF9966',
] as const;

/** The crew's race colour (`#RRGGBB`): by lane in a regatta, by start order in a head race. */
export const raceColour = (
  kind: 'regatta' | 'head' | 'trial',
  crew: { readonly lane: number | null; readonly startOrder: number | null },
): string | null => {
  if (kind === 'regatta') return crew.lane !== null && crew.lane >= 1 ? (REGATTA_COLOURS[(crew.lane - 1) % REGATTA_COLOURS.length] ?? null) : null;
  return crew.startOrder !== null && crew.startOrder >= 0
    ? (HEAD_RACE_COLOURS[crew.startOrder % HEAD_RACE_COLOURS.length] ?? null)
    : null;
};

/** `#RRGGBB` to sRGB channels in 0..1. */
export const hexToSrgb01 = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
