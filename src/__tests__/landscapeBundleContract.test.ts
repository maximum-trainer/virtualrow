// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES,
  landscapeBundleUrl,
  parseLandscapeBundle,
} from '../lib/adapters/landscapeBundle';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';

/**
 * #1181 test case 5 — the published bundle for course 142 (Charles River,
 * DeWolfe to Soldiers Field) carries what a central-Boston row needs: at
 * least one bridge, at least a hundred buildings and a closed water polygon,
 * inside the 400 kB gzipped budget (test case 6).
 *
 * Opt-in. `LANDSCAPE_BUNDLE_DIR` reads a freshly baked folder (the bake
 * workflow runs this before it publishes); `LANDSCAPE_BUNDLE_URL` reads the
 * published site, e.g. https://maximum-trainer.github.io/virtualrow/app/
 * (the cloud session cannot reach Pages: run it from a desktop or a runner).
 * `npm run test:contract:landscape` runs it with the live-sources contract.
 */
const dir = process.env['LANDSCAPE_BUNDLE_DIR'];
const site = process.env['LANDSCAPE_BUNDLE_URL'];
const courseId = process.env['LANDSCAPE_BUNDLE_COURSE'] ?? '142';

const readBundle = async (): Promise<string> => {
  if (dir) return readFileSync(join(dir, `${courseId}.json`), 'utf8');
  const base = new URL(site ?? '').pathname;
  const url = new URL(landscapeBundleUrl(courseId, base), site);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  return response.text();
};

const isClosedWay = (points: Array<{ lat: number; lon: number }> | undefined) => {
  if (!points || points.length < 4) return false;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return first.lat === last.lat && first.lon === last.lon;
};

const isWaterArea = (e: OverpassElement) =>
  e.tags?.['natural'] === 'water' || e.tags?.['waterway'] === 'riverbank' || e.tags?.['water'] !== undefined;

const hasClosedWaterPolygon = (elements: OverpassElement[]) =>
  elements.some(
    (e) =>
      isWaterArea(e) &&
      ((e.type === 'way' && isClosedWay(e.geometry)) ||
        (e.type === 'relation' && (e.members ?? []).some((m) => m.role === 'outer' && (m.geometry?.length ?? 0) >= 2))),
  );

describe.skipIf(!dir && !site)(`landscape bundle contract, course ${courseId} (#1181 case 5)`, () => {
  if (dir && !existsSync(join(dir, `${courseId}.json`))) {
    it.skip(`no ${courseId}.json in ${dir}`, () => undefined);
    return;
  }

  it('is a current v1 bundle with the Charles River in it, inside the budget', async () => {
    const text = await readBundle();
    expect(gzipSync(text).length).toBeLessThanOrEqual(LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES);

    const parsed = parseLandscapeBundle(JSON.parse(text) as unknown, courseId);
    if (!parsed.ok) throw new Error(`bundle rejected: ${parsed.reason}`);
    const { bundle } = parsed;

    const bridges = bundle.scenery.filter((e) => e.tags?.['bridge'] !== undefined && e.tags?.['bridge'] !== 'no');
    const buildings = bundle.scenery.filter((e) => e.tags?.['building'] !== undefined);
    expect(bridges.length).toBeGreaterThanOrEqual(1);
    expect(buildings.length).toBeGreaterThanOrEqual(100);
    expect(hasClosedWaterPolygon(bundle.water)).toBe(true);

    // One elevation per route point: `coordinatesKey` is "<count>:<hash>".
    const points = Number(bundle.coordinatesKey.split(':')[0]);
    expect(bundle.elevation).toHaveLength(points);
  }, 60_000);
});
