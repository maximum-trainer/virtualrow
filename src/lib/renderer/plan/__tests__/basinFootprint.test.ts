import { describe, expect, it } from 'vitest';
import {
  BASIN_RADIUS_M,
  appendBasinDiscsToStrip,
  basinsForRoute,
  buildBasinDisc,
} from '../basinFootprint';
import { WATER_SURFACE_Y, buildWaterStrip } from '../waterStrip';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';

describe('basinsForRoute', () => {
  it('places discs one radius beyond each terminus along the tangent (D3-a)', () => {
    // Straight south-going route, length 300 m.
    const pts = [vec3(0, 0, 0), vec3(0, 0, -100), vec3(0, 0, -200), vec3(0, 0, -300)];
    const { start, finish } = basinsForRoute(pts);
    // Start terminus sits at (0, 0, 0), tangent points south (-Z); the start
    // basin extends backwards (north = +Z) one radius past the terminus.
    expect(start.center[0]).toBeCloseTo(0);
    expect(start.center[2]).toBeCloseTo(BASIN_RADIUS_M);
    // Finish terminus sits at (0, 0, -300), tangent still -Z; the finish
    // basin extends forwards one radius past the terminus.
    expect(finish.center[0]).toBeCloseTo(0);
    expect(finish.center[2]).toBeCloseTo(-300 - BASIN_RADIUS_M);
    expect(start.radius).toBeCloseTo(BASIN_RADIUS_M);
    expect(finish.radius).toBeCloseTo(BASIN_RADIUS_M);
  });

  it('matches the terminus tangent on a right-angle return leg', () => {
    // Go south then east, so the finish tangent points east (+X).
    const pts = [
      vec3(0, 0, 0),
      vec3(0, 0, -100),
      vec3(50, 0, -100),
      vec3(150, 0, -100),
    ];
    const { finish } = basinsForRoute(pts);
    // Finish basin should extend east beyond x = 150.
    expect(finish.center[0]).toBeGreaterThan(150);
    expect(finish.center[2]).toBeCloseTo(-100, 0);
  });

  it('still returns two basins on a closed loop (AC10 loop case)', () => {
    const pts = [vec3(0, 0, 0), vec3(100, 0, 0), vec3(100, 0, -100), vec3(0, 0, -100)];
    const { start, finish } = basinsForRoute(pts, { closed: true });
    // On a closed loop the start and finish tangents share the seam, so the
    // two discs end up along the same line through the terminus. Both must
    // exist with the configured radius.
    expect(start.radius).toBeCloseTo(BASIN_RADIUS_M);
    expect(finish.radius).toBeCloseTo(BASIN_RADIUS_M);
    // Terminus sits at (0, 0, 0); start sits one radius back along the
    // tangent, finish one radius forward — their midpoint is the terminus.
    expect((start.center[0] + finish.center[0]) / 2).toBeCloseTo(0, 0);
    expect((start.center[2] + finish.center[2]) / 2).toBeCloseTo(0, 0);
  });

  it('honours a custom radius', () => {
    const pts = [vec3(0, 0, 0), vec3(0, 0, -200)];
    const { start } = basinsForRoute(pts, { radius: 10 });
    expect(start.radius).toBe(10);
    expect(start.center[2]).toBeCloseTo(10);
  });

  it('returns zeroed basins for a degenerate single-point route', () => {
    const { start, finish } = basinsForRoute([vec3(0, 0, 0)]);
    expect(start.radius).toBe(0);
    expect(finish.radius).toBe(0);
  });
});

describe('buildBasinDisc', () => {
  it('lays triangles on the water surface around the centre', () => {
    const { positions, indices, shore } = buildBasinDisc(
      { center: vec3(10, 0, -20), radius: 25, tangentAngle: 0 },
      { segments: 16 },
    );
    // A disc at 16 segments has 17 vertices (centre + rim).
    expect(positions.length).toBe(17 * 3);
    expect(indices.length).toBe(16 * 3);
    // Every vertex sits on the water plane.
    for (let i = 1; i < 18; i += 1) {
      expect(positions[(i - 1) * 3 + 1]).toBeCloseTo(WATER_SURFACE_Y);
    }
    // Centre vertex.
    expect(positions[0]).toBeCloseTo(10);
    expect(positions[2]).toBeCloseTo(-20);
    // Rim vertex 0 — angle 0, so (centre.x + r, y, centre.z).
    expect(positions[3]).toBeCloseTo(10 + 25);
    expect(positions[5]).toBeCloseTo(-20);
    // Shore buffer: length matches vertex count × 2 floats (left+right).
    expect(shore.length).toBe(17 * 2);
  });

  it('concatenates strip + both basins into one indexed buffer', () => {
    const pts = [vec3(0, 0, 0), vec3(0, 0, -100), vec3(0, 0, -200)];
    const curve = new RouteCurve(pts, false);
    const strip = buildWaterStrip(curve, { divisions: 4, halfWidth: 10 });
    const merged = appendBasinDiscsToStrip(strip, curve, { segments: 8 });
    // Strip has (4+1)*2 = 10 vertices; each disc adds 9 (centre + 8 rim).
    const stripVerts = 10;
    const discVerts = 9;
    const expectedVerts = stripVerts + 2 * discVerts;
    expect(merged.positions.length).toBe(expectedVerts * 3);
    expect(merged.shore.length).toBe(expectedVerts * 2);
    // Indices: 4 quads × 6 + 2 discs × 8 tris × 3 = 24 + 48 = 72.
    expect(merged.indices.length).toBe(24 + 48);
    // Basin triangles reference offsets past the strip.
    let maxIndex = 0;
    for (let i = 0; i < merged.indices.length; i += 1) {
      if (merged.indices[i] > maxIndex) maxIndex = merged.indices[i];
    }
    expect(maxIndex).toBe(expectedVerts - 1);
  });

  it('winds triangles CCW from +Y (same as the water strip)', () => {
    const { positions, indices } = buildBasinDisc(
      { center: vec3(0, 0, 0), radius: 10, tangentAngle: 0 },
      { segments: 8 },
    );
    // First tri: centre, rim[0], rim[1]. Signed area in XZ (y up) must be
    // positive (CCW) so the surface faces the sky.
    const ci = indices[0];
    const r0 = indices[1];
    const r1 = indices[2];
    const cx = positions[ci * 3];
    const cz = positions[ci * 3 + 2];
    const ax = positions[r0 * 3];
    const az = positions[r0 * 3 + 2];
    const bx = positions[r1 * 3];
    const bz = positions[r1 * 3 + 2];
    const signedArea = (ax - cx) * (bz - cz) - (az - cz) * (bx - cx);
    expect(signedArea).toBeLessThan(0);
  });
});
