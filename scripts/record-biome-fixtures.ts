// Records the real-route biome fixtures for #712 FR8 / #725 FR10.
//
//   npx vite-node scripts/record-biome-fixtures.ts [--force] courseId ...
//
// For a course the #493 OSM reference set (src/__tests__/fixtures/osm/) does
// not cover: fetch its rownative course file (kept under
// src/__tests__/fixtures/rownative/), resolve its route the way an import
// does, send the enrichment's own water and scenery Overpass queries, and
// keep the water elements (for the shore mask) and the land areas the
// shoreline probes land in. Writes src/__tests__/fixtures/biomes/<id>.osm.json.
// Needs network access to raw.githubusercontent.com and overpass-api.de.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { resolveCourseGeometry, type RownativeCourseGeometryInput } from '../src/lib/services/rownativeGeometry';
import {
  OVERPASS_API_URL,
  SHORE_QUERY_MARGIN_METERS,
  buildBoundingBox,
  buildOverpassSceneryQuery,
  buildOverpassWaterQuery,
  type OverpassElement,
} from '../src/lib/services/routeEnrichmentService';
import { buildWaterMask, isLandInWaterArea, isWaterArea, pointInPolygon } from '../src/lib/utils/osmWaterMask';
import { LAND_PROBE_METERS, detectRoute, localProjection, pointAlong, routeLength } from '../src/lib/utils/shoreDetection';
import { buildShoreAreas } from '../src/lib/utils/shoreBiomes';
import { biomeForTags } from '../src/lib/scenery/biomeMap';

globalThis.DOMParser ??= new JSDOM().window.DOMParser;

const ROWNATIVE = join(process.cwd(), 'src/__tests__/fixtures/rownative');
const OUT = join(process.cwd(), 'src/__tests__/fixtures/biomes');
const MIRROR = 'https://raw.githubusercontent.com/rownative/courses/main/courses';

const overpass = async (query: string): Promise<OverpassElement[]> => {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await fetch(OVERPASS_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': 'virtualrow-fixture-recorder (github.com/maximum-trainer/virtualrow)',
      },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (response.ok) return ((await response.json()) as { elements?: OverpassElement[] }).elements ?? [];
    console.warn(`  Overpass HTTP ${response.status}, attempt ${attempt}`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 15_000));
  }
  throw new Error('Overpass failed three times');
};

const strip = ({ nodes: _n, bounds: _b, ...element }: OverpassElement & { nodes?: unknown; bounds?: unknown }) => element;

const record = async (id: number, force: boolean) => {
  const target = join(OUT, `${id}.osm.json`);
  if (!force && existsSync(target)) return console.log(`${id}: already recorded`);
  const coursePath = join(ROWNATIVE, `${id}.json`);
  if (!existsSync(coursePath)) {
    const res = await fetch(`${MIRROR}/${id}.json`);
    if (!res.ok) throw new Error(`course ${id}: HTTP ${res.status}`);
    writeFileSync(coursePath, `${JSON.stringify(await res.json(), null, 2)}\n`);
  }
  const course = JSON.parse(readFileSync(coursePath, 'utf8')) as RownativeCourseGeometryInput & { name?: string };
  const { coordinates: route } = await resolveCourseGeometry(course);
  const bounds = buildBoundingBox(route, SHORE_QUERY_MARGIN_METERS);
  const water = (await overpass(buildOverpassWaterQuery(route))).filter(
    (e) => isWaterArea(e.tags ?? {}) || isLandInWaterArea(e.tags ?? {}) || e.tags?.waterway !== undefined || e.tags?.natural === 'coastline',
  );
  const scenery = await overpass(buildOverpassSceneryQuery(route));
  const samples = detectRoute(route, buildWaterMask(water, { coastlineBounds: bounds })).samples;
  // Keep only the land areas some shoreline probe lands in.
  const candidates = scenery.filter((e) => biomeForTags(e.tags, String(id), () => undefined).level !== 'default');
  const areas = candidates.map((e) => buildShoreAreas([e]));
  const used = new Set<number>();
  const { toMetres, toCoordinate } = localProjection(route[0]);
  const points = route.map(toMetres);
  const sorted = [...samples].sort((a, b) => a.distanceMeters - b.distanceMeters);
  for (let d = 0; d <= routeLength(points); d += 25) {
    const at = d + 12.5;
    const { position, heading } = pointAlong(points, at);
    const nearest = sorted.reduce((best, s) => (Math.abs(s.distanceMeters - at) < Math.abs(best.distanceMeters - at) ? s : best), sorted[0]);
    for (const sign of [1, -1]) {
      // A generous band either side of the measured shore, so interpolation cannot miss an area.
      const shore = (sign > 0 ? nearest.leftShoreMeters : nearest.rightShoreMeters) ?? 20;
      for (const out of [shore, shore + LAND_PROBE_METERS / 2, shore + LAND_PROBE_METERS]) {
        const point = toCoordinate({ x: position.x - heading.y * sign * out, y: position.y + heading.x * sign * out });
        areas.forEach((own, index) => {
          if (own.some((a) => pointInPolygon(point, a.polygon))) used.add(index);
        });
      }
    }
  }
  const land = candidates.filter((_, index) => used.has(index)).map(strip);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    target,
    `${JSON.stringify({ courseId: id, name: course.name ?? `course ${id}`, recordedAt: new Date().toISOString(), route, bounds, water: water.map(strip), land })}\n`,
  );
  console.log(`${id}: ${water.length} water elements, ${land.length} of ${scenery.length} land elements kept`);
};

const args = process.argv.slice(2);
const force = args.includes('--force');
for (const id of args.map(Number).filter(Number.isFinite)) await record(id, force);
