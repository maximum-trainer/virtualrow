import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { LANDING_STAGE, START_VENUE_RADIUS_M, kitDisplayName, planStartVenueFigures, startClubFor } from '../startVenue';
import { stepTowpathFigures } from '../towpathFigures';

describe('startClubFor (#1146 FR7)', () => {
  it('a boathouse from the venue kit at the start makes the start a club', () => {
    const club = startClubFor({
      placements: [
        { modelId: 'r-142-weeks-footbridge', progress: 0.01, bankSide: 'centre' },
        { modelId: 'r-153-newell-boathouse', progress: 0.02, bankSide: 'right' },
      ],
      routeMeters: 5000,
    });
    expect(club).toEqual({ name: 'Newell Boathouse', side: 'right', source: 'venue-kit' });
  });

  it('falls back to a named OSM rowing club at the start', () => {
    const club = startClubFor({
      placements: [{ modelId: 'r-153-newell-boathouse', progress: 0.5, bankSide: 'right' }],
      clubs: [{ name: 'Weld Boathouse', alongMeters: 120, side: 'left', offsetMeters: 30, lat: 0, lng: 0 }],
      routeMeters: 5000,
    });
    expect(club).toEqual({ name: 'Weld Boathouse', side: 'left', source: 'osm' });
  });

  it('is not a club start without a club near the start line', () => {
    expect(startClubFor({ placements: [], routeMeters: 5000 })).toBeNull();
    expect(
      startClubFor({
        placements: [{ modelId: 'b06-wharf-warehouse', progress: 0, bankSide: 'left' }],
        clubs: [{ name: 'Far', alongMeters: START_VENUE_RADIUS_M + 50, side: 'left', offsetMeters: 30, lat: 0, lng: 0 }],
        routeMeters: 5000,
      }),
    ).toBeNull();
  });

  it('names a kit from its id', () => {
    expect(kitDisplayName('r-104-seekonk-boat-club-boathouse')).toBe('Seekonk Boat Club Boathouse');
  });
});

describe('planStartVenueFigures', () => {
  it('Scenario: Start venue is alive — at least two animated figures within 50 m of the start line, whatever the countdown', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<'left' | 'right'>('left', 'right'),
        fc.double({ min: 5, max: 60, noNaN: true }),
        fc.double({ min: 0, max: 10, noNaN: true }),
        (side, edge, countdownS) => {
          const figures = planStartVenueFigures(side, edge, 0.3);
          const before = figures.map((f) => ({ s: f.s, phase: f.phase }));
          for (let t = 0; t < countdownS; t += 0.1) stepTowpathFigures(figures, 0.1, 5000, () => null);
          const near = figures.filter((f) => Math.hypot(f.s, 0) <= 50);
          expect(near.length).toBeGreaterThanOrEqual(2);
          // On the club's bank, on land.
          for (const f of figures) {
            expect(Math.sign(f.anchor!.d)).toBe(side === 'left' ? -1 : 1);
            expect(Math.abs(f.anchor!.d)).toBeGreaterThan(edge);
          }
          if (countdownS >= 0.5) {
            const moved = figures.filter((f, i) => f.phase !== before[i]!.phase || f.s !== before[i]!.s);
            expect(moved.length).toBeGreaterThanOrEqual(2);
          }
        },
      ),
    );
  });

  it('the crews carry their boats on the landing stage', () => {
    const carriers = planStartVenueFigures('right', 20, 0.3).filter((f) => f.kind === 'carrier');
    expect(carriers).toHaveLength(2);
    for (const c of carriers) expect(c.range).toEqual(LANDING_STAGE);
  });
});
