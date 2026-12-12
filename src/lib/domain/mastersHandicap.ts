/**
 * #1143 FR4 — World Rowing masters handicaps (Dan 12-12: the World Rowing
 * 2026 calculator; the rower picks a category when joining a race).
 *
 * Source: "World Rowing Masters Handicaps Calculator" (Handicaps_final.pdf,
 * 11 May 2026), the methodology behind World Rowing's online calculator.
 * Each class's 1000 m time is modelled by age (upper-quartile times,
 * Masters Regattas 2014–2024) and the handicap between two categories is
 * the difference at their central ages (A at 31, B at 39, …). The paper gives 1000 m only: for other
 * distances we scale the allowance by distance (×2 at 2,000 m), our own
 * convention, said so in the results label.
 */

export const HANDICAP_TABLE_VERSION = 'World Rowing Masters Handicaps Calculator (11 May 2026)';
export const HANDICAP_REFERENCE_METRES = 1000;

export const MASTERS_CATEGORIES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'] as const;
export type MastersCategory = (typeof MASTERS_CATEGORIES)[number];

/** The age range and central age (the age the handicap is taken at) of each category. */
export const CATEGORY_AGES: Readonly<Record<MastersCategory, { readonly from: number; readonly to: number; readonly central: number }>> = {
  A: { from: 27, to: 35, central: 31 },
  B: { from: 36, to: 42, central: 39 },
  C: { from: 43, to: 49, central: 46 },
  D: { from: 50, to: 54, central: 52 },
  E: { from: 55, to: 59, central: 57 },
  F: { from: 60, to: 64, central: 62 },
  G: { from: 65, to: 69, central: 67 },
  H: { from: 70, to: 74, central: 72 },
  I: { from: 75, to: 79, central: 77 },
  J: { from: 80, to: 82, central: 81 },
  K: { from: 83, to: 85, central: 84 },
  L: { from: 86, to: 88, central: 87 },
  M: { from: 89, to: 91, central: 90 },
};

export type ScullClass = 'M1x' | 'W1x';

/**
 * The paper's printed 1x allowances against category A of the same class
 * (p.9, Tables 1 and 2, seconds over 1000 m). The printed table is what a
 * regatta publishes, so it is used as printed; the paper's rounded
 * coefficients (p.4) reproduce it to within a few hundredths.
 */
export const PUBLISHED_1X_ALLOWANCES: Readonly<Record<ScullClass, Readonly<Record<MastersCategory, number>>>> = {
  M1x: { A: 0, B: 2.18, C: 5.2, D: 8.97, E: 13.38, F: 19.35, G: 27.42, H: 38.33, I: 53.08, J: 68.37, K: 82.64, L: 99.75, M: 120.25 },
  W1x: { A: 0, B: 2.47, C: 5.89, D: 10.19, E: 15.24, F: 22.09, G: 31.37, H: 43.96, I: 61.04, J: 78.78, K: 95.38, L: 115.31, M: 139.24 },
};

export const isMastersCategory = (v: unknown): v is MastersCategory =>
  typeof v === 'string' && (MASTERS_CATEGORIES as readonly string[]).includes(v);

export const isScullClass = (v: unknown): v is ScullClass => v === 'M1x' || v === 'W1x';

/** The published 1000 m allowance (seconds) of `category` against category A of the same class. */
export const allowance1000 = (cls: ScullClass, category: MastersCategory): number => PUBLISHED_1X_ALLOWANCES[cls][category];

/** The allowance (seconds) over `distanceMetres`, scaled by distance from the 1000 m figure. */
export const allowance = (cls: ScullClass, category: MastersCategory, distanceMetres: number): number =>
  allowance1000(cls, category) * (Math.max(0, distanceMetres) / HANDICAP_REFERENCE_METRES);

/** FR4 — the handicapped time: raw time minus the category's allowance, never below zero. */
export const adjustedSeconds = (rawSeconds: number, cls: ScullClass, category: MastersCategory, distanceMetres: number): number =>
  Math.max(0, rawSeconds - allowance(cls, category, distanceMetres));

/** The label results cite, naming the distance scaling where it applies. */
export const handicapLabel = (distanceMetres: number): string =>
  distanceMetres === HANDICAP_REFERENCE_METRES
    ? `${HANDICAP_TABLE_VERSION}, 1000 m`
    : `${HANDICAP_TABLE_VERSION}, 1000 m allowance ×${(distanceMetres / HANDICAP_REFERENCE_METRES).toFixed(distanceMetres % 1000 === 0 ? 0 : 2)}`;
