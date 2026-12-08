import { describe, expect, it } from 'vitest';
// @ts-expect-error — a build script, plain JavaScript with JSDoc types.
import { refineCurved } from '../../scripts/scenery-refine.mjs';

interface Soup {
  positions: Float32Array;
  normals: Float32Array;
  attributes?: { size: number; data: Float32Array }[];
  tags?: Uint32Array;
}
type Refined = Required<Soup> & { curvedEdges: number };
const refine = refineCurved as (
  mesh: Soup,
  options?: { levels?: number; grain?: number; flatness?: number },
) => Refined;

type V = [number, number, number];
const unit = (v: V): V => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** An octahedron of radius 1, shaded as the sphere it stands for. */
const smoothOctahedron = (): Soup => {
  const P: V[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const F = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
  const positions = F.flatMap((f) => f.flatMap((i) => P[i]!));
  return { positions: new Float32Array(positions), normals: new Float32Array(positions) };
};

/** A unit cube with flat faces. */
const flatCube = (): Soup => {
  const positions: number[] = [];
  const normals: number[] = [];
  for (let axis = 0; axis < 3; axis += 1) {
    for (const side of [-1, 1]) {
      const n: V = [0, 0, 0];
      n[axis] = side;
      const u = (axis + 1) % 3;
      const w = (axis + 2) % 3;
      const at = (a: number, b: number): V => {
        const p: V = [0, 0, 0];
        p[axis] = side;
        p[u] = a;
        p[w] = b;
        return p;
      };
      const quad = side > 0 ? [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)] : [at(-1, -1), at(-1, 1), at(1, 1), at(1, -1)];
      for (const i of [0, 1, 2, 0, 2, 3]) {
        positions.push(...quad[i]!);
        normals.push(...n);
      }
    }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals) };
};

/** A six-sided prism shaded round, with flat caps: where a curve meets a flat face. */
const roundPrism = (): Soup => {
  const positions: number[] = [];
  const normals: number[] = [];
  const ring = (i: number, y: number): V => [Math.cos((i * Math.PI) / 3), y, Math.sin((i * Math.PI) / 3)];
  const push = (p: V, n: V): void => {
    positions.push(...p);
    normals.push(...n);
  };
  for (let i = 0; i < 6; i += 1) {
    const [a, b, c, d] = [ring(i, 0), ring(i + 1, 0), ring(i + 1, 1), ring(i, 1)];
    const radial = (p: V): V => unit([p[0], 0, p[2]]);
    for (const p of [a, c, b, a, d, c]) push(p, radial(p));
    for (const p of [[0, 1, 0] as V, c, d]) push(p, [0, 1, 0]);
    for (const p of [[0, 0, 0] as V, a, b]) push(p, [0, -1, 0]);
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals) };
};

/** How many triangles sit on each edge, by position. */
const edgeUse = (positions: Float32Array): number[] => {
  const key = (i: number): string =>
    [0, 1, 2].map((a) => Math.round(positions[i * 3 + a]! * 1e4)).join(',');
  const count = new Map<string, number>();
  for (let t = 0; t < positions.length / 9; t += 1) {
    for (let c = 0; c < 3; c += 1) {
      const [a, b] = [key(t * 3 + c), key(t * 3 + ((c + 1) % 3))].sort();
      count.set(`${a}|${b}`, (count.get(`${a}|${b}`) ?? 0) + 1);
    }
  }
  return [...count.values()];
};

describe('refining the curved surfaces of a shipped mesh', () => {
  it('leaves a model of flat faces exactly as it was', () => {
    const cube = flatCube();
    const out = refine(cube, { grain: 1e-4 });
    expect(out.curvedEdges).toBe(0);
    expect([...out.positions]).toEqual([...cube.positions]);
  });

  it('pulls a smooth-shaded solid toward the surface its normals describe', () => {
    const farthestInside = (positions: Float32Array): number => {
      let worst = 0;
      for (let t = 0; t < positions.length; t += 9) {
        // The centroid of a face is where a chord mesh sags furthest inside the sphere.
        const c = [0, 1, 2].map((a) => (positions[t + a]! + positions[t + 3 + a]! + positions[t + 6 + a]!) / 3);
        worst = Math.max(worst, 1 - Math.hypot(c[0]!, c[1]!, c[2]!));
      }
      return worst;
    };
    const octahedron = smoothOctahedron();
    const once = refine(octahedron, { levels: 1, grain: 1e-4 });
    const twice = refine(octahedron, { levels: 2, grain: 1e-4 });
    expect(once.positions.length / 9).toBe(32);
    expect(twice.positions.length / 9).toBe(128);
    // A right angle between normals is the hardest case; a kit mesh turns far less an edge.
    expect(farthestInside(once.positions)).toBeLessThan(farthestInside(octahedron.positions) * 0.7);
    expect(farthestInside(twice.positions)).toBeLessThan(farthestInside(once.positions) * 0.7);
    for (let i = 0; i < twice.positions.length; i += 3) {
      const r = Math.hypot(twice.positions[i]!, twice.positions[i + 1]!, twice.positions[i + 2]!);
      expect(r).toBeGreaterThan(0.85);
      expect(r).toBeLessThan(1.1);
    }
  });

  it('opens no crack where a round side meets a flat cap', () => {
    const prism = roundPrism();
    expect(new Set(edgeUse(prism.positions))).toEqual(new Set([2]));
    const out = refine(prism, { levels: 2, grain: 1e-4 });
    expect(out.positions.length).toBeGreaterThan(prism.positions.length);
    expect(new Set(edgeUse(out.positions))).toEqual(new Set([2]));
    // The cap's rim moved out with the side: no vertex is left inside the hexagon's inradius.
    for (let i = 0; i < out.positions.length; i += 3) {
      const r = Math.hypot(out.positions[i]!, out.positions[i + 2]!);
      if (r > 0.5) expect(r).toBeGreaterThan(Math.cos(Math.PI / 6) + 0.05);
    }
  });

  it('carries attributes and tags down to the pieces', () => {
    const octahedron = smoothOctahedron();
    const faces = octahedron.positions.length / 9;
    const out = refine(
      {
        ...octahedron,
        attributes: [{ size: 2, data: new Float32Array(faces * 3 * 2).fill(0.25) }],
        tags: Uint32Array.from({ length: faces }, (_, i) => i),
      },
      { levels: 1, grain: 1e-4 },
    );
    expect(out.attributes[0]?.data.length).toBe(out.positions.length / 3 * 2);
    expect(new Set(out.attributes[0]?.data)).toEqual(new Set([0.25]));
    expect([...out.tags]).toEqual(Array.from({ length: faces }, (_, i) => [i, i, i, i]).flat());
    for (let i = 0; i < out.normals.length; i += 3) {
      expect(Math.hypot(out.normals[i]!, out.normals[i + 1]!, out.normals[i + 2]!)).toBeCloseTo(1, 5);
    }
  });
});
