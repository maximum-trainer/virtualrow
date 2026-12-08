import { describe, expect, it } from 'vitest';
// @ts-expect-error — a build script, plain JavaScript with JSDoc types.
import { dress, planarPanels, roleOf, seeded } from '../../scripts/scenery-detail.mjs';

interface Panel {
  normal: number[];
  min: number[];
  max: number[];
  fill: number;
  area: number;
}
interface Part {
  name: string;
  colour: number[];
  positions: Float32Array;
}
interface Soup {
  colour: number[];
  positions: Float32Array;
}
const panelsOf = planarPanels as (positions: Float32Array) => Panel[];
const dressed = dress as (parts: Part[], options?: { seed?: number }) => Soup[];
const role = roleOf as (name: string) => string | null;

/** A box from (x0, y0, z0) to (x1, y1, z1), in millimetres, as a soup. */
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array => {
  const p = (x: number, y: number, z: number): number[] => [x ? x1 : x0, y ? y1 : y0, z ? z1 : z0];
  const quads = [
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(1, 0, 0), p(0, 0, 0), p(0, 1, 0), p(1, 1, 0)],
    [p(1, 0, 1), p(1, 0, 0), p(1, 1, 0), p(1, 1, 1)],
    [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)],
    [p(0, 1, 1), p(1, 1, 1), p(1, 1, 0), p(0, 1, 0)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
  ];
  return new Float32Array(quads.flatMap((q) => [q[0]!, q[1]!, q[2]!, q[0]!, q[2]!, q[3]!].flat()));
};

const boundsOf = (soups: Soup[]): { min: number[]; max: number[] } => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const soup of soups) {
    soup.positions.forEach((value, i) => {
      min[i % 3] = Math.min(min[i % 3]!, value);
      max[i % 3] = Math.max(max[i % 3]!, value);
    });
  }
  return { min, max };
};
const trianglesIn = (soups: Soup[]): number => soups.reduce((n, soup) => n + soup.positions.length / 9, 0);

describe('reading a material name for what its surface is', () => {
  it('knows the kit\'s names', () => {
    expect(role('upper-windows')).toBe('glazing');
    expect(role('boat-bay-doors')).toBe('door');
    expect(role('slate-roof')).toBe('roof');
    expect(role('granite-wall')).toBe('masonry');
    expect(role('brick-walls')).toBe('wall');
    expect(role('riprap-slope')).toBe('rock');
    expect(role('grass-verge')).toBe('grass');
    expect(role('girders')).toBe('girder');
    expect(role('sand')).toBeNull();
  });
});

describe('the flat faces of a mesh', () => {
  it('finds the six faces of a box, each a filled rectangle', () => {
    const panels = panelsOf(box(0, 0, 0, 4000, 3000, 200));
    expect(panels).toHaveLength(6);
    for (const panel of panels) expect(panel.fill).toBeCloseTo(1, 5);
    const front = panels.find((panel) => panel.normal[2]! > 0.9);
    expect(front!.max[0]! - front!.min[0]!).toBeCloseTo(4000, 3);
    expect(front!.max[1]! - front!.min[1]!).toBeCloseTo(3000, 3);
  });

  it('keeps two panes in one plane apart', () => {
    const two = new Float32Array([...box(0, 0, 0, 1000, 1000, 50), ...box(3000, 0, 0, 4000, 1000, 50)]);
    expect(panelsOf(two).filter((panel) => panel.normal[2]! > 0.9)).toHaveLength(2);
  });
});

describe('dressing a model by its materials', () => {
  const glass = { name: 'windows', colour: [0.16, 0.23, 0.27], positions: box(0, 1000, 0, 1200, 2400, 60) };

  it('frames a window just proud of its pane and never behind it', () => {
    const soups = dressed([glass]);
    expect(trianglesIn(soups)).toBeGreaterThan(40);
    const { min, max } = boundsOf(soups);
    // Both large faces are dressed here (nothing stands behind this pane), so 90 mm either way.
    expect(min[2]).toBeGreaterThanOrEqual(-90 - 1e-3);
    expect(max[2]).toBeLessThanOrEqual(60 + 90 + 1e-3);
    expect(min[0]).toBeGreaterThan(-200);
    expect(max[0]).toBeLessThan(1400);
  });

  it('puts collars along a tower leg, which is too narrow to be a wall', () => {
    const soups = dressed([{ name: 'towers', colour: [0.4, 0.45, 0.5], positions: box(0, 0, 0, 1800, 31000, 1800) }]);
    // Four upright faces, eleven collars each: a box without its back.
    expect(trianglesIn(soups)).toBe(4 * 11 * 10);
    const { min, max } = boundsOf(soups);
    expect(min[1]).toBeGreaterThanOrEqual(-1e-3);
    expect(max[1]).toBeLessThanOrEqual(31000 + 1e-3);
    expect(max[0]).toBeLessThanOrEqual(1800 + 60 + 1e-3);
  });

  it('leaves a surface with no role alone', () => {
    expect(dressed([{ ...glass, name: 'sand' }])).toEqual([]);
  });

  it('scatters stones on riprap, on the surface and the same every time', () => {
    const slope = { name: 'riprap', colour: [0.49, 0.48, 0.45], positions: box(0, 0, 0, 20000, 500, 6000) };
    const first = dressed([slope], { seed: 7 });
    expect(trianglesIn(first)).toBeGreaterThan(200);
    expect(trianglesIn(first)).toBeLessThanOrEqual(170 * 10);
    expect(dressed([slope], { seed: 7 })).toEqual(first);
    expect(dressed([slope], { seed: 8 })).not.toEqual(first);
    const { min, max } = boundsOf(first);
    expect(min[1]).toBeGreaterThan(-600);
    expect(max[1]).toBeLessThan(500 + 600);
    expect(min[0]).toBeGreaterThan(-700);
    expect(max[0]).toBeLessThan(20700);
  });

  it('grows grass only on top', () => {
    const lawn = { name: 'lawn', colour: [0.37, 0.54, 0.27], positions: box(0, 0, 0, 10000, 300, 10000) };
    const { min } = boundsOf(dressed([lawn]));
    expect(min[1]).toBeGreaterThanOrEqual(300 - 1e-3);
  });

  it('draws the same numbers from the same seed', () => {
    const a = (seeded as (seed: number) => () => number)(3);
    const b = (seeded as (seed: number) => () => number)(3);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
