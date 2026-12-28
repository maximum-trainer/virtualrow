/**
 * #1143 FR4 — World Rowing masters handicaps (maintainer 12-12: the World Rowing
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

/** #1413 (RR-16) FR1 — "Open" (under 27) races off scratch, like category A. */
export const MASTERS_CATEGORIES = ['Open', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'] as const;
export type MastersCategory = (typeof MASTERS_CATEGORIES)[number];

/** The age range and central age (the age the handicap is taken at) of each category. */
export const CATEGORY_AGES: Readonly<Record<MastersCategory, { readonly from: number; readonly to: number; readonly central: number }>> = {
  Open: { from: 0, to: 26, central: 26 },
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
  M1x: { Open: 0, A: 0, B: 2.18, C: 5.2, D: 8.97, E: 13.38, F: 19.35, G: 27.42, H: 38.33, I: 53.08, J: 68.37, K: 82.64, L: 99.75, M: 120.25 },
  W1x: { Open: 0, A: 0, B: 2.47, C: 5.89, D: 10.19, E: 15.24, F: 22.09, G: 31.37, H: 43.96, I: 61.04, J: 78.78, K: 95.38, L: 115.31, M: 139.24 },
};

export const isMastersCategory = (v: unknown): v is MastersCategory =>
  typeof v === 'string' && (MASTERS_CATEGORIES as readonly string[]).includes(v);

export const isScullClass = (v: unknown): v is ScullClass => v === 'M1x' || v === 'W1x';

/** The published 1000 m allowance (seconds) of `category` against category A of the same class. */
export const allowance1000 = (cls: ScullClass, category: MastersCategory): number => PUBLISHED_1X_ALLOWANCES[cls][category];

/** The allowance (seconds) over `distanceMetres`, scaled by distance from the 1000 m figure. */
export const allowance = (cls: ScullClass, category: MastersCategory, distanceMetres: number): number =>
  allowance1000(cls, category) * (Math.max(0, distanceMetres) / HANDICAP_REFERENCE_METRES);

/**
 * FR4 — the handicapped time: raw time minus the category's allowance.
 * #1413 — not clamped at zero: a clamp would tie two crews that should not.
 */
export const adjustedSeconds = (rawSeconds: number, cls: ScullClass, category: MastersCategory, distanceMetres: number): number =>
  rawSeconds - allowance(cls, category, distanceMetres);

/**
 * #1413 — a crew's allowance over the race, or 0 when it gave no class or
 * category (it races off scratch, like Open or category A), so the finished
 * order never mixes adjusted and raw times.
 */
export const crewAllowance = (cls: unknown, category: unknown, distanceMetres: number): number =>
  isScullClass(cls) && isMastersCategory(category) ? allowance(cls, category, distanceMetres) : 0;

/** #1413 FR1 — how the lobby names a category. */
export const categoryLabel = (c: MastersCategory): string =>
  c === 'Open' ? 'Open (under 27)' : `${c} (${CATEGORY_AGES[c].from}–${CATEGORY_AGES[c].to})`;

/** #1413 FR5 — the category for an age (Open under 27; the oldest category beyond its range). */
export const categoryForAge = (age: number): MastersCategory => {
  for (const c of MASTERS_CATEGORIES) if (age <= CATEGORY_AGES[c].to) return c;
  return 'M';
};

/**
 * #1413 FR5 — masters age is the age reached in the current calendar year
 * (World Rowing's year-of-birth rule), so the category follows the birth year.
 */
export const categoryForBirthYear = (birthYear: number, nowMs: number): MastersCategory =>
  categoryForAge(new Date(nowMs).getUTCFullYear() - birthYear);

/**
 * #1413 FR3 — a pursuit start: each crew starts this many seconds after the
 * crew with the largest allowance, so the first boat across the line wins on
 * adjusted time. Never negative; the largest allowance starts at 0.
 */
export const pursuitOffsetsSeconds = (allowances: readonly number[]): number[] => {
  const most = allowances.length === 0 ? 0 : Math.max(...allowances);
  return allowances.map((a) => most - a);
};

/** #1413 FR4 — a handicapped race that mixes men's and women's singles. */
export const mixesClasses = (classes: readonly unknown[]): boolean => {
  const seen = new Set(classes.filter(isScullClass));
  return seen.size > 1;
};

/** The label results cite, naming the distance scaling where it applies. */
export const handicapLabel = (distanceMetres: number): string =>
  distanceMetres === HANDICAP_REFERENCE_METRES
    ? `${HANDICAP_TABLE_VERSION}, 1000 m`
    : `${HANDICAP_TABLE_VERSION}, 1000 m allowance ×${(distanceMetres / HANDICAP_REFERENCE_METRES).toFixed(distanceMetres % 1000 === 0 ? 0 : 2)}`;
