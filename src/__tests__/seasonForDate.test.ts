import { describe, it, expect } from 'vitest';

import { seasonForDate, type Season } from '../lib/utils/seasonForDate';

// #891 FR8 / AC7: the scenery catalogue picks seasonal variants (summer and
// autumn per D2, plus the bare-winter willow) from the ride's start time and
// the route centroid's latitude. The function is pure; each equinox / solstice
// boundary and the southern-hemisphere flip have their own fixture here.

const d = (y: number, m: number, day: number): Date => new Date(Date.UTC(y, m - 1, day));

describe('seasonForDate (#891 FR8)', () => {
  // Northern hemisphere, around each boundary.
  it.each<[string, Date, Season]>([
    ['the day before spring', d(2026, 3, 19), 'winter'],
    ['the spring equinox', d(2026, 3, 20), 'spring'],
    ['midway through spring', d(2026, 5, 1), 'spring'],
    ['the day before summer', d(2026, 6, 20), 'spring'],
    ['the summer solstice', d(2026, 6, 21), 'summer'],
    ['the day before autumn', d(2026, 9, 21), 'summer'],
    ['the autumn equinox', d(2026, 9, 22), 'autumn'],
    ['the day before winter', d(2026, 12, 20), 'autumn'],
    ['the winter solstice', d(2026, 12, 21), 'winter'],
    ['late December', d(2026, 12, 31), 'winter'],
    ['early January', d(2027, 1, 5), 'winter'],
    ['late February', d(2027, 2, 28), 'winter'],
  ])('reads London (lat 51.5) on %s as %s', (_label, date, season) => {
    expect(seasonForDate(date, 51.5)).toBe(season);
  });

  // Southern hemisphere, flipped.
  it.each<[string, Date, Season]>([
    ['the spring equinox', d(2026, 3, 20), 'autumn'],
    ['the summer solstice (north)', d(2026, 6, 21), 'winter'],
    ['the autumn equinox (north)', d(2026, 9, 22), 'spring'],
    ['the winter solstice (north)', d(2026, 12, 21), 'summer'],
  ])('reads Sydney (lat -33.9) on %s as %s', (_label, date, season) => {
    expect(seasonForDate(date, -33.9)).toBe(season);
  });

  it('treats the equator (lat 0) as northern (no flip)', () => {
    // lat < 0 flips; lat 0 is the northern reading, which the fixture route
    // for a near-equator course relies on.
    expect(seasonForDate(d(2026, 6, 21), 0)).toBe('summer');
    expect(seasonForDate(d(2026, 12, 21), 0)).toBe('winter');
  });

  it('is a pure function - the same (date, lat) returns the same season', () => {
    const when = d(2026, 7, 15);
    expect(seasonForDate(when, 51.5)).toBe(seasonForDate(when, 51.5));
    expect(seasonForDate(when, -33.9)).toBe(seasonForDate(when, -33.9));
  });
});
