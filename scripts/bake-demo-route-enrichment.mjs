#!/usr/bin/env node
// Bake OSM water + scenery + OpenTopoData elevation for the bundled demo route
// (#1203). Produces three bundled assets under public/assets/rownative/, which
// the RouteEnrichmentService reads at runtime for the demo route so guests
// never reach Overpass / OpenTopoData / Open-Meteo.
//
// Runs on a GitHub-hosted Actions runner (see .github/workflows/osm-fixtures.yml).
// Overpass and OpenTopoData are proxy-denied from the cloud session runner and
// from the laptop RC Linux VM.
//
// Usage: node scripts/bake-demo-route-enrichment.mjs <course_id>

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const courseId = process.argv[2] ?? '142';

const OVERPASS_API_URL = 'https://overpass-api.de/api/interpreter';
const OPENTOPODATA_URL = 'https://api.opentopodata.org/v1/aster30m';
const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/elevation';
const SHORE_QUERY_MARGIN_METERS = 650;
const SCENERY_CORRIDOR_METERS = 300;
const CORRIDOR_SPACING_METERS = 100;
const CORRIDOR_MAX_POINTS = 200;
const OUT_DIR = join(repoRoot, 'public', 'assets', 'rownative');

// ---------- rownative → demo polyline ----------

const rownativePath = join(repoRoot, 'src', '__tests__', 'fixtures', 'rownative', `${courseId}.json`);
const course = JSON.parse(readFileSync(rownativePath, 'utf8'));

