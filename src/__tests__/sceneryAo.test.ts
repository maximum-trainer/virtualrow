import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error — a build script, plain JavaScript with JSDoc types.
import { aoBytes, bakeAmbientOcclusion } from '../../scripts/scenery-ao.mjs';

type Bake = (input: {
  soup: Float32Array;
  positions: Float32Array;
  normals: Float32Array;
  maxDistance: number;
  samples?: number;
}) => Float32Array;
type ToBytes = (open: Float32Array, options?: { floor?: number; quantile?: number }) => Uint8Array;
const bake = bakeAmbientOcclusion as Bake;
const toBytes = aoBytes as ToBytes;

/** Two triangles covering the square [-s, s]² at height `y`, facing down. */
const ceiling = (y: number, s = 50): Float32Array =>
  new Float32Array([-s, y, -s, s, y, -s, s, y, s, -s, y, -s, s, y, s, -s, y, s]);

const upward = { positions: new Float32Array([0, 0, 0]), normals: new Float32Array([0, 1, 0]) };

describe('baked ambient occlusion (#1040 FR1)', () => {
  it('leaves a vertex with nothing above it fully open', () => {
    expect([...bake({ soup: new Float32Array(0), ...upward, maxDistance: 2 })]).toEqual([1]);
    // A surface behind the vertex does not shade it.
    expect([...bake({ soup: ceiling(-0.5), ...upward, maxDistance: 2 })]).toEqual([1]);
  });

  it('closes a vertex in more the nearer the ceiling over it', () => {
    const at = (y: number): number => bake({ soup: ceiling(y), ...upward, maxDistance: 2 })[0] ?? NaN;
    expect(at(0.05)).toBeLessThan(0.15);
    expect(at(0.05)).toBeLessThan(at(0.5));
    expect(at(0.5)).toBeLessThan(at(1.5));
    expect(at(1.5)).toBeLessThan(1);
  });

  it('ignores an occluder beyond the reach', () => {
    expect([...bake({ soup: ceiling(5), ...upward, maxDistance: 2 })]).toEqual([1]);
  });

  it('shades a vertex in a corner more than one on an open face', () => {
    // A wall rising from the x = 0 line, seen by two upward-facing vertices.
    const wall = new Float32Array([0, 0, -50, 0, 50, -50, 0, 50, 50, 0, 0, -50, 0, 50, 50, 0, 0, 50]);
    const [corner, open] = bake({
      soup: wall,
      positions: new Float32Array([0.05, 0, 0, 30, 0, 0]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0]),
      maxDistance: 2,
    });
    expect(open).toBe(1);
    expect(corner).toBeGreaterThan(0.4);
    expect(corner).toBeLessThan(0.9);
  });

  it('bakes the same values every time, inside [0, 1]', () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ min: -3, max: 3, noNaN: true }), { minLength: 18, maxLength: 90 }),
        (coords) => {
          const soup = new Float32Array(coords.slice(0, coords.length - (coords.length % 9)));
          const input = { soup, ...upward, maxDistance: 4, samples: 16 };
          const first = bake(input);
          expect([...bake(input)]).toEqual([...first]);
          expect(first[0]).toBeGreaterThanOrEqual(0);
          expect(first[0]).toBeLessThanOrEqual(1);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('occlusion bytes, scaled against the model', () => {
  it('leaves an open model untouched', () => {
    expect([...toBytes(new Float32Array([1, 1, 1, 1]))]).toEqual([255, 255, 255, 255]);
    expect([...toBytes(new Float32Array(0))]).toEqual([]);
  });

  it('darkens only what is more closed in than the model usually is', () => {
    // A lattice: nothing sees open sky, most of it sees about a third.
    const bytes = toBytes(new Float32Array([0.3, 0.32, 0.31, 0.3, 0.1, 0.0]), { floor: 0.4, quantile: 0.5 });
    expect([...bytes.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(bytes[4]).toBeLessThan(200);
    expect(bytes[5]).toBe(Math.round(0.4 * 255));
  });

  it('keeps at least the open share fully bright and never goes under the floor', () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 200 }),
        fc.float({ min: Math.fround(0.1), max: Math.fround(0.9), noNaN: true }),
        fc.float({ min: Math.fround(0.1), max: Math.fround(0.9), noNaN: true }),
        (open, floor, quantile) => {
          const bytes = toBytes(new Float32Array(open), { floor, quantile });
          const bright = [...bytes].filter((b) => b === 255).length;
          const pivotClamped = [...open].sort((a, b) => a - b)[
            Math.min(open.length - 1, Math.floor((1 - quantile) * open.length))
          ]! < 0.1;
          if (!pivotClamped) expect(bright / open.length).toBeGreaterThanOrEqual(quantile - 1 / open.length);
          for (const b of bytes) expect(b).toBeGreaterThanOrEqual(Math.round(floor * 255));
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('the shipped kit carries baked occlusion', () => {
  const root = join(process.cwd(), 'public/assets/scenery');
  const glbs = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((dir) =>
      readdirSync(join(root, dir.name))
        .filter((name) => name.endsWith('.glb'))
        .map((name) => join(root, dir.name, name)),
    );

  it('on every primitive of every rung, so a model keeps its shading across LODs', () => {
    expect(glbs.length).toBeGreaterThan(400);
    const bare: string[] = [];
    for (const file of glbs) {
      const bytes = readFileSync(file);
      const jsonLength = bytes.readUInt32LE(12);
      const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as {
        meshes?: { primitives: { attributes: Record<string, number> }[] }[];
      };
      const primitives = (json.meshes ?? []).flatMap((mesh) => mesh.primitives);
      if (primitives.some((primitive) => primitive.attributes['_AO'] === undefined)) bare.push(file);
    }
    expect(bare).toEqual([]);
  });
});
