// Overpass fallback (option 1, the maintainer 12-13): the bake answers its Overpass
// queries from Geofabrik extracts. These tests pin the evaluator to the
// Overpass semantics the app's queries rely on.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseOpl, decodeOpl, emptyStore, type OsmStore } from '../../scripts/osmLocal/opl';
import {
  UnsupportedOverpassQuery,
  evaluateOverpassQuery,
  parseOverpassQuery,
  queryReach,
  queryTagKeys, queryTagSets,
} from '../../scripts/osmLocal/overpassLocal';
import { regionsFromIndex, smallestRegionFor } from '../../scripts/osmLocal/geofabrikRegions';
import { LocalOsmSource, courseBounds, courseGatePoints, OSM_FILTER_EXPRESSIONS } from '../../scripts/osmLocal/localOsmSource';
import { buildOverpassSceneryQuery, buildOverpassWaterQuery } from '../lib/adapters/routeEnrichmentService';
import { buildBuiltFootprintQuery, buildBuiltLandmarkQuery, buildLandCoverQuery } from '../lib/adapters/landscapeService';
import { buildWaterQueryForBox } from '../lib/adapters/overpassWaterCache';

/** A short straight course heading north at 42°N 71°W, ~1.1 km long. */
const course = [
  { lat: 42.0, lng: -71.0 },
  { lat: 42.005, lng: -71.0 },
  { lat: 42.01, lng: -71.0 },
];

const allQueries = () => [
  buildOverpassWaterQuery(course),
  buildWaterQueryForBox({ minLat: 41.99, minLng: -71.01, maxLat: 42.02, maxLng: -70.99 }),
  buildOverpassSceneryQuery(course),
  buildLandCoverQuery(course, 180),
  buildBuiltFootprintQuery(course, 180),
  buildBuiltLandmarkQuery(course, 180),
];

describe('OPL', () => {
  it('reads nodes, ways and relations with escaped tags and roles', () => {
    const store = parseOpl(
      [
        'n1 Tname=A%20%b%2c%c%3d%d%40%e%25%f x-71 y42',
        'n2 T x-71 y42.001',
        'n3 T x y',
        'w10 Twaterway=river Nn1,n2',
        'r20 Ttype=multipolygon,natural=water Mw10@outer,n2@,r7@sub%20%area',
        '',
      ].join('\n'),
    );
    expect(store.nodes.get(1)).toEqual({ id: 1, lat: 42, lon: -71, tags: { name: 'A b,c=d@e%f' } });
    expect(store.nodes.get(2)).toEqual({ id: 2, lat: 42.001, lon: -71 });
    expect(store.nodes.has(3)).toBe(false);
    expect(store.ways.get(10)).toEqual({ id: 10, nodes: [1, 2], tags: { waterway: 'river' } });
    expect(store.relations.get(20)?.members).toEqual([
      { type: 'way', ref: 10, role: 'outer' },
      { type: 'node', ref: 2, role: '' },
      { type: 'relation', ref: 7, role: 'sub area' },
    ]);
    expect(decodeOpl('caf%e9%')).toBe('café');
  });
});

describe('the query subset', () => {
  it("parses every query the bake sends", () => {
    for (const query of allQueries()) expect(() => parseOverpassQuery(query)).not.toThrow();
  });

  it('keeps every tag key the queries filter on through osmium tags-filter', () => {
    const kept = new Set(OSM_FILTER_EXPRESSIONS.map((e) => (e.split('/')[1] ?? '').split('=')[0]));
    for (const query of allQueries()) {
      for (const key of queryTagKeys(parseOverpassQuery(query))) expect(kept, `key "${key}"`).toContain(key);
    }
  });

  // A key alone is not enough: `amenity=place_of_worship` keeps no car park.
  it('keeps the values the queries ask for, not only their keys', () => {
    const kept = new Set(OSM_FILTER_EXPRESSIONS.map((e) => e.split('/')[1] ?? ''));
    const lost = allQueries()
      .flatMap((query) => queryTagSets(parseOverpassQuery(query)))
      .filter((tags) => !tags.some((t) => kept.has(t) || kept.has(t.split('=')[0] ?? t)))
      .map((tags) => tags.join(' & '));
    expect([...new Set(lost)]).toEqual([]);
  });

  it.each([
    ['[out:json];node["a"](1,2,3,4);out body;', /out geom/],
    ['[out:json];node["a"](poly:"1 2 3 4");out geom;', /unsupported filter/],
    ['[out:json];is_in(42,-71);out geom;', /unsupported statement/],
    ['[out:json];node(1,2,3,4)(if:length() > 3);out geom;', /unsupported condition/],
    ['[out:json];node[!"a"](1,2,3,4);out geom;', /negated/],
    ['[out:csv(name)];node["a"](1,2,3,4);out geom;', /unsupported setting/],
    ['[out:json];node["a"](1,2,3,4);', /no out statement/],
    ['[out:json];way(w.x);out geom;', /not supported/],
  ])('refuses %s', (query, message) => {
    expect(() => parseOverpassQuery(query)).toThrow(UnsupportedOverpassQuery);
    expect(() => parseOverpassQuery(query)).toThrow(message);
  });

  it('reaches the radius past the polyline', () => {
    const reach = queryReach(parseOverpassQuery(buildLandCoverQuery(course)));
    expect(reach?.south).toBeCloseTo(42 - 2000 / 111_320, 5);
    expect(reach?.north).toBeCloseTo(42.01 + 2000 / 111_320, 5);
    expect(reach!.east - -71).toBeCloseTo(2000 / (111_320 * Math.cos((42.01 * Math.PI) / 180)), 4);
  });
});

