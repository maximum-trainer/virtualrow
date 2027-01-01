/**
 * Vitest for snap-osm.mjs: moving named venue kits onto the OpenStreetMap
 * feature they depict. Overpass is stubbed with recorded fixtures; the live
 * query runs on the Actions runner.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  MAX_SNAP_LATERAL_M,
  MAX_SNAP_M,
  distanceToChains,
  featureOf,
  formatSnapSummary,
  matchAnchor,
  namePattern,
  normaliseName,
  overpassQuery,
  slugTerms,
  snapVenues,
} from '../scenery-generation/snap-osm.mjs';
import { gateChain, metresBetween } from '../scenery-generation/venues.mjs';

const ROOT = process.cwd();
const fixture = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const bostonFeatures = [
  ...fixture('src/__tests__/fixtures/osm/61.json').elements,
  ...fixture('src/__tests__/fixtures/osm/153.json').elements,
]
  .map(featureOf)
  .filter(Boolean);

const anchor = (modelId, kind, lat, lng, over = {}) => ({
  modelId,
  assetPath: `/assets/scenery/tier-r/1/${modelId}.glb`,
  lat,
  lng,
  kind,
  authoredLateralMeters: kind === 'span' ? 0 : 40,
  orientationDegrees: 0,
  scale: 1,
  sourceCourseId: '1',
  ...over,
});
const node = (id, name, lat, lon, tags = {}) => ({ type: 'node', id, lat, lon, tags: { name, ...tags } });

describe('slugTerms / normaliseName', () => {
  it('keeps the place name and drops the describing words', () => {
    expect(slugTerms('r-142-weeks-footbridge')).toMatchObject({ distinctive: ['weeks'], structural: true });
    expect(slugTerms('r-153-charles-granite-seawall')).toMatchObject({ structural: false });
    expect(slugTerms('r-164-grosskraftwerk-mannheim').distinctive).toEqual(['mannheim']);
  });

  it('folds accents and ß so Czech and German names match', () => {
    expect(normaliseName('Großkraftwerk Mannheim')).toBe('grosskraftwerk mannheim');
    expect(normaliseName('Vyšehradský železniční most')).toBe('vysehradsky zeleznicni most');
  });
});

describe('matchAnchor on the recorded Boston OSM', () => {
  it('moves the Newell boathouse from 1.5 km out onto Newell Boat House', () => {
    const m = matchAnchor(anchor('r-153-newell-boathouse', 'bank', 42.3575042, -71.1171012), bostonFeatures);
    expect(m.feature.name).toBe('Newell Boat House');
    expect(m.distance).toBeGreaterThan(1000);
    expect(m.distance).toBeLessThan(MAX_SNAP_M);
  });

  it('does not take "Harvard University IT" for a Harvard house tower', () => {
    expect(matchAnchor(anchor('r-153-harvard-house-tower', 'bank', 42.3581941, -71.1188194), bostonFeatures).feature).toBeUndefined();
  });

  it('leaves generic dressing where it is', () => {
    expect(matchAnchor(anchor('r-153-charles-granite-seawall', 'bank', 42.369, -71.123), bostonFeatures)).toEqual({ skip: 'generic dressing' });
  });
});

describe('matchAnchor rules', () => {
  const here = { lat: 42.37, lng: -71.12 };

  it('snaps a span only to a bridge', () => {
    const features = [
      node(1, 'Weeks Hall', 42.3701, -71.1201, { building: 'university' }),
      { type: 'way', id: 2, center: { lat: 42.3712, lon: -71.1225 }, tags: { name: 'John W. Weeks Bridge', bridge: 'yes', highway: 'footway' } },
    ].map(featureOf);
    expect(matchAnchor(anchor('r-142-weeks-footbridge', 'span', here.lat, here.lng), features).feature.id).toBe(2);
  });

  it('takes a bank kit confirmed by a tag when the name alone does not say it', () => {
    const features = [node(3, 'Saratoga Battle Monument', 43.0, -73.6, { historic: 'monument' })].map(featureOf);
    expect(matchAnchor(anchor('r-143-saratoga-monument', 'bank', 43.005, -73.6), features).feature.id).toBe(3);
  });

  it('leaves a kit alone when two differently named features fit equally', () => {
    const features = [
      node(4, 'Thyro Boathouse North', 52.25, 6.85, { building: 'boathouse' }),
      node(5, 'Thyro Boathouse South', 52.251, 6.851, { building: 'boathouse' }),
    ].map(featureOf);
    expect(matchAnchor(anchor('r-146-thyro-boathouse', 'bank', 52.25, 6.85), features).skip).toMatch(/ambiguous/);
  });

  it('takes the bridge outline when the road on it carries another name (one structure)', () => {
    // Hamburg: the road "Krugkoppel" on the bridge, and "Krugkoppelbrücke" the bridge itself.
    const features = [
      { type: 'way', id: 40, center: { lat: 53.57965, lon: 9.99990 }, tags: { name: 'Krugkoppel', bridge: 'yes', highway: 'secondary' } },
      { type: 'way', id: 41, center: { lat: 53.57958, lon: 9.99978 }, tags: { name: 'Krugkoppelbrücke', man_made: 'bridge' } },
    ].map(featureOf);
    expect(matchAnchor(anchor('r-123-krugkoppel-bridge', 'span', 53.5796, 9.9998), features).feature.id).toBe(41);
  });

  it('still leaves a span alone between two named bridges apart from each other', () => {
    const features = [
      { type: 'way', id: 42, center: { lat: 53.6077, lon: 9.9957 }, tags: { name: 'Alsterdorfer Brücke', man_made: 'bridge' } },
      { type: 'way', id: 43, center: { lat: 53.6120, lon: 9.9990 }, tags: { name: 'Alsterbrücke Ohlsdorf', man_made: 'bridge' } },
    ].map(featureOf);
    expect(matchAnchor(anchor('r-124-alster-brick-arch-bridge', 'span', 53.6077, 9.9957), features).skip).toMatch(/ambiguous/);
  });

  it('does not take "Vysehrad Monsters" for the Vysehrad basilica (a short word inside a longer one)', () => {
    const features = [node(7, 'Vyšehrad Monsters', 50.064, 14.418, { tourism: 'artwork' })].map(featureOf);
    expect(matchAnchor(anchor('r-171-vysehrad-basilica-on-rock', 'bank', 50.064, 14.419), features).feature).toBeUndefined();
  });

  it('does not read "cam" inside "Cambridge"', () => {
    const features = [
      { type: 'way', id: 8, center: { lat: 52.21, lon: 0.14 }, tags: { name: 'Cambridge Line', bridge: 'yes', railway: 'rail' } },
    ].map(featureOf);
    expect(matchAnchor(anchor('r-1-cam-railway-girder-bridge', 'span', 52.21, 0.141), features).feature).toBeUndefined();
  });

  it('does not put a railway bridge kit on a footbridge', () => {
    const features = [
      { type: 'way', id: 9, center: { lat: 52.216, lon: 0.147 }, tags: { name: 'Abbey-Chesterton Bridge', bridge: 'yes', highway: 'cycleway' } },
    ].map(featureOf);
    expect(matchAnchor(anchor('r-1-chesterton-railway-bridge', 'span', 52.216, 0.146), features).feature).toBeUndefined();
  });

  it('puts a railway bridge kit on the railway bridge of that name', () => {
    const features = [
      { type: 'way', id: 10, center: { lat: 52.216, lon: 0.147 }, tags: { name: 'Chesterton Railway Bridge', bridge: 'yes', railway: 'rail' } },
    ].map(featureOf);
    expect(matchAnchor(anchor('r-1-chesterton-railway-bridge', 'span', 52.216, 0.146), features).feature.id).toBe(10);
  });

  it('prefers the feature named just for the landmark over one that borrows its name', () => {
    const features = [
      node(11, 'Dunster House Mail Center', 42.3685, -71.1167, { amenity: 'post_office', building: 'yes' }),
      node(12, 'Dunster House', 42.3683, -71.1169, { building: 'university' }),
    ].map(featureOf);
    expect(matchAnchor(anchor('r-142-dunster-house-tower', 'bank', 42.369, -71.117), features).feature.id).toBe(12);
  });

  it('does not take "Harvard Towers" for a Harvard house tower', () => {
    const features = [node(13, 'Harvard Towers', 42.36, -71.10, { building: 'apartments' })].map(featureOf);
    expect(matchAnchor(anchor('r-153-harvard-house-tower', 'bank', 42.365, -71.11), features).feature).toBeUndefined();
  });

  it('does not take "Harvard House of Pizza" for a Harvard house tower (the pair\'s "house" is no corroboration)', () => {
    const features = [node(14, 'Harvard House of Pizza', 42.3832828, -71.1197976, { amenity: 'restaurant' })].map(featureOf);
    expect(matchAnchor(anchor('r-153-harvard-house-tower', 'bank', 42.3581941, -71.1188194), features).feature).toBeUndefined();
  });

  it('still takes a Harvard house tower that a tag confirms', () => {
    const features = [node(15, 'Harvard House', 42.359, -71.119, { man_made: 'tower' })].map(featureOf);
    expect(matchAnchor(anchor('r-153-harvard-house-tower', 'bank', 42.3581941, -71.1188194), features).feature?.id).toBe(15);
  });

  it('does not reach past the snap radius', () => {
    const far = node(6, 'Newell Boat House', 42.37 + (MAX_SNAP_M + 500) / 111_320, -71.12, { building: 'boathouse' });
    expect(matchAnchor(anchor('r-153-newell-boathouse', 'bank', 42.37, -71.12), [featureOf(far)]).skip).toBe('no OSM match');
  });
});

describe('road-number spans', () => {
  // Lake Quinsigamond: Route 9 (the Burns Bridge) and I-290 cross the lake on
  // ways tagged by `ref`; their kits carry the number, not a name.
  const way = (id, ref, lat, lon, tags = {}) => ({ type: 'way', id, center: { lat, lon }, tags: { ref, bridge: 'yes', highway: 'primary', ...tags } });
  const lake = [[{ lat: 42.262, lng: -71.7545 }, { lat: 42.278, lng: -71.7545 }]];

  it('reads a road number from the slug', () => {
    expect(slugTerms('r-1-route-9-arch-bridge').refs).toEqual(['9']);
    expect(slugTerms('r-116-i290-lake-bridge').refs).toEqual(['290']);
    expect(slugTerms('r-142-weeks-footbridge').refs).toEqual([]);
  });

  it('names a feature that has only a ref by its ref', () => {
    expect(featureOf(way(7, 'MA 9', 42.27, -71.75)).name).toBe('MA 9');
  });

  it('snaps a numbered span to the bridge carrying that road, nearest the course', () => {
    const features = [
      way(10, 'MA 9', 42.2703, -71.7700), // overpass on land, nearer the stale anchor
      way(11, 'MA 9', 42.2703, -71.7541), // over the lake
      way(12, 'I 290', 42.2703, -71.7545),
      way(13, 'MA 90', 42.2703, -71.7545),
    ].map(featureOf);
    const a = anchor('r-1-route-9-arch-bridge', 'span', 42.2701, -71.7650);
    expect(matchAnchor(a, features, lake).feature.id).toBe(11);
    expect(matchAnchor(anchor('r-116-i290-lake-bridge', 'span', 42.2701, -71.7600), features, lake).feature.id).toBe(12);
  });

  it('matches the number whole, in a list of refs, and only on a bridge', () => {
    const features = [
      way(20, 'US 20;MA 9', 42.2703, -71.7545),
      { type: 'way', id: 21, center: { lat: 42.2703, lon: -71.7545 }, tags: { ref: 'MA 9', highway: 'primary' } },
    ].map(featureOf);
    expect(matchAnchor(anchor('r-1-route-9-arch-bridge', 'span', 42.27, -71.755), features, lake).feature.id).toBe(20);
    expect(matchAnchor(anchor('r-1-route-9-arch-bridge', 'span', 42.27, -71.755), [features[1]], lake).skip).toBe('no OSM match');
  });

  it('falls back to the road number when a numbered span\'s place word names no bridge', () => {
    const features = [way(30, 'NY 29', 43.1110, -73.5790)].map(featureOf);
    const a = anchor('r-143-route-29-schuylerville-bridge', 'span', 43.1100, -73.5800);
    expect(slugTerms(a.modelId)).toMatchObject({ distinctive: ['schuylerville'], refs: ['29'] });
    expect(matchAnchor(a, features).feature.id).toBe(30);
  });

  it('keeps the named bridge over a numbered one when the name matches', () => {
    const features = [
      way(31, 'NY 29', 43.1110, -73.5790),
      { type: 'way', id: 32, center: { lat: 43.1105, lon: -73.5795 }, tags: { name: 'Schuylerville Bridge', bridge: 'yes', highway: 'primary' } },
    ].map(featureOf);
    expect(matchAnchor(anchor('r-143-route-29-schuylerville-bridge', 'span', 43.11, -73.58), features).feature.id).toBe(32);
  });

  it('asks Overpass for bridges by number inside the box, only when a kit has one', () => {
    const q = overpassQuery('1,2,3,4', [], ['9', '290']);
    expect(q).toContain('way["bridge"]["ref"](1,2,3,4)->.r;');
    expect(q).toContain('way.r["ref"~"(^|[^0-9])(9|290)([^0-9]|$)"]');
    expect(q).toContain('out center tags;');
    expect(overpassQuery('1,2,3,4', ['newell'])).not.toContain('->.r');
  });

  it('queries a venue whose only nameable kit is a numbered bridge', async () => {
    let asked = 0;
    const { venues: next } = await snapVenues(
      { v: { name: 'Quinsigamond', courses: ['1'], anchors: [anchor('r-1-route-9-arch-bridge', 'span', 42.2701, -71.7513)] } },
      { featuresFor: async () => { asked++; return [featureOf(way(11, 'MA 9', 42.2703, -71.7541))]; }, chainsFor: async () => lake },
    );
    expect(asked).toBe(1);
    expect(next.v.anchors[0]).toMatchObject({ lat: 42.2703, lng: -71.7541, osm: { id: 11, name: 'MA 9' } });
  });
});

describe('snapVenues', () => {
  const course = { polygons: [{ order: 0, points: [{ lat: 42.36, lon: -71.13 }] }, { order: 1, points: [{ lat: 42.38, lon: -71.13 }] }] };
  const venues = {
    'v-61': {
      name: 'Charles',
      courses: ['61', '153'],
      anchors: [
        anchor('r-153-newell-boathouse', 'bank', 42.3575042, -71.1171012, { authoredLateralMeters: 45 }),
        anchor('r-153-charles-granite-seawall', 'bank', 42.369, -71.123),
      ],
    },
  };

  it('moves the matched kit, records the OSM feature, and leaves the rest untouched', async () => {
    const { venues: next, rows } = await snapVenues(venues, {
      featuresFor: async () => bostonFeatures,
      chainsFor: async () => [gateChain(course)],
    });
    const [newell, seawall] = next['v-61'].anchors;
    expect(newell.osm).toMatchObject({ type: 'way', id: 29822119, name: 'Newell Boat House' });
    expect(metresBetween(newell, { lat: 42.36974526, lng: -71.1258835 })).toBeLessThan(0.1);
    expect(seawall).toEqual(venues['v-61'].anchors[1]);
    expect(venues['v-61'].anchors[0].osm).toBeUndefined();
    expect(rows.find((r) => r.osm)).toMatchObject({ modelId: 'r-153-newell-boathouse', osm: 'Newell Boat House' });
  });

  it('widens a moved bank kit\'s offset to its real distance from the course line', async () => {
    const { venues: next } = await snapVenues(venues, {
      featuresFor: async () => bostonFeatures,
      chainsFor: async () => [gateChain(course)],
    });
    const newell = next['v-61'].anchors[0];
    expect(newell.authoredLateralMeters).toBe(Math.max(45, Math.round(distanceToChains(newell, [gateChain(course)]))));
  });

  it('leaves a bank kit in place when its feature lies past the reach of every course line', async () => {
    const far = node(16, 'Newell Boat House', 42.37, -71.13 + (MAX_SNAP_LATERAL_M + 300) / (111_320 * Math.cos((42.37 * Math.PI) / 180)), { building: 'boathouse' });
    const { venues: next, rows } = await snapVenues(venues, {
      featuresFor: async () => [featureOf(far)],
      chainsFor: async () => [gateChain(course)],
    });
    expect(next['v-61'].anchors[0]).toEqual(venues['v-61'].anchors[0]);
    expect(rows.find((r) => r.modelId === 'r-153-newell-boathouse').skip).toMatch(/from the course/);
  });

  it('leaves a venue in place, and says why, when Overpass does not answer', async () => {
    const { venues: next, rows } = await snapVenues(venues, { featuresFor: async () => null, chainsFor: async () => [] });
    expect(next).toEqual(venues);
    expect(rows.find((r) => r.modelId === 'r-153-newell-boathouse').skip).toMatch(/Overpass did not answer/);
  });

  it('skips the Overpass query for a venue with nothing nameable', async () => {
    let asked = 0;
    await snapVenues(
      { v: { name: 'v', courses: ['1'], anchors: [anchor('r-1-poplar-row', 'bank', 52, 6)] } },
      { featuresFor: async () => { asked++; return []; }, chainsFor: async () => [] },
    );
    expect(asked).toBe(0);
  });
});

describe('summary and query', () => {
  it('lists what moved and why named kits stayed', () => {
    const md = formatSnapSummary([
      { venueId: 'v-61', modelId: 'r-153-newell-boathouse', moved: 1542, osm: 'Newell Boat House' },
      { venueId: 'v-61', modelId: 'r-153-harvard-house-tower', skip: 'no OSM match' },
      { venueId: 'v-61', modelId: 'r-153-charles-granite-seawall', skip: 'generic dressing' },
    ]);
    expect(md).toContain('| v-61 | `r-153-newell-boathouse` | Newell Boat House | 1542 |');
    expect(md).toContain('r-153-harvard-house-tower`: no OSM match');
    expect(md).not.toContain('seawall');
  });

  it('asks Overpass for named structures and bridges with their centres', () => {
    const q = overpassQuery('1,2,3,4');
    expect(q).toContain('nwr["name"]["bridge"](1,2,3,4);');
    expect(q).toContain('nwr["name"]["building"](1,2,3,4);');
    expect(q).toContain('out center tags;');
  });

  it('narrows each key to the venue\'s names, loosely enough for accents and ß', () => {
    const re = new RegExp(namePattern(['vysehrad', 'grosskraftwerk']), 'i');
    expect(re.test('Vyšehrad')).toBe(true);
    expect(re.test('Großkraftwerk Mannheim')).toBe(true);
    expect(re.test('Vyšehradský železniční most')).toBe(true);
    expect(re.test('Charles River')).toBe(false);
    expect(re.test('Newell Boat House')).toBe(false);
  });

  it('filters names inside the box\'s set, never as the first filter', () => {
    const q = overpassQuery('1,2,3,4', ['newell']);
    expect(q).toContain('nwr["name"]["building"](1,2,3,4);');
    expect(q).toContain(')->.all;nwr.all["name"~"');
    expect(q).not.toMatch(/nwr\["name"~/);
  });
});
