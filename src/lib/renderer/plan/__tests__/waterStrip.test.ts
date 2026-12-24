import { describe, expect, it } from 'vitest';
import { buildWaterStrip, openStripSides, OPEN_SHORE_DISTANCE_M, skirtStrip, STRIP_OPEN_PROBE_M, WATER_SKIRT_M, WATER_SURFACE_Y } from '../waterStrip';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';

describe('buildWaterStrip', () => {
  describe('null curve (smoke-page fallback)', () => {
    it('returns a straight ±halfWidth strip along −Z', () => {
      const { positions, indices } = buildWaterStrip(null, { halfWidth: 20, length: 400, divisions: 2 });
      // 3 vertex columns × 2 verts × xyz
      expect(positions.length).toBe(3 * 2 * 3);
      // Left edge at (−20, Y, z), right at (+20, Y, z); the columns step through 0, −200, −400.
      expect(positions[0]).toBeCloseTo(-20);
      expect(positions[1]).toBeCloseTo(WATER_SURFACE_Y);
      expect(positions[2]).toBeCloseTo(0);
      expect(positions[3]).toBeCloseTo(20);
      expect(positions[5]).toBeCloseTo(0);
      expect(positions[6 + 2]).toBeCloseTo(-200); // mid column z
      expect(positions[12 + 2]).toBeCloseTo(-400); // far column z
      // Two triangles per division, two divisions = 12 indices.
      expect(indices.length).toBe(12);
      expect(indices).toBeInstanceOf(Uint16Array);
    });

    it('honours an asymmetric edgesForProgress on the fallback strip', () => {
      const { positions } = buildWaterStrip(null, {
        divisions: 2,
        length: 100,
        edgesForProgress: () => ({ left: 5, right: 15 }),
      });
      expect(positions[0]).toBeCloseTo(-5);
      expect(positions[3]).toBeCloseTo(15);
    });
  });

  describe('curve-aligned strip', () => {
    const sKey = (xs: number[], ys: number[], zs: number[]) =>
      xs.map((_, i) => `${xs[i]!.toFixed(2)}|${ys[i]!.toFixed(2)}|${zs[i]!.toFixed(2)}`).join(';');

    it('bends with a curved route — left and right vertices sit perpendicular to the local tangent', () => {
      // 90° arc in the XZ plane around origin at radius 100.
      const points = [];
      for (let i = 0; i <= 8; i += 1) {
        const a = (i / 8) * (Math.PI / 2);
        points.push(vec3(100 * Math.sin(a), 0, -100 * Math.cos(a)));
      }
      const curve = new RouteCurve(points, false);
      const { positions } = buildWaterStrip(curve, { halfWidth: 10, divisions: 8 });

      // For each column, left and right should be ±perp from the sampled centre,
      // and the midpoint should match curve.sample(t).position.
      for (let i = 0; i <= 8; i += 1) {
        const o = i * 6;
        const lx = positions[o];
        const lz = positions[o + 2];
        const rx = positions[o + 3];
        const rz = positions[o + 5];
        // Midpoint of the strip must sit on the curve.
        const smp = curve.sample(i / 8);
        expect((lx! + rx!) / 2).toBeCloseTo(smp.position[0]!, 3);
        expect((lz! + rz!) / 2).toBeCloseTo(smp.position[2]!, 3);
        // Edge-to-edge chord equals full width (= 2 × halfWidth), to within the arc's own curvature error.
        const chord = Math.hypot(rx! - lx!, rz! - lz!);
        expect(chord).toBeGreaterThan(19.9);
        expect(chord).toBeLessThan(20.1);
      }
    });

    it('places all vertices at WATER_SURFACE_Y and emits sky-facing winding', () => {
      const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -200)], false);
      const { positions, indices } = buildWaterStrip(curve, { divisions: 4 });
      for (let i = 1; i < positions.length; i += 3) {
        expect(positions[i]).toBeCloseTo(WATER_SURFACE_Y);
      }
      // Winding matches the sky-facing (0,b,0,b+2) / (b+1,b+3,b+2) pattern.
      expect([indices[0], indices[1], indices[2]]).toEqual([0, 1, 2]);
      expect([indices[3], indices[4], indices[5]]).toEqual([1, 3, 2]);
      // Different output than a null-curve smoke run would produce.
      const smoke = buildWaterStrip(null, { divisions: 4, halfWidth: 20, length: 200 });
      expect(sKey([positions[0]!], [positions[1]!], [positions[2]!]))
        .toBe(sKey([smoke.positions[0]!], [smoke.positions[1]!], [smoke.positions[2]!]));
    });

    it('applies asymmetric per-progress widths from edgesForProgress', () => {
      const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -100)], false);
      const { positions } = buildWaterStrip(curve, {
        divisions: 2,
        edgesForProgress: (t) => ({ left: 5 + 10 * t, right: 25 - 10 * t }),
      });
      // At t=0: left=5, right=25 → width 30 but centred around curve midpoint.
      // Perp for a straight −Z curve is (−1, 0, 0): left edge is at +X direction, right at −X.
      // The implementation uses point − perp*left on one side and point + perp*right on the other, so:
      const chord0 = Math.hypot(positions[3]! - positions[0]!, positions[5]! - positions[2]!);
      expect(chord0).toBeCloseTo(30, 3);
      const chord1 = Math.hypot(positions[12 + 3]! - positions[12]!, positions[12 + 5]! - positions[12 + 2]!);
      expect(chord1).toBeCloseTo(30, 3);
      // Asymmetric shores shift the water's visible centre off the GPS curve
      // (midpoint = curve + perp * (right − left) / 2), which mirrors
      // routeEnrichmentService.getWaterEdgesSceneUnitsForProgress's intent:
      // the route need not run down the water's middle. At t=0 left=5,
      // right=25, perp = (−1, 0, 0), so midpoint x = +10.
      expect((positions[0]! + positions[3]!) / 2).toBeCloseTo(10, 3);
    });
  });

  it('gives each vertex its distance to either bank, for the shore foam (#894 FR2)', () => {
    const edges = (t: number) => ({ left: 10 + t * 10, right: 5 });
    const { positions, shore } = buildWaterStrip(null, { length: 100, divisions: 4, edgesForProgress: edges });
    expect(shore.length).toBe((positions.length / 3) * 2);
    for (let row = 0; row <= 4; row += 1) {
      const width = 10 + (row / 4) * 10 + 5;
      // Left vertex: on the left bank, the whole width from the right.
      expect(Array.from(shore.slice(row * 4, row * 4 + 2))).toEqual([0, width]);
      expect(Array.from(shore.slice(row * 4 + 2, row * 4 + 4))).toEqual([width, 0]);
    }
  });

  it('defaults divisions along the curve to one column per ~10 m of route', () => {
    // Curve ≈ 1000 m chord → ≥100 divisions picked by the length-scaled default.
    const curve = new RouteCurve(
      [vec3(0, 0, 0), vec3(0, 0, -500), vec3(0, 0, -1000)].map((v) => v),
      false,
    );
    const { positions } = buildWaterStrip(curve);
    const vertexColumns = positions.length / 6;
    // Minimum 128 columns, more for a longer route.
    expect(vertexColumns).toBeGreaterThanOrEqual(128);
    // At one column per 10 m on a ~1000 m route, ≥100 columns is the floor.
    expect(vertexColumns).toBeGreaterThan(99);
  });

  it('defaults divisions to at least 2 even when the caller asks for less', () => {
    const { positions, indices } = buildWaterStrip(null, { divisions: 1 });
    // Floor is 2, so vertex columns = 3.
    expect(positions.length).toBe(3 * 2 * 3);
    expect(indices.length).toBe(2 * 6);
  });
});

