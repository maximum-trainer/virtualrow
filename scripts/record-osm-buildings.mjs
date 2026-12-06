// #1040 FR7 — expand osm fixtures 61/175 to include buildings.
//
//   node scripts/record-osm-buildings.mjs [id ...]
//
// Reads the existing fixture (reusing its `route` and `bounds` so the recording
// stays deterministic), runs the production Overpass water+scenery queries,
// merges the responses, filters to the elements the mask + scenery needs
// (water/coastline/waterway + buildings + man_made=tower/chimney/mast +
// building:part), and overwrites the fixture. `totalElements` records the
// pre-filter count across both queries. Overpass is called with a short wait
// between fetches per the API's usage policy.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const OUT = join(process.cwd(), 'src/__tests__/fixtures/osm');
const SCENERY_CORRIDOR_METERS = 300;
const CORRIDOR_SPACING_METERS = 100;
const CORRIDOR_MAX_POINTS = 200;
const SHORE_QUERY_MARGIN_METERS = 650;

const WATER_AREA_TAGS = [
  ['natural', ['water', 'bay', 'strait']],
  ['waterway', ['riverbank', 'dock', 'boatyard']],
  ['landuse', ['reservoir', 'basin']],
];
const LAND_IN_WATER_TAGS = [
  ['place', ['island', 'islet']],
  ['natural', ['bare_rock', 'shoal']],
  ['man_made', ['pier', 'breakwater', 'groyne']],
];
const MAN_MADE_KEEP = new Set(['tower', 'chimney', 'mast']);

const matches = (table, tags) =>
  table.some(([k, vs]) => tags[k] !== undefined && vs.includes(tags[k]));

const isWaterArea = (tags = {}) => matches(WATER_AREA_TAGS, tags);
const isLandInWaterArea = (tags = {}) => matches(LAND_IN_WATER_TAGS, tags);

const keep = (element) => {
  const tags = element.tags ?? {};
  if (isWaterArea(tags) || isLandInWaterArea(tags)) return true;
  if (tags.waterway !== undefined) return true;
  if (tags.natural === 'coastline') return true;
  if (tags.building !== undefined) return true;
  if (tags['building:part'] !== undefined) return true;
  if (tags.man_made !== undefined && MAN_MADE_KEEP.has(tags.man_made)) return true;
  return false;
};

const distanceBetweenLatLng = (lat1, lng1, lat2, lng2) => {
  const dy = (lat2 - lat1) * 111_320;
  const dx = (lng2 - lng1) * 111_320 * Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot(dx, dy);
};

const buildBoundingBox = (coordinates, marginMeters = 200) => {
  const lats = coordinates.map((c) => c.lat);
  const lngs = coordinates.map((c) => c.lng);
  const centerLat = lats.reduce((a, b) => a + b, 0) / coordinates.length;
  const latMargin = marginMeters / 111_320;
  const lngMargin = marginMeters / (111_320 * Math.max(Math.cos((centerLat * Math.PI) / 180), 0.1));
  return {
    minLat: Math.min(...lats) - latMargin,
    minLng: Math.min(...lngs) - lngMargin,
    maxLat: Math.max(...lats) + latMargin,
    maxLng: Math.max(...lngs) + lngMargin,
  };
};
const bboxString = (b) => `${b.minLat},${b.minLng},${b.maxLat},${b.maxLng}`;

const corridorPolyline = (coordinates) => {
  if (coordinates.length === 0) return '';
  let total = 0;
  for (let i = 1; i < coordinates.length; i++) {
    total += distanceBetweenLatLng(coordinates[i - 1].lat, coordinates[i - 1].lng, coordinates[i].lat, coordinates[i].lng);
  }
  const spacing = Math.max(CORRIDOR_SPACING_METERS, total / (CORRIDOR_MAX_POINTS - 2));
  const kept = [coordinates[0]];
  let since = 0;
  for (let i = 1; i < coordinates.length; i++) {
    since += distanceBetweenLatLng(coordinates[i - 1].lat, coordinates[i - 1].lng, coordinates[i].lat, coordinates[i].lng);
    const last = i === coordinates.length - 1;
    if (since >= spacing || last) {
      kept.push(coordinates[i]);
      since = 0;
    }
  }
  return kept.map((c) => `${c.lat},${c.lng}`).join(',');
};

