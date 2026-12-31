/**
 * Every bridge stands with land at both ends, on every leg of the course.
 *
 * Seen on the Aarkanaal course (rownative 140): it rows out up the canal and
 * comes back along a line drawn a few metres over one bank. Detection counted
 * those return samples as water (within the drift tolerance) but cast no rays
 * from them, and their unmeasured shores were read as open water, so the
 * return leg drew 605 m of water either side. The Kerkweg, Schilkerweg and
 * Oude Nieuwveenseweg bridges then stood in open water with no land at
 * either end.
 *
 * This lays out a course of the same shape and checks each bridge's deck
 * ends against the water the scene draws for every leg.
 */
import { describe, expect, it } from 'vitest';
import { deckEnds, drawnWaterOver, layOut } from './fixtures/outAndBackBridges';

describe('bridges have land at both ends', () => {
  it('on an out-and-back course whose return leg runs over one bank', async () => {
    const engineRoute = await layOut();
    const bridges = deckEnds(engineRoute);
    expect(bridges.length).toBe(2);
    for (const { id, ends } of bridges) {
      for (const [x, z] of ends) {
        expect({ id, end: [Math.round(x), Math.round(z)], water: drawnWaterOver(engineRoute, x, z) })
          .toEqual({ id, end: [Math.round(x), Math.round(z)], water: [] });
      }
    }
  }, 60_000);
});
