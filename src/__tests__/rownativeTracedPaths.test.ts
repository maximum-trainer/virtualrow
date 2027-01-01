import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveCourseGeometry, type RownativeCourseGeometryInput } from '../lib/adapters/rownativeGeometry';
import { tracedPathFor, withTracedPath } from '../lib/adapters/rownativeTracedPaths';
import { RownativeService } from '../lib/adapters/rownativeService';
import { RouteService } from '../lib/adapters/routeService';
import { distanceBetweenMeters, polylineLengthMeters } from '../lib/utils/coordinateUtils';

/**
 * #1567: Stonehaven Return (175, 181) and Catterline Return (176, 182) carry
 * only a Start and a Finish gate at one harbour. Their sea line is traced
 * from the OSM coastline (scripts/trace-coastal-courses.py) and supplied as
 * the course `path` when the course file has none.
 */

const fixture = (id: string): RownativeCourseGeometryInput =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'rownative', `${id}.json`), 'utf8')) as RownativeCourseGeometryInput;

const STONEHAVEN = { lat: 56.959242, lng: -2.199927 };
const CATTERLINE = { lat: 56.894481, lng: -2.215664 };

const farthestFrom = (line: { lat: number; lng: number }[], from: { lat: number; lng: number }) =>
  line.reduce((best, p) => (distanceBetweenMeters(p, from) > distanceBetweenMeters(best, from) ? p : best), line[0]!);

describe('traced sea lines for the coastal Return courses (#1567)', () => {
  it.each([
    ['175', '175', STONEHAVEN, CATTERLINE],
    ['181', '175', STONEHAVEN, CATTERLINE],
    ['176', '176', CATTERLINE, STONEHAVEN],
    ['182', '176', CATTERLINE, STONEHAVEN],
  ])('course %s rows out to the other harbour and back on its traced line', async (id, file, home, turn) => {
    const course = withTracedPath({ ...fixture(file), id });
    const resolved = await resolveCourseGeometry(course);
    expect(resolved.source).toBe('path');
    const km = polylineLengthMeters(resolved.coordinates) / 1000;
    expect(km).toBeGreaterThan(16);
    expect(km).toBeLessThan(20);
    expect(distanceBetweenMeters(resolved.coordinates[0]!, home)).toBeLessThan(250);
    expect(distanceBetweenMeters(resolved.coordinates.at(-1)!, home)).toBeLessThan(250);
    // It turns at the other harbour: it reaches it, and goes no farther.
    const nearestTurn = Math.min(...resolved.coordinates.map((p) => distanceBetweenMeters(p, turn)));
    expect(nearestTurn).toBeLessThan(250);
    const homeToTurn = distanceBetweenMeters(home, turn);
    expect(distanceBetweenMeters(farthestFrom(resolved.coordinates, home), home)).toBeLessThan(homeToTurn + 400);
  });

  it('keeps the outbound and homebound legs apart, so the row never lies on itself', () => {
    const path = tracedPathFor('175')!;
    const mid = Math.floor(path.length / 4);
    const out = { lat: path[mid]!.lat, lng: path[mid]!.lon };
    const nearestBack = path.slice(Math.ceil(path.length / 2))
      .reduce((min, p) => Math.min(min, distanceBetweenMeters(out, { lat: p.lat, lng: p.lon })), Infinity);
    expect(nearestBack).toBeGreaterThan(40);
  });

  it('lets a path in the course file outrank the traced one', () => {
    const own = [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }];
    expect(withTracedPath({ ...fixture('175'), path: own }).path).toBe(own);
  });

  it('leaves a course without a traced line untouched', () => {
    expect(tracedPathFor('150')).toBeUndefined();
    const course = fixture('150');
    expect(withTracedPath(course)).toEqual(course);
  });

  it('imports Stonehaven Return through the service without a waterway lookup', async () => {
    const routes = new RouteService();
    const body = fixture('175');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body),
    });
    const findPath = vi.fn().mockResolvedValue(null);
    const service = new RownativeService(
      fetchMock as unknown as typeof fetch,
      (data) => routes.importRouteFromRownative(data),
      { findPath },
    );
    const route = await service.importCourseById('175');
    expect(route.geometrySource).toBe('path');
    expect(findPath).not.toHaveBeenCalled();
  });
});
