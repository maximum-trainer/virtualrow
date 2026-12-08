/**
 * Real-course geolocation sanity for the tier-r registry.
 *
 * `routePlacements.test.ts` validates the schema and that every GLB
 * referenced by `public/assets/scenery/route-placements.json` exists on
 * disk. This file adds the geolocation half: each placement's
 * `distanceAlongRouteMeters` must fit inside the rownative course it
 * is keyed by, and its `lateralOffsetMeters` has to sit within a
 * reasonable band off the centreline — so an authoring mistake that
 * puts a boathouse 10 km past the finish, or a lateral offset in
 * degrees instead of metres, fails here rather than at render time.
 *
 * The one allowance is a small set of tall landmarks (Saratoga
 * monument etc.) that legitimately sit far off the water — those are
 * named in `FAR_LATERAL_EXCEPTIONS` so the test keeps the general
 * bound tight.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { parseRoutePlacements } from '../routePlacements';

const REPO_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '..', '..', '..', '..',
);
const REGISTRY_PATH = join(REPO_ROOT, 'public', 'assets', 'scenery', 'route-placements.json');
const ROWNATIVE_INDEX_PATH = join(REPO_ROOT, 'public', 'assets', 'rownative', 'rownative-index.json');

interface RownativeIndexEntry {
  readonly id: string | number;
  readonly distanceMeters?: number;
}

/**
 * Upper bound on lateral offset for a routine placement. The tier-r
 * registry's generic bank-side props land inside 200 m; this gives a
 * 10× slack for legitimate lakefront buildings and headland props
 * without accepting a km-vs-m unit mix-up.
 */
const MAX_LATERAL_OFFSET_M = 2_000;

/**
 * Tall landmarks visible from a long way — allowed past
 * {@link MAX_LATERAL_OFFSET_M}. Keep the set short so a new entry past
 * the bound is a deliberate decision.
 */
const FAR_LATERAL_EXCEPTIONS: ReadonlySet<string> = new Set();

/** How much past the course's own distance a placement may still sit (5%). */
const COURSE_LENGTH_TOLERANCE = 1.05;

/** Reasonable range for `scale`. */
const MIN_SCALE = 0.1;
const MAX_SCALE = 20;

const loadIndex = (): Map<string, number | undefined> => {
  const raw = JSON.parse(readFileSync(ROWNATIVE_INDEX_PATH, 'utf8')) as
    | RownativeIndexEntry[]
    | { courses?: RownativeIndexEntry[] };
  const entries = Array.isArray(raw) ? raw : (raw.courses ?? []);
  const map = new Map<string, number | undefined>();
  for (const entry of entries) {
    map.set(String(entry.id), entry.distanceMeters);
  }
  return map;
};

const loadRegistry = () =>
  parseRoutePlacements(JSON.parse(readFileSync(REGISTRY_PATH, 'utf8')) as unknown);

describe('tier-r placement geolocation (real courses)', () => {
  const registry = loadRegistry();
  const index = loadIndex();

  it('every tier-r route id matches a known rownative course (or the Willowbrook demo)', () => {
    const unknown: string[] = [];
    for (const routeId of Object.keys(registry.placements)) {
      if (routeId === '1') continue;
      if (!index.has(routeId)) unknown.push(routeId);
    }
    expect(
      unknown,
      `tier-r route ids with no rownative-index entry: ${unknown.join(', ')}`,
    ).toEqual([]);
  });

  it('no placement sits past the course it is keyed by', () => {
    const offenders: string[] = [];
    for (const [routeId, list] of Object.entries(registry.placements)) {
      const courseMeters = index.get(routeId);
      if (courseMeters === undefined || !(courseMeters > 0)) continue;
      for (const p of list) {
        if (p.distanceAlongRouteMeters > courseMeters * COURSE_LENGTH_TOLERANCE) {
          offenders.push(
            `${routeId}:${p.modelId} at ${p.distanceAlongRouteMeters} m past course length ${courseMeters} m`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no placement starts at a negative distance', () => {
    for (const [routeId, list] of Object.entries(registry.placements)) {
      for (const p of list) {
        expect(
          p.distanceAlongRouteMeters,
          `${routeId}:${p.modelId} distanceAlongRouteMeters`,
        ).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('every lateral offset sits inside the sensible band', () => {
    const offenders: string[] = [];
    for (const [routeId, list] of Object.entries(registry.placements)) {
      for (const p of list) {
        if (FAR_LATERAL_EXCEPTIONS.has(p.modelId)) continue;
        if (Math.abs(p.lateralOffsetMeters) > MAX_LATERAL_OFFSET_M) {
          offenders.push(
            `${routeId}:${p.modelId} lateralOffsetMeters=${p.lateralOffsetMeters} (> ${MAX_LATERAL_OFFSET_M})`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('every orientation is finite and inside one full turn', () => {
    for (const [routeId, list] of Object.entries(registry.placements)) {
      for (const p of list) {
        expect(
          Number.isFinite(p.orientationDegrees),
          `${routeId}:${p.modelId} orientationDegrees`,
        ).toBe(true);
        expect(
          Math.abs(p.orientationDegrees),
          `${routeId}:${p.modelId} orientationDegrees magnitude`,
        ).toBeLessThanOrEqual(360);
      }
    }
  });

  it('every scale sits in a reasonable band', () => {
    for (const [routeId, list] of Object.entries(registry.placements)) {
      for (const p of list) {
        expect(p.scale, `${routeId}:${p.modelId} scale min`).toBeGreaterThanOrEqual(MIN_SCALE);
        expect(p.scale, `${routeId}:${p.modelId} scale max`).toBeLessThanOrEqual(MAX_SCALE);
      }
    }
  });
});

describe('tier-r venue anchors (real courses)', () => {
  const registry = loadRegistry();

  it('every anchored kit has a sensible lateral offset, orientation and scale', () => {
    for (const [venueId, venue] of Object.entries(registry.venues ?? {})) {
      for (const a of venue.anchors) {
        const where = `${venueId}:${a.modelId}`;
        expect(a.authoredLateralMeters, where).toBeLessThanOrEqual(MAX_LATERAL_OFFSET_M);
        expect(Math.abs(a.orientationDegrees), where).toBeLessThanOrEqual(360);
        expect(a.scale, where).toBeGreaterThanOrEqual(MIN_SCALE);
        expect(a.scale, where).toBeLessThanOrEqual(MAX_SCALE);
        if (a.kind === 'span') expect(a.authoredLateralMeters, where).toBe(0);
      }
    }
  });

  it('files every venue course in the rownative index', () => {
    const index = loadIndex();
    const unknown = Object.values(registry.venues ?? {})
      .flatMap((v) => v.courses)
      .filter((c) => !index.has(c));
    expect(unknown).toEqual([]);
  });
});