// Mirror of `buildWaterQueryForBox` in src/lib/adapters/overpassWaterCache.ts
// (including the Great Britain-sized `count_members < 500` cap on island
// relations: on a coast the landmass itself is a place=island relation and
// the coastline already says where its land is).
const WATER_NATURAL_VALUES = '^(water|bay|strait|coastline|bare_rock|shoal)$';
const ISLAND_RELATION_MAX_MEMBERS = 500;
const buildOverpassWaterQuery = (coordinates) => {
  const bbox = bboxString(buildBoundingBox(coordinates, SHORE_QUERY_MARGIN_METERS));
  return `
[out:json][timeout:30];
(
  way["natural"~"${WATER_NATURAL_VALUES}"](${bbox});
  relation["natural"~"${WATER_NATURAL_VALUES}"](${bbox});
  way["waterway"](${bbox});
  relation["waterway"](${bbox});
  way["landuse"~"^(reservoir|basin)$"](${bbox});
  way["place"~"^(island|islet)$"](${bbox});
  relation["place"~"^(island|islet)$"](${bbox})(if:count_members() < ${ISLAND_RELATION_MAX_MEMBERS});
  node["place"~"^(island|islet)$"](${bbox});
  way["man_made"~"^(pier|breakwater|groyne)$"](${bbox});
);
out geom qt;
`;
};

const buildOverpassSceneryQuery = (coordinates) => {
  const bbox = bboxString(buildBoundingBox(coordinates));
  const corridor = `around:${SCENERY_CORRIDOR_METERS},${corridorPolyline(coordinates)}`;
  return `
[out:json][timeout:30];
(
  way["building"](${corridor});
  relation["building"](${corridor});
  way["building:part"](${corridor});
  relation["building:part"](${corridor});
  way["man_made"="tower"](${corridor});
  node["man_made"="tower"](${corridor});
  way["man_made"="chimney"](${corridor});
  node["man_made"="chimney"](${corridor});
  way["man_made"="mast"](${corridor});
  node["man_made"="mast"](${corridor});
  way["bridge"](${corridor});
  way["landuse"](${bbox});
  relation["landuse"](${bbox});
  way["natural"](${bbox});
  relation["natural"](${bbox});
  way["leisure"](${bbox});
  relation["leisure"](${bbox});
  node["natural"](${bbox});
);
out geom qt;
`;
};

const mergeElements = (...lists) => {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const el of list) {
      const key = el.id !== undefined ? `${el.type}/${el.id}` : `_/${out.length}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(el);
    }
  }
  return out;
};

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const fetchElements = async (query) => {
  let lastErr;
  for (let attempt = 1; attempt <= 12; attempt++) {
    const url = MIRRORS[(attempt - 1) % MIRRORS.length];
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'virtualrow-fixture-recorder (github.com/maximum-trainer/virtualrow)',
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (r.ok) return (await r.json()).elements ?? [];
      console.warn(`  Overpass HTTP ${r.status} from ${url}, attempt ${attempt}`);
      lastErr = new Error(`HTTP ${r.status}`);
    } catch (e) {
      console.warn(`  Overpass fetch failed from ${url}, attempt ${attempt}: ${e.message || e}`);
      lastErr = e;
    }
    await new Promise((res) => setTimeout(res, attempt * 15_000));
  }
  throw lastErr ?? new Error('Overpass failed');
};

const idsArg = process.argv.slice(2).map(Number).filter(Number.isFinite);
const COURSES = idsArg.length > 0 ? idsArg : [61, 175];

for (const id of COURSES) {
  const path = join(OUT, `${id}.json`);
  const fixture = JSON.parse(readFileSync(path, 'utf8'));
  const route = fixture.route;
  console.log(`${id} ${fixture.name ?? ''}: ${route.length} route points`);

  const waterQ = buildOverpassWaterQuery(route);
  const sceneryQ = buildOverpassSceneryQuery(route);

  const water = await fetchElements(waterQ);
  console.log(`  water query: ${water.length} elements`);
  await new Promise((res) => setTimeout(res, 5_000));
  const scenery = await fetchElements(sceneryQ);
  console.log(`  scenery query: ${scenery.length} elements`);

  const merged = mergeElements(water, scenery);
  const elements = merged.filter(keep);
  const buildings = elements.filter((e) => e.tags?.building !== undefined).length;
  console.log(`  kept ${elements.length} of ${merged.length} (${buildings} with building=*)`);

  const bounds = fixture.bounds ?? buildBoundingBox(route, SHORE_QUERY_MARGIN_METERS);
  const out = {
    ...fixture,
    bounds,
    recordedAt: new Date().toISOString(),
    totalElements: merged.length,
    elements,
  };
  writeFileSync(path, `${JSON.stringify(out)}\n`);
  console.log(`  wrote ${path}`);
  await new Promise((res) => setTimeout(res, 5_000));
}
