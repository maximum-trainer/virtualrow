// `courtyard-galleries` — the pavlač, the open gallery along the back of Prague's town houses.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { GALLERY_CLIMATES, GALLERY_PIECES, GALLERY_SHARE, galleryFor } from '../courtyardGalleries';

const houses = ['d-osm-residential-medium', 'd-osm-residential-medium-gable-oriel', 'd-osm-residential-medium-mansard-rustic', 'd-osm-residential-medium-cross', 'd-osm-residential-medium-timber'];
const blocks = ['d-osm-residential-large-hip', 'd-osm-residential-large-mansard-turret', 'd-osm-residential-large-hip-shop'];

describe('courtyard-galleries', () => {
  it('gives about its share of the pitched town houses and blocks a gallery, stably per building', () => {
    for (const base of [...houses, ...blocks]) {
      const got = Array.from({ length: 3000 }, (_, id) => galleryFor(base, id, 1, 1, 1));
      expect(got.filter((g) => g !== null).length / 3000).toBeCloseTo(GALLERY_SHARE, 1);
      expect(Array.from({ length: 3000 }, (_, id) => galleryFor(base, id, 1, 1, 1))).toEqual(got);
    }
  });

  it('picks the piece for the building height and stands it on the back wall, stretched with the building', () => {
    fc.assert(
      fc.property(fc.nat(), fc.double({ min: 0.6, max: 2, noNaN: true }), fc.double({ min: 0.6, max: 2, noNaN: true }), fc.double({ min: 0.6, max: 1.6, noNaN: true }), (id, sx, sz, sy) => {
        const house = galleryFor('d-osm-residential-medium', id, sx, sz, sy);
        if (house) expect(house).toEqual({ assetId: GALLERY_PIECES.medium.id, across: GALLERY_PIECES.medium.wallHalfDepthM * sz, scaleX: sx, scaleY: sy });
        const block = galleryFor('d-osm-residential-large-mansard', id, sx, sz, sy);
        if (block) expect(block).toEqual({ assetId: GALLERY_PIECES.large.id, across: GALLERY_PIECES.large.wallHalfDepthM * sz, scaleX: sx, scaleY: sy });
      }),
    );
  });

  it('leaves the flat-roofed, two-storey and New England forms, and anything else', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('d-osm-residential-medium-flat', 'd-osm-residential-medium-low', 'd-osm-residential-medium-gable-low-timber', 'd-osm-residential-medium-decker', 'd-osm-residential-large', 'd-osm-residential-large-setback', 'd-osm-house-small'),
        fc.nat(),
        (base, id) => galleryFor(base, id, 1, 1, 1) === null,
      ),
    );
  });

  it('takes a quarter of them: at 0.4 Prague drew 164 and +6 % triangles', () => {
    expect(GALLERY_SHARE).toBe(0.25);
  });

  it('is a central European form', () => {
    expect([...GALLERY_CLIMATES]).toEqual(['continental']);
  });
});
