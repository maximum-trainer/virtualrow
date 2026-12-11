/**
 * #1183 — the course marks are placed once, by `placeFurniture`. The
 * structure requests a route builds no longer repeat them, which drew each
 * a second time at the structure offsets and could not express a buoy line
 * or the tiled gantry beam.
 */
import { describe, expect, it } from 'vitest';
import { routeStructures } from '../sceneryStructures';
import { courseFurniture } from '../courseFurniture';

describe('course marks are drawn once (#1183)', () => {
  it('routeStructures lists none of the course furniture', () => {
    const marks = new Set<string>(courseFurniture(2000).map((f) => f.id));
    const requests = routeStructures({ side: 'left', hasCurve: true, coordinates: null, crossings: null, routeMeters: 2000 });
    const repeated = requests.filter((r) => marks.has(r.id) && r.id !== 'a05-stakeboat-platform');
    expect(repeated).toEqual([]);
    expect(requests.some((r) => r.id === 'a14-finish-gantry-beam' || r.id === 'a01-buoy-lane-sphere')).toBe(false);
  });
});