const gateCentroid = (points) => {
  const seen = new Set();
  const uniq = [];
  for (const p of points) {
    const key = `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniq.push(p);
  }
  return {
    lat: uniq.reduce((s, p) => s + p.lat, 0) / uniq.length,
    lng: uniq.reduce((s, p) => s + p.lon, 0) / uniq.length,
  };
};

const haversine = (a, b) => {
  const R = 6371008.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const la1 = toRad(a.lat);
  const la2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

const densify = (pts, maxGapMeters) => {
  if (pts.length < 2) return pts.slice();
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const d = haversine(prev, curr);
    if (d > maxGapMeters) {
      const steps = Math.ceil(d / maxGapMeters);
      for (let s = 1; s < steps; s += 1) {
        const t = s / steps;
        out.push({
          lat: prev.lat + (curr.lat - prev.lat) * t,
          lng: prev.lng + (curr.lng - prev.lng) * t,
        });
      }
    }
    out.push(curr);
  }
  return out;
};

if (!Array.isArray(course.polygons) || course.polygons.length < 2) {
  throw new Error(`Course ${course.id} has no gate polygons`);
}
const ordered = [...course.polygons].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const gates = ordered.map((p) => gateCentroid(p.points));
const coordinates = densify(gates, 50);

// ---------- bounding box ----------

const metersToLat = (m) => m / 111_320;
const metersToLng = (m, lat) => m / (111_320 * Math.cos((lat * Math.PI) / 180));

const bbox = (coords, marginMeters) => {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const c of coords) {
    if (c.lat < minLat) minLat = c.lat;
    if (c.lat > maxLat) maxLat = c.lat;
    if (c.lng < minLng) minLng = c.lng;
    if (c.lng > maxLng) maxLng = c.lng;
  }
  const latPad = metersToLat(marginMeters);
  const midLat = (minLat + maxLat) / 2;
  const lngPad = metersToLng(marginMeters, midLat);
  return {
    minLat: minLat - latPad,
    maxLat: maxLat + latPad,
    minLng: minLng - lngPad,
    maxLng: maxLng + lngPad,
  };
};

// ---------- Overpass queries ----------
// Mirrors buildOverpassWaterQuery and buildOverpassSceneryQuery in
// src/lib/adapters/routeEnrichmentService.ts so the bundled response matches
// what runtime would ask for.

const waterQuery = (box) => `
[out:json][timeout:60];
(
  nwr[natural=water](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[natural=bay](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[natural=strait](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[natural=coastline](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[waterway=riverbank](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[waterway=dock](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[waterway=boatyard](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[landuse=reservoir](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[landuse=basin](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[waterway=river](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[waterway=stream](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[waterway=canal](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[place=island](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[place=islet](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[natural=bare_rock](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[natural=shoal](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[bridge](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
  nwr[man_made=pier](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});
);
out tags geom;`;

const corridorPoints = (coords) => {
  const stride = Math.max(1, Math.round(CORRIDOR_SPACING_METERS / 10));
  const picked = [];
  for (let i = 0; i < coords.length; i += stride) picked.push(coords[i]);
  if (picked.length > CORRIDOR_MAX_POINTS) {
    const step = picked.length / CORRIDOR_MAX_POINTS;
    const trimmed = [];
    for (let i = 0; i < CORRIDOR_MAX_POINTS; i += 1) trimmed.push(picked[Math.floor(i * step)]);
    return trimmed;
  }
  return picked;
};

const sceneryQuery = (coords) => {
  const around = corridorPoints(coords)
    .map((c) => `${c.lat},${c.lng}`)
    .join(',');
  return `
[out:json][timeout:60];
(
  nwr[building](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[building:part](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[man_made=tower](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[man_made=chimney](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[man_made=mast](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[landuse](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[natural=wood](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[natural=scrub](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[natural=grassland](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[natural=heath](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[natural=wetland](around:${SCENERY_CORRIDOR_METERS},${around});
  nwr[leisure=park](around:${SCENERY_CORRIDOR_METERS},${around});
);
out tags geom;`;
};

const fetchOverpass = async (query) => {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await fetch(OVERPASS_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': 'virtualrow-fixture-recorder (github.com/maximum-trainer/virtualrow)',
      },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (response.ok) {
      const payload = await response.json();
      return payload.elements ?? [];
    }
    console.warn(`  Overpass HTTP ${response.status}, attempt ${attempt}`);
    await new Promise((r) => setTimeout(r, attempt * 15_000));
  }
  throw new Error('Overpass failed three times');
};

// ---------- Elevation ----------
// Uses OpenTopoData (ASTER30m) first because it accepts large batches; falls
// back to Open-Meteo per-point only if OpenTopoData is throttling.

const fetchElevations = async (coords) => {
  const BATCH = 100;
  const out = [];
  for (let i = 0; i < coords.length; i += BATCH) {
    const batch = coords.slice(i, i + BATCH);
    const locations = batch.map((c) => `${c.lat},${c.lng}`).join('|');
    const url = `${OPENTOPODATA_URL}?locations=${encodeURIComponent(locations)}`;
    let ok = false;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const response = await fetch(url);
      if (response.ok) {
        const payload = await response.json();
        for (const result of payload.results ?? []) {
          out.push(typeof result?.elevation === 'number' ? result.elevation : null);
        }
        ok = true;
        break;
      }
      console.warn(`  OpenTopoData HTTP ${response.status}, attempt ${attempt}`);
      await new Promise((r) => setTimeout(r, attempt * 5_000));
    }
    if (!ok) {
      // Fall back to Open-Meteo per-batch.
      const latitude = batch.map((c) => c.lat).join(',');
      const longitude = batch.map((c) => c.lng).join(',');
      const response = await fetch(`${OPEN_METEO_URL}?latitude=${latitude}&longitude=${longitude}`);
      if (!response.ok) throw new Error(`Open-Meteo HTTP ${response.status}`);
      const payload = await response.json();
      for (const e of payload.elevation ?? []) out.push(typeof e === 'number' ? e : null);
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return out;
};

// ---------- Run ----------

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const box = bbox(coordinates, SHORE_QUERY_MARGIN_METERS);

  console.log(`[1/3] Overpass water (bbox ${box.minLat.toFixed(4)},${box.minLng.toFixed(4)} → ${box.maxLat.toFixed(4)},${box.maxLng.toFixed(4)})…`);
  const water = await fetchOverpass(waterQuery(box));
  console.log(`  ${water.length} elements`);
  await new Promise((r) => setTimeout(r, 5_000));

  console.log(`[2/3] Overpass scenery (${corridorPoints(coordinates).length} corridor points)…`);
  const scenery = await fetchOverpass(sceneryQuery(coordinates));
  console.log(`  ${scenery.length} elements`);
  await new Promise((r) => setTimeout(r, 5_000));

  console.log(`[3/3] Elevation (${coordinates.length} points)…`);
  const elevations = await fetchElevations(coordinates);
  console.log(`  ${elevations.length} samples`);

  const meta = {
    courseId,
    bakedAt: new Date().toISOString(),
    coordinateCount: coordinates.length,
    bounds: box,
  };

  writeFileSync(
    join(OUT_DIR, 'charles-demo-osm-water.json'),
    `${JSON.stringify({ ...meta, elements: water })}\n`,
  );
  writeFileSync(
    join(OUT_DIR, 'charles-demo-osm-scenery.json'),
    `${JSON.stringify({ ...meta, elements: scenery })}\n`,
  );
  writeFileSync(
    join(OUT_DIR, 'charles-demo-elevation.json'),
    `${JSON.stringify({ ...meta, elevation: elevations })}\n`,
  );

  console.log('done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