/** Degrees of longitude per metre at 42°N, and of latitude. */
const LNG_M = 1 / (111_320 * Math.cos((42 * Math.PI) / 180));
const LAT_M = 1 / 111_320;

const fixture = (): OsmStore => {
  const store = emptyStore();
  let nextNode = 1000;
  const node = (lat: number, lng: number, tags?: Record<string, string>, id = nextNode++) => {
    store.nodes.set(id, tags ? { id, lat, lon: lng, tags } : { id, lat, lon: lng });
    return id;
  };
  const way = (id: number, nodes: number[], tags?: Record<string, string>) => store.ways.set(id, tags ? { id, nodes, tags } : { id, nodes });
  /** A closed square, its south-west corner dx m east and dy m north of (42.005, -71). */
  const ring = (dx: number, dy: number, size: number) => {
    const at = (x: number, y: number) => node(42.005 + y * LAT_M, -71 + x * LNG_M);
    const a = at(dx, dy);
    return [a, at(dx + size, dy), at(dx + size, dy + size), at(dx, dy + size), a];
  };
  // A building 250 m east of the line, and one 350 m east.
  way(100, ring(250, 0, 20), { building: 'yes' });
  way(101, ring(350, 0, 20), { building: 'yes' });
  // A wood whose outline is 3 km away on every side: it surrounds the course but no segment comes near.
  way(102, ring(-3000, -3000, 6000), { landuse: 'forest' });
  // A bridge crossing the line, and a road and a footway that meet its ends.
  const west = node(42.002, -71 - 30 * LNG_M, undefined, 11);
  const east = node(42.002, -71 + 30 * LNG_M, undefined, 12);
  way(200, [west, east], { bridge: 'yes', highway: 'primary' });
  way(201, [node(42.002, -71 - 300 * LNG_M), west], { highway: 'primary' });
  way(202, [east, node(42.002, -71 + 300 * LNG_M)], { highway: 'footway' });
  way(203, [node(42.0, -71 + 100 * LNG_M), node(42.01, -71 + 100 * LNG_M)], { railway: 'rail' });
  // Landmarks: a 40 m tower 1.5 km away, a 10 m mast, a church 3 km away.
  node(42.005, -71 + 1500 * LNG_M, { man_made: 'tower', height: '40' }, 22);
  node(42.005, -71 + 200 * LNG_M, { man_made: 'mast', height: '10 m' }, 23);
  node(42.005, -71 + 3000 * LNG_M, { building: 'church' }, 24);
  // A water relation, and a big island relation.
  way(300, ring(-100, -100, 200));
  store.relations.set(400, { id: 400, members: [{ type: 'way', ref: 300, role: 'outer' }], tags: { type: 'multipolygon', natural: 'water' } });
  store.relations.set(401, {
    id: 401,
    members: Array.from({ length: 600 }, (_, i) => ({ type: 'way' as const, ref: i === 0 ? 300 : 1_000_000 + i, role: 'outer' })),
    tags: { type: 'multipolygon', place: 'island' },
  });
  return store;
};

const ids = (elements: Array<{ type: string; id: number }>) => elements.map((e) => `${e.type}/${e.id}`).sort();

