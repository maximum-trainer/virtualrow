import { describe, expect, it } from 'vitest';
import {
  BASIN_BUOY_OFFSET_M,
  BASIN_RADIUS_M,
  appendBasinDiscsToStrip,
  basinBuoyPosition,
  basinsForRoute,
  buildBasinDisc,
} from '../basinFootprint';
import { WATER_SURFACE_Y, buildWaterStrip } from '../waterStrip';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';

describe('basinsForRoute (#1033 — half-disc centred on the terminus)', () => {
  it('centres each half-disc on its terminus and points outward (#1033)', () => {
    // Straight south-going route, length 300 m.
    const pts = [vec3(0, 0, 0), vec3(0, 0, -100), vec3(0, 0, -200), vec3(0, 0, -300)];
    const { start, finish } = basinsForRoute(pts);
    // Start terminus sits at (0, 0, 0): the half-disc's straight edge is
    // right on it, its curved rim extends backwards (north = +Z, −tangent).
    expect(start.center[0]).toBeCloseTo(0);
    expect(start.center[2]).toBeCloseTo(0);
    // Finish terminus sits at (0, 0, -300); the half-disc extends forwards
    // along the tangent (−Z).
    expect(finish.center[0]).toBeCloseTo(0);
    expect(finish.center[2]).toBeCloseTo(-300);
    expect(start.radius).toBeCloseTo(BASIN_RADIUS_M);
    expect(finish.radius).toBeCloseTo(BASIN_RADIUS_M);
    // Outward angle: the finish basin extends the way the route points
    // (`atan2(x, z)` of a (0, 0, −1) tangent is π); the start basin extends
    // the opposite way (another π added ⇒ 2π, i.e. 0 mod 2π).
    expect(finish.outwardAngle).toBeCloseTo(Math.PI);
    const startNorm = ((start.outwardAngle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    expect(startNorm).toBeCloseTo(0);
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
    // Half-disc centred on the terminus (150, _, −100), curved rim extending east.
    expect(finish.center[0]).toBeCloseTo(150, 0);
    expect(finish.center[2]).toBeCloseTo(-100, 0);
    // Outward angle is the tangent's heading (east ⇒ atan2(1, 0) = π/2).
    expect(finish.outwardAngle).toBeCloseTo(Math.PI / 2, 1);
  });

  it('gives a closed loop no basin at all (#1183 case 3: no double draw)', () => {
    const pts = [vec3(0, 0, 0), vec3(100, 0, 0), vec3(100, 0, -100), vec3(0, 0, -100)];
    const { start, finish } = basinsForRoute(pts, { closed: true });
    expect(start.radius).toBe(0);
    expect(finish.radius).toBe(0);
    const curve = new RouteCurve(pts, true);
    const strip = buildWaterStrip(curve, { divisions: 8 });
    expect(appendBasinDiscsToStrip(strip, curve)).toBe(strip);
  });

  it('honours a custom radius', () => {
    const pts = [vec3(0, 0, 0), vec3(0, 0, -200)];
    const { start } = basinsForRoute(pts, { radius: 10 });
    expect(start.radius).toBe(10);
    // Centre stays on the terminus regardless of the half-disc's radius.
    expect(start.center[2]).toBeCloseTo(0);
  });

  it('returns zeroed basins for a degenerate single-point route', () => {
    const { start, finish } = basinsForRoute([vec3(0, 0, 0)]);
    expect(start.radius).toBe(0);
    expect(finish.radius).toBe(0);
  });
});

describe('buildBasinDisc (#1033 — half-disc fan)', () => {
  it('lays a half-disc fan on the water surface with diameter perpendicular to the outward axis', () => {
    // Outward axis = +Z: straight edge runs along X, curved rim extends +Z.
    const { positions, indices, shore } = buildBasinDisc(
      { center: vec3(10, 0, -20), radius: 25, tangentAngle: 0, outwardAngle: 0 },
      { segments: 16 },
    );
    // segments+4 vertices (centre + segments+1 rim + the closing triangle's
    // two diameter ends); segments fan triangles
    // plus the one closing it across the diameter.
    expect(positions.length).toBe(20 * 3);
    expect(indices.length).toBe(17 * 3);
    for (let i = 0; i < 18; i += 1) {
      expect(positions[i * 3 + 1]).toBeCloseTo(WATER_SURFACE_Y);
    }
    // Centre vertex sits on the terminus.
    expect(positions[0]).toBeCloseTo(10);
    expect(positions[2]).toBeCloseTo(-20);
    // First rim vertex: angle = outwardAngle − π/2 = −π/2 ⇒ (−r, 0) relative
    // to the centre (sin(−π/2) = −1, cos(−π/2) = 0).
    expect(positions[3]).toBeCloseTo(10 - 25);
    expect(positions[5]).toBeCloseTo(-20);
    // Rim apex (middle rim vertex) sits one radius outward along +Z (cos 0 = 1).
    expect(positions[(1 + 8) * 3 + 2]).toBeCloseTo(-20 + 25);
    // Last rim vertex: angle = +π/2 ⇒ (+r, 0) — the other end of the diameter.
    expect(positions[17 * 3]).toBeCloseTo(10 + 25);
    expect(positions[17 * 3 + 2]).toBeCloseTo(-20);
    expect(shore.length).toBe(20 * 2);
  });

  it('concatenates strip + both half-basins into one indexed buffer', () => {
    const pts = [vec3(0, 0, 0), vec3(0, 0, -100), vec3(0, 0, -200)];
    const curve = new RouteCurve(pts, false);
    const strip = buildWaterStrip(curve, { divisions: 4, halfWidth: 10 });
    const merged = appendBasinDiscsToStrip(strip, curve, { segments: 8 });
    // Strip has (4+1)*2 = 10 vertices; each half-disc adds 12 (centre + 9 rim
    // + 2 closing-triangle ends).
    const stripVerts = 10;
    const discVerts = 12;
    const expectedVerts = stripVerts + 2 * discVerts;
    expect(merged.positions.length).toBe(expectedVerts * 3);
    expect(merged.shore.length).toBe(expectedVerts * 2);
    // Indices: 4 quads × 6 + 2 discs × (8 fan + 1 closing) tris × 3 = 24 + 54 = 78.
    expect(merged.indices.length).toBe(24 + 54);
    let maxIndex = 0;
    for (let i = 0; i < merged.indices.length; i += 1) {
      if (merged.indices[i]! > maxIndex) maxIndex = merged.indices[i]!;
    }
    expect(maxIndex).toBe(expectedVerts - 1);
  });

  it('winds triangles CCW from +Y (same as the water strip)', () => {
    const { positions, indices } = buildBasinDisc(
      { center: vec3(0, 0, 0), radius: 10, tangentAngle: 0, outwardAngle: 0 },
      { segments: 8 },
    );
    const ci = indices[0];
    const r0 = indices[1];
    const r1 = indices[2];
    const cx = positions[ci! * 3];
    const cz = positions[ci! * 3 + 2];
    const ax = positions[r0! * 3];
    const az = positions[r0! * 3 + 2];
    const bx = positions[r1! * 3];
    const bz = positions[r1! * 3 + 2];
    const signedArea = (ax! - cx!) * (bz! - cz!) - (az! - cz!) * (bx! - cx!);
    expect(signedArea).toBeLessThan(0);
  });

  it('keeps the straight edge on the diameter axis when the terminus faces south (#1033 — bank join)', () => {
    // Finish tangent on a southbound route: outwardAngle = atan2(0, −1) = π.
    const { positions } = buildBasinDisc(
      { center: vec3(0, 0, -300), radius: 20, tangentAngle: Math.PI, outwardAngle: Math.PI },
      { segments: 8 },
    );
    // The rim's first and last vertices form the straight edge (the diameter).
    // With outwardAngle = π, the diameter runs along ±X at z = −300.
    const firstRimX = positions[3];
    const firstRimZ = positions[5];
    const lastRimX = positions[9 * 3];
    const lastRimZ = positions[9 * 3 + 2];
    expect(firstRimZ).toBeCloseTo(-300, 3);
    expect(lastRimZ).toBeCloseTo(-300, 3);
    expect(Math.abs(firstRimX!)).toBeCloseTo(20, 3);
    expect(Math.abs(lastRimX!)).toBeCloseTo(20, 3);
    // The two ends sit on opposite sides so bank strips at ±halfWidth meet.
    expect(Math.sign(firstRimX!)).not.toBe(Math.sign(lastRimX!));
    // The rim's apex (middle vertex) sits one radius south of the terminus.
    expect(positions[(1 + 4) * 3 + 2]).toBeCloseTo(-300 - 20, 3);
  });
});

describe('basinBuoyPosition — in the half-disc, not on the terminus', () => {
  it('places the start buoy inside the half-disc behind the terminus', () => {
    const pts = [vec3(0, 0, 0), vec3(0, 0, -100), vec3(0, 0, -200), vec3(0, 0, -300)];
    const { start } = basinsForRoute(pts);
    const buoy = basinBuoyPosition(start);
    // Tangent is south (−Z). The start basin extends north (+Z); the buoy
    // sits in it, short of the rim.
    expect(buoy[0]).toBeCloseTo(0, 3);
    expect(buoy[2]).toBeCloseTo(BASIN_BUOY_OFFSET_M, 3);
    expect(buoy[2]).toBeLessThan(BASIN_RADIUS_M);
  });

  it('places the finish buoy inside the half-disc past the terminus', () => {
    const pts = [vec3(0, 0, 0), vec3(0, 0, -100), vec3(0, 0, -200), vec3(0, 0, -300)];
    const { finish } = basinsForRoute(pts);
    const buoy = basinBuoyPosition(finish);
    expect(buoy[0]).toBeCloseTo(0, 3);
    expect(buoy[2]).toBeCloseTo(-300 - BASIN_BUOY_OFFSET_M, 3);
  });

  it('returns a zero buoy when the basin has zero radius (degenerate route)', () => {
    const buoy = basinBuoyPosition({
      center: vec3(0, 0, 0),
      radius: 0,
      tangentAngle: 0,
      outwardAngle: 0,
    });
    expect(buoy[0]).toBeCloseTo(0, 6);
    expect(buoy[2]).toBeCloseTo(0, 6);
  });
});
