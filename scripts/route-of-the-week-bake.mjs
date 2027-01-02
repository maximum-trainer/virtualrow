// #1654 FR2 — the route-of-the-week side of the landscape bake.
//
//   node scripts/route-of-the-week-bake.mjs course <apiBaseUrl>
//     prints next week's course id (revealed Thursday 00:00 UTC, D2-a), or
//     nothing when the Worker is unset, unreachable or has not revealed it.
//
//   node scripts/route-of-the-week-bake.mjs keep-complete <outDir> <existingDir>
//     drops a freshly baked bundle that has fewer layers than the published
//     one (a Geofabrik/Overpass/Open-Meteo outage mid-bake), so a re-bake
//     never replaces a complete bundle with a partial one. The published
//     bundle then stays, and the next run tries again.
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The layers a bundle holds, as scripts/landscape-bundle-index.mjs counts them. */
export function layersOf(bundle) {
  return {
    waterway: bundle?.waterway != null,
    landscape: bundle?.landscape != null,
    elevation: Array.isArray(bundle?.elevation) && bundle.elevation.length > 0,
  };
}

/** True when `fresh` lacks a layer that `published` has. */
export function isDowngrade(fresh, published) {
  const a = layersOf(fresh);
  const b = layersOf(published);
  return (b.waterway && !a.waterway) || (b.landscape && !a.landscape) || (b.elevation && !a.elevation);
}

const isChunk = (name) => /\.c\d+\.json$/.test(name);

/** Remove downgraded bundles (and their chunks) from `outDir`. Returns the course ids kept back. */
export function keepComplete(outDir, existingDir) {
  if (!existsSync(outDir) || !existsSync(existingDir)) return [];
  const dropped = [];
  for (const name of readdirSync(outDir)) {
    if (!name.endsWith('.json') || name === 'index.json' || isChunk(name) || name.endsWith('.terrain.json') || name.endsWith('.buildings.json')) continue;
    const publishedPath = join(existingDir, name);
    if (!existsSync(publishedPath)) continue;
    let fresh;
    let published;
    try {
      fresh = JSON.parse(readFileSync(join(outDir, name), 'utf8'));
      published = JSON.parse(readFileSync(publishedPath, 'utf8'));
    } catch {
      continue;
    }
    if (!isDowngrade(fresh, published)) continue;
    const courseId = name.slice(0, -'.json'.length);
    for (const other of readdirSync(outDir)) {
      if (other === name || (other.startsWith(`${courseId}.c`) && isChunk(other))) rmSync(join(outDir, other));
    }
    dropped.push(courseId);
  }
  return dropped;
}

/** Next week's course id from the Worker, or null. */
export async function nextCourse(apiBaseUrl, fetchImpl = fetch) {
  if (!apiBaseUrl) return null;
  try {
    const res = await fetchImpl(`${apiBaseUrl.replace(/\/+$/, '')}/api/route-of-the-week`);
    if (!res.ok) return null;
    const body = await res.json();
    const id = body?.next?.routeId;
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [command, a, b] = process.argv.slice(2);
  if (command === 'course') {
    const id = await nextCourse(a);
    if (id) process.stdout.write(id);
  } else if (command === 'keep-complete') {
    const dropped = keepComplete(a, b);
    for (const id of dropped) console.log(`::warning::course ${id}: the new bake is missing a layer the published bundle has; keeping the published one`);
  } else {
    console.error('usage: route-of-the-week-bake.mjs course <apiBaseUrl> | keep-complete <outDir> <existingDir>');
    process.exit(2);
  }
}