describe('evaluation', () => {
  const store = fixture();

  it('matches a way by its segments near the line, not by surrounding it (around)', () => {
    const q = `[out:json];(way["building"](around:300,42,-71,42.01,-71);way["landuse"](around:2000,42,-71,42.01,-71););out geom qt;`;
    expect(ids(evaluateOverpassQuery(parseOverpassQuery(q), store))).toEqual(['way/100']);
  });

  it('follows bridges to the roads on their nodes, and collects named sets into the union', () => {
    const q = `[out:json];(
      way["bridge"](around:300,42,-71,42.01,-71)->.bridges;
      .bridges;
      node(w.bridges)->.bridgeNodes;
      way(bn.bridgeNodes)["highway"];
      way(bn.bridgeNodes)["railway"];
    );out geom qt;`;
    const out = evaluateOverpassQuery(parseOverpassQuery(q), store);
    expect(ids(out)).toEqual(['node/11', 'node/12', 'way/200', 'way/201', 'way/202']);
    const bridge = out.find((e) => e.id === 200);
    expect(bridge?.nodes).toEqual([11, 12]);
    expect(bridge?.geometry).toEqual([
      { lat: 42.002, lon: -71 - 30 * LNG_M },
      { lat: 42.002, lon: -71 + 30 * LNG_M },
    ]);
    expect(bridge?.bounds).toEqual({ minlat: 42.002, minlon: -71 - 30 * LNG_M, maxlat: 42.002, maxlon: -71 + 30 * LNG_M });
    expect(bridge?.tags).toEqual({ bridge: 'yes', highway: 'primary' });
  });

  it('applies number() and count_members() conditions', () => {
    const q = `[out:json];(
      nwr["height"](if: number(t["height"]) > 30)(around:2000,42,-71,42.01,-71);
      relation["place"~"^(island|islet)$"](41.9,-71.1,42.1,-70.9)(if:count_members() < 500);
      relation["natural"~"^(water)$"](41.9,-71.1,42.1,-70.9)(if:count_members() < 500);
    );out geom qt;`;
    expect(ids(evaluateOverpassQuery(parseOverpassQuery(q), store))).toEqual(['node/22', 'relation/400']);
  });

  it('writes relation members with their geometry and the relation bounds', () => {
    const q = `[out:json];relation["natural"="water"](41.9,-71.1,42.1,-70.9);out geom;`;
    const [lake] = evaluateOverpassQuery(parseOverpassQuery(q), store);
    expect(lake?.members?.[0]?.role).toBe('outer');
    expect(lake?.members?.[0]?.geometry).toHaveLength(5);
    expect(lake?.bounds?.minlon).toBeCloseTo(-71 - 100 * LNG_M, 9);
    expect(lake?.bounds?.minlat).toBeCloseTo(42.005 - 100 * LAT_M, 9);
    expect(lake?.tags?.['natural']).toBe('water');
  });

  it('matches a way crossing a box with no node inside it (bbox)', () => {
    const q = `[out:json];way["railway"](42.004,-70.9990,42.006,-70.9985);out geom;`;
    // The rail line passes through the box; its two nodes are outside.
    expect(ids(evaluateOverpassQuery(parseOverpassQuery(q), store))).toEqual(['way/203']);
    const miss = `[out:json];way["railway"](42.004,-70.99,42.006,-70.98);out geom;`;
    expect(evaluateOverpassQuery(parseOverpassQuery(miss), store)).toEqual([]);
  });

  it('runs the real scenery and landmark queries', () => {
    expect(ids(evaluateOverpassQuery(parseOverpassQuery(buildOverpassSceneryQuery(course)), store))).toEqual(
      expect.arrayContaining(['way/100', 'way/200', 'way/201', 'way/202']),
    );
    const landmarks = ids(evaluateOverpassQuery(parseOverpassQuery(buildBuiltLandmarkQuery(course)), store));
    expect(landmarks).toContain('node/22');
    expect(landmarks).toContain('node/23');
    expect(landmarks).not.toContain('node/24');
  });
});

