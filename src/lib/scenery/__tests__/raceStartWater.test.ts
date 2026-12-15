import { describe, expect, it } from 'vitest';
import { RACE_START_CLEAR_METRES, clearRaceStartWater, type Furniture, type SceneryModelId } from '../courseFurniture';

/**
 * RR-14 laptop check (15 Dec 2026): the start venue's moored umpire launch
 * sat on the lane 2 stake-boat and through a crew's hull on the start.
 */
const launch = (metres: number, routeMeters = 2000): Furniture => ({
  id: 'a08-umpire-launch' as SceneryModelId,
  progress: metres / routeMeters,
  side: 'left',
  kind: 'furniture',
});
const pontoon: Furniture = { id: 'a03-pontoon-floating-dock' as SceneryModelId, progress: 20 / 2000, side: 'left', kind: 'furniture' };
const regatta = { distanceM: 500, kind: 'regatta' as const, laneCentresM: [-10, -6, -2, 2, 6, 10] };

describe('clearRaceStartWater', () => {
  it('moves the moored launch off a regatta start', () => {
    expect(clearRaceStartWater([launch(28), pontoon], regatta, 2000)).toEqual([pontoon]);
  });

  it('keeps a launch further down the course than the start zone', () => {
    const far = launch(RACE_START_CLEAR_METRES + 5);
    expect(clearRaceStartWater([far], regatta, 2000)).toEqual([far]);
  });

  it('leaves a head race and a free row alone', () => {
    expect(clearRaceStartWater([launch(28)], { distanceM: 500, kind: 'head' }, 2000)).toHaveLength(1);
    expect(clearRaceStartWater([launch(28)], undefined, 2000)).toHaveLength(1);
  });
});