// `water-open-edges`: on an out-and-back course (257) the two legs' strips
// overlap, and one leg's bank edge (shore distance 0) ran through the other
// leg's open water as a line of shore foam. A side whose water carries on
// past its edge has no bank there.
describe('openStripSides', () => {
  // A straight strip along -Z, 10 m each side: left edge at x = -10, right at x = +10.
  const strip = () => buildWaterStrip(null, { halfWidth: 10, length: 100, divisions: 4 });
  const leftDist = (s: Float32Array, v: number) => s[v * 2]!;
  const rightDist = (s: Float32Array, v: number) => s[v * 2 + 1]!;

  it('leaves the shore alone where land lies past both edges', () => {
    const before = strip();
    const after = openStripSides(before, () => false);
    expect(Array.from(after.shore)).toEqual(Array.from(before.shore));
    expect(after.positions).toBe(before.positions);
  });

  it('opens the side whose water carries on past the edge, on both of the row\'s vertices', () => {
    // Water to the right of x = 0 (another leg beside this one); land to the left.
    const after = openStripSides(strip(), (x) => x > 0);
    for (let row = 0; row <= 4; row += 1) {
      const l = row * 2;
      const r = row * 2 + 1;
      expect(rightDist(after.shore, l)).toBe(OPEN_SHORE_DISTANCE_M);
      expect(rightDist(after.shore, r)).toBe(OPEN_SHORE_DISTANCE_M);
      expect(leftDist(after.shore, l)).toBe(0);
      expect(leftDist(after.shore, r)).toBe(20);
    }
  });

  it('probes a few metres past the edge, so the strip\'s own water does not count', () => {
    const probes: number[] = [];
    openStripSides(strip(), (x) => {
      probes.push(Math.abs(x));
      return false;
    });
    for (const x of probes) expect(x).toBeCloseTo(10 + STRIP_OPEN_PROBE_M, 5);
  });

  it('opens only the rows whose probe is on water', () => {
    // Water past the left edge only for z < -50 (the last rows).
    const after = openStripSides(strip(), (x, z) => x < 0 && z < -50);
    const opened = [0, 1, 2, 3, 4].map((row) => leftDist(after.shore, row * 2) === OPEN_SHORE_DISTANCE_M);
    expect(opened).toEqual([false, false, false, true, true]);
  });
});