describe('Geofabrik regions', () => {
  const square = (w: number, s: number, e: number, n: number) => [[[w, s], [e, s], [e, n], [w, n], [w, s]]];
  const index = {
    type: 'FeatureCollection',
    features: [
      { properties: { id: 'north-america', urls: { pbf: 'https://x/na.osm.pbf' } }, geometry: { type: 'Polygon', coordinates: square(-170, 10, -50, 80) } },
      { properties: { id: 'us/massachusetts', urls: { pbf: 'https://x/ma.osm.pbf' } }, geometry: { type: 'MultiPolygon', coordinates: [square(-73.5, 41.2, -69.9, 42.9)] } },
      { properties: { id: 'no-pbf' }, geometry: { type: 'Polygon', coordinates: square(-72, 41, -70, 43) } },
      {
        properties: { id: 'holey', urls: { pbf: 'https://x/h.osm.pbf' } },
        geometry: { type: 'Polygon', coordinates: [square(-72, 42, -71, 42.5)[0], square(-71.8, 42.1, -71.2, 42.4)[0]] },
      },
    ],
  };
  const regions = regionsFromIndex(index);

  it('picks the smallest region holding the whole area', () => {
    expect(smallestRegionFor(regions, { south: 42.3, west: -71.2, north: 42.4, east: -71.0 })?.id).toBe('us/massachusetts');
    expect(smallestRegionFor(regions, { south: 42.3, west: -74, north: 42.4, east: -71.0 })?.id).toBe('north-america');
    expect(smallestRegionFor(regions, { south: 0, west: 0, north: 1, east: 1 })).toBeNull();
  });

  it('respects holes and skips regions without a download', () => {
    expect(regions.map((r) => r.id)).toEqual(['north-america', 'us/massachusetts', 'holey']);
    // Inside "holey"'s hole: Massachusetts is next smallest.
    expect(smallestRegionFor(regions, { south: 42.2, west: -71.6, north: 42.3, east: -71.4 })?.id).toBe('us/massachusetts');
    expect(smallestRegionFor(regions, { south: 42.02, west: -71.98, north: 42.05, east: -71.9 })?.id).toBe('holey');
  });
});

