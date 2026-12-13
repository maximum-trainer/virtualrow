#!/usr/bin/env node
// #1194 FR4: cache last week's (Sunday–Saturday, UTC) top-20 most-rowed routes
// from the production Worker into the repository. Run weekly by
// .github/workflows/top-routes.yml; FR1's coverage report ranks courses by it.
//
// A missing API base URL, a Worker error or a week with no rows leaves the
// previous file in place and exits 0, so the scheduled job stays green.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_OUT = resolve(ROOT, 'public/assets/rownative/top-routes.json');

const isRoute = (r) =>
  r && typeof r.routeId === 'string' && Number.isInteger(r.riders) && Number.isInteger(r.sessions);

export async function cacheTopRoutes({
  apiBaseUrl,
  fetchImpl = fetch,
  outPath = DEFAULT_OUT,
  now = Date.now,
  log = console.log,
}) {
  if (!apiBaseUrl) {
    log('top-routes: no API base URL; skipping.');
    return 'skipped';
  }
  const url = `${apiBaseUrl.replace(/\/$/, '')}/api/routes/top`;
  let body;
  try {
    const res = await fetchImpl(url);
    if (!res.ok) {
      log(`top-routes: ${url} answered ${res.status}; keeping the previous file.`);
      return 'skipped';
    }
    body = await res.json();
  } catch (err) {
    log(`top-routes: ${url} unreachable (${err instanceof Error ? err.message : err}); keeping the previous file.`);
    return 'skipped';
  }
  if (typeof body?.weekStart !== 'string' || !Array.isArray(body.routes) || !body.routes.every(isRoute)) {
    log('top-routes: unexpected response shape; keeping the previous file.');
    return 'skipped';
  }
  if (body.routes.length === 0) {
    log(`top-routes: no rows for the week of ${body.weekStart}; keeping the previous file.`);
    return 'skipped';
  }
  const file = {
    generatedAt: new Date(now()).toISOString(),
    weekStart: body.weekStart,
    weekEnd: body.weekEnd,
    routes: body.routes.map(({ routeId, routeName, riders, sessions }) => ({
      routeId,
      routeName: routeName ?? null,
      riders,
      sessions,
    })),
  };
  writeFileSync(outPath, `${JSON.stringify(file, null, 2)}\n`);
  log(`top-routes: wrote ${file.routes.length} routes for ${file.weekStart}..${file.weekEnd}.`);
  return 'written';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await cacheTopRoutes({ apiBaseUrl: process.env.TOP_ROUTES_API_BASE_URL ?? process.env.VITE_API_BASE_URL ?? '' });
}