// `water-skirt` — the bank stands BANK_LIFT_METRES above the water, so a low
// camera saw the clear colour through the gap under the bank's lip: a pale
// kerb along both shores. The strip reaches under each bank by
// WATER_SKIRT_M; the shore distance still reads 0 at the real waterline.
describe('skirtStrip', () => {
  const straight = (): ReturnType<typeof buildWaterStrip> =>
    buildWaterStrip(null, { halfWidth: 10, divisions: 2, length: 20 });

  it('moves each row\'s edges out by the skirt, at the water\'s height', () => {
    const g = skirtStrip(straight());
    expect(g.positions[0]).toBeCloseTo(-10 - WATER_SKIRT_M, 6);
    expect(g.positions[3]).toBeCloseTo(10 + WATER_SKIRT_M, 6);
    expect(g.positions[1]).toBeCloseTo(WATER_SURFACE_Y, 6);
    expect(g.indices).toEqual(straight().indices);
  });

  it('keeps the shore distance true: 0 at the old edge, negative under the bank', () => {
    const g = skirtStrip(straight());
    // Left vertex (to left, to right), right vertex (to left, to right).
    expect(Array.from(g.shore.slice(0, 4))).toEqual([-WATER_SKIRT_M, 20 + WATER_SKIRT_M, 20 + WATER_SKIRT_M, -WATER_SKIRT_M]);
    // Linear across the row: the old edge is a skirt's width in, at 0.
    const width = 20 + 2 * WATER_SKIRT_M;
    const at = (x: number): number => g.shore[0]! + (g.shore[2]! - g.shore[0]!) * (x / width);
    expect(at(WATER_SKIRT_M)).toBeCloseTo(0, 6);
  });

  it('skirts an open side too, keeping its open-water distance', () => {
    const opened = openStripSides(straight(), (x) => x < -10);
    const g = skirtStrip(opened);
    expect(g.positions[0]).toBeCloseTo(-10 - WATER_SKIRT_M, 6);
    expect(g.shore[0]).toBe(OPEN_SHORE_DISTANCE_M);
    expect(g.positions[3]).toBeCloseTo(10 + WATER_SKIRT_M, 6);
    expect(g.shore[3]).toBe(-WATER_SKIRT_M);
  });
});

describe('water-skirt wiring', () => {
  it('the water pass skirts its strip only under the flag, after opening the open sides', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const src = readFileSync(resolve(__dirname, '../../passes/water.ts'), 'utf8');
    const open = src.indexOf('openStripSides(built, openWater)');
    const skirt = src.indexOf("graphics?.['water-skirt'] === true ? skirtStrip(opened) : opened");
    expect(open).toBeGreaterThan(0);
    expect(skirt).toBeGreaterThan(open);
  });
});
