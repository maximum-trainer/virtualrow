/**
 * Which of the four seasons a date falls in for a given latitude (#891 FR8).
 *
 * The scenery catalogue ships seasonal variants for every deciduous species
 * (summer + autumn per D2, one bare-winter willow, evergreens static) and the
 * engine picks the variant per ride from the ride's start time and the route's
 * centroid latitude. Astronomical boundaries, fixed so the function stays pure
 * and cheap - the ±1 day each equinox and solstice slides across the Gregorian
 * calendar is below the scenery-authoring resolution (one swap per season).
 *
 *   spring: Mar 20 - Jun 20
 *   summer: Jun 21 - Sep 21
 *   autumn: Sep 22 - Dec 20
 *   winter: Dec 21 - Mar 19
 *
 * `lat < 0` (southern hemisphere) returns the opposite-hemisphere season, so
 * a Brisbane ride on Jun 21 reads as winter.
 */
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

const FLIP: Record<Season, Season> = {
  spring: 'autumn',
  summer: 'winter',
  autumn: 'spring',
  winter: 'summer',
};

/** The month-day boundary a season crosses on; months are 0-indexed. */
const CROSS: ReadonlyArray<{ month: number; day: number; from: Season; to: Season }> = [
  { month: 2, day: 20, from: 'winter', to: 'spring' },
  { month: 5, day: 21, from: 'spring', to: 'summer' },
  { month: 8, day: 22, from: 'summer', to: 'autumn' },
  { month: 11, day: 21, from: 'autumn', to: 'winter' },
];

/**
 * The season the date reads as at the given latitude. Date is read in UTC;
 * one swap per ~90 days means the UTC/local gap is immaterial except at the
 * exact boundary, which the fixture spec exercises.
 */
export const seasonForDate = (date: Date, lat: number): Season => {
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const northern = (() => {
    for (const edge of CROSS) {
      if (month < edge.month || (month === edge.month && day < edge.day)) return edge.from;
    }
    return 'winter';
  })();
  return lat < 0 ? FLIP[northern] : northern;
};
