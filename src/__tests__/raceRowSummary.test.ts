/**
 * #1514 (UX-06) FR3 — the lines of the session summary's Race block: format,
 * distance, place of N, race time and the gap to the winner.
 */
import { describe, expect, it } from 'vitest';
import { raceRowRecord, raceSummaryLines } from '../lib/ui/raceRowSummary';

const third = { raceId: 'r1', kind: 'regatta' as const, distanceM: 500, place: 3, of: 6, finishSeconds: 101.34, gapSeconds: 4.21 };

describe('raceSummaryLines (#1514 UX-06 FR3)', () => {
  it('says the format, the distance, "3rd of 6", the race time and the gap', () => {
    expect(raceSummaryLines(third)).toEqual({
      format: 'Regatta',
      distance: '500 m',
      place: '3rd of 6',
      time: '1:41.3',
      gap: '+4.2 s',
    });
  });

  it('gives the winner "Won" in place of a gap', () => {
    expect(raceSummaryLines({ ...third, place: 1, gapSeconds: 0 }).gap).toBe('Won');
  });

  it('leaves the place out while the room has not placed me', () => {
    const lines = raceSummaryLines({ ...third, kind: 'head', place: null, gapSeconds: null, distanceM: 2000 });
    expect(lines.place).toBeNull();
    expect(lines.gap).toBeNull();
    expect(lines.format).toBe('Head race');
    expect(lines.distance).toBe('2,000 m');
  });
});

describe('raceRowRecord (#1514 UX-06 FR2)', () => {
  it('is null until I have a result', () => {
    expect(raceRowRecord({ id: 'r1', kind: 'regatta', distanceM: 500 }, null)).toBeNull();
    expect(raceRowRecord(null, { place: 3, of: 6, finishSeconds: 100, gapSeconds: 4 })).toBeNull();
  });

  it('keeps the race and my result together', () => {
    expect(
      raceRowRecord({ id: 'r1', kind: 'regatta', distanceM: 500 }, { place: 3, of: 6, finishSeconds: 101.34, gapSeconds: 4.21 }),
    ).toEqual(third);
  });
});