describe('LocalOsmSource failures', () => {
  it('names the URL that failed, so the error log can group it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'osm-local-fail-'));
    try {
      const source = new LocalOsmSource({
        cacheDir: dir,
        indexUrl: 'https://geofabrik.test/index-v1.json',
        fetchImpl: async () => {
          throw new TypeError('fetch failed');
        },
        run: async () => {
          throw new Error('osmium must not run without a region');
        },
      });
      await expect(source.answer(buildOverpassSceneryQuery(course))).rejects.toMatchObject({ name: 'LocalOsmError', url: 'https://geofabrik.test/index-v1.json' });
      // No region holds the area: refused before any download.
      const empty = new LocalOsmSource({
        cacheDir: dir,
        indexUrl: 'https://geofabrik.test/empty.json',
        fetchImpl: async () => new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 }),
      });
      await expect(empty.answer(buildOverpassSceneryQuery(course))).rejects.toThrow(/no Geofabrik region/);
      await expect(empty.answer('[out:json];is_in(42,-71);out geom;')).rejects.toBeInstanceOf(UnsupportedOverpassQuery);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Course 179: the waterway walk was the region's first query, so its 180 s
// budget ran out waiting on Scotland's 582 s download and the course baked
// as a straight gate chain. The bake now loads the course's area first.
describe('LocalOsmSource.prepare', () => {
  it('loads the area once, ahead, so the queries that follow read it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'osm-local-prepare-'));
    try {
      const calls: string[] = [];
      const opl = ['n6 v1 x-71.0004 y42.0', 'n7 v1 x-70.9996 y42.0', 'w101 v1 Tbridge=yes,highway=residential Nn6,n7'].join('\n');
      const source = new LocalOsmSource({
        cacheDir: dir,
        indexUrl: 'https://geofabrik.test/index-v1.json',
        fetchImpl: async (input) =>
          String(input).endsWith('index-v1.json')
            ? new Response(JSON.stringify({ type: 'FeatureCollection', features: [{ properties: { id: 'test/region', urls: { pbf: 'https://geofabrik.test/region.osm.pbf' } }, geometry: { type: 'Polygon', coordinates: [[[-72, 41], [-70, 41], [-70, 46], [-72, 46], [-72, 41]]] } }] }), { status: 200 })
            : new Response('pbf', { status: 200 }),
        run: async (_command, args) => {
          calls.push(args[0]!);
          const out = args[args.indexOf('-o') + 1]!;
          writeFileSync(out, args[0] === 'cat' ? opl : 'pbf');
        },
        log: () => undefined,
      });
      expect(await source.prepare(courseBounds(course, 1_000))).toBe('test/region');
      expect(calls).toEqual(['tags-filter', 'extract', 'cat']);
      const answer = await source.answer(buildOverpassSceneryQuery(course));
      expect(ids(answer.elements)).toContain('way/101');
      expect(calls).toHaveLength(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// The whole path with the real osmium: a tiny region file served as the Geofabrik download.
const hasOsmium = (() => {
  try {
    execFileSync('osmium', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasOsmium)('LocalOsmSource with osmium', () => {
  const dir = mkdtempSync(join(tmpdir(), 'osm-local-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('downloads, filters, extracts and answers the scenery query', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
  <node id="1" lat="42.005" lon="-70.997"/><node id="2" lat="42.005" lon="-70.9967"/>
  <node id="3" lat="42.0052" lon="-70.9967"/><node id="4" lat="42.0052" lon="-70.997"/>
  <node id="5" lat="42.005" lon="-70.99"><tag k="amenity" v="cafe"/></node>
  <node id="6" lat="42.0" lon="-71.0004"/><node id="7" lat="42.0" lon="-70.9996"/>
  <node id="8" lat="45.0" lon="-71"/><node id="9" lat="45.001" lon="-71"/>
  <way id="100"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="building" v="yes"/></way>
  <way id="101"><nd ref="6"/><nd ref="7"/><tag k="bridge" v="yes"/><tag k="highway" v="residential"/></way>
  <way id="102"><nd ref="8"/><nd ref="9"/><tag k="building" v="far"/></way>
</osm>`;
    writeFileSync(join(dir, 'region.osm'), xml);
    execFileSync('osmium', ['cat', '-o', join(dir, 'region.osm.pbf'), join(dir, 'region.osm')]);
    const pbf = readFileSync(join(dir, 'region.osm.pbf'));
    const index = {
      type: 'FeatureCollection',
      features: [{ properties: { id: 'test/region', urls: { pbf: 'https://geofabrik.test/region.osm.pbf' } }, geometry: { type: 'Polygon', coordinates: [[[-72, 41], [-70, 41], [-70, 46], [-72, 46], [-72, 41]]] } }],
    };
    const requested: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith('index-v1.json')) return new Response(JSON.stringify(index), { status: 200 });
      if (url.endsWith('region.osm.pbf')) return new Response(pbf, { status: 200 });
      return new Response('nope', { status: 404 });
    };
    const logs: string[] = [];
    const source = new LocalOsmSource({ cacheDir: join(dir, 'cache'), fetchImpl, indexUrl: 'https://geofabrik.test/index-v1.json', log: (m) => logs.push(m) });
    const answer = await source.answer(buildOverpassSceneryQuery(course));
    expect(answer.region).toBe('test/region');
    expect(ids(answer.elements)).toEqual(['node/6', 'node/7', 'way/100', 'way/101']);
    // A second query inside the same area reads the loaded extract: no new download.
    await source.answer(buildBuiltFootprintQuery(course));
    expect(requested.filter((u) => u.endsWith('.pbf'))).toHaveLength(1);
    expect(logs.filter((l) => l.includes('nodes,'))).toHaveLength(1);
  }, 60_000);
});

describe('courseGatePoints', () => {
  it('reads every gate point of a rownative course file', () => {
    const raw = JSON.stringify({ id: 179, polygons: [{ name: 'Start', points: [{ lat: 55.9, lon: -4.5 }, { lat: 55.91, lon: -4.51 }] }, { name: 'Finish', points: [{ lat: 55.8, lon: -4.3 }] }] });
    expect(courseGatePoints(raw)).toEqual([{ lat: 55.9, lng: -4.5 }, { lat: 55.91, lng: -4.51 }, { lat: 55.8, lng: -4.3 }]);
  });

  it('is empty for a file it cannot read', () => {
    expect(courseGatePoints('not json')).toEqual([]);
    expect(courseGatePoints('{"polygons":[{"points":[{"lat":"x"}]}]}')).toEqual([]);
  });
});

describe('courseBounds', () => {
  it('is the box around the course, widened by the margin', () => {
    const b = courseBounds([{ lat: 55.9, lng: -4.5 }, { lat: 55.8, lng: -4.3 }], 1_000);
    expect(b.south).toBeCloseTo(55.8 - 1_000 / 111_320, 6);
    expect(b.north).toBeCloseTo(55.9 + 1_000 / 111_320, 6);
    expect(b.west).toBeLessThan(-4.5);
    expect(b.east).toBeGreaterThan(-4.3);
  });
});
