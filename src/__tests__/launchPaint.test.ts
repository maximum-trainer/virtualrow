import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeModelGlb } from '../lib/scenery/glbDecodeWorker';

/** A corner of a triangle on one side of the boat: along, up, and how far out from the keel line. */
type Corner = readonly [along: number, up: number, out: number];
type Triangle = readonly [Corner, Corner, Corner];

/** The triangles of one part that face out over one side (`side` ±1). */
const sideOf = async (file: string, side: 1 | -1) => {
  const { primitives } = await decodeModelGlb(new Uint8Array(readFileSync(`public/assets/boat/${file}.glb`)), true);
  return (node: string): Triangle[] => {
    const out: Triangle[] = [];
    for (const p of primitives.filter((q) => q.nodeName?.startsWith(node))) {
      const m = p.nodeWorldMatrix!;
      const world = (i: number): number[] => [0, 1, 2].map((k) => m[k]! * p.positions[i * 3]! + m[4 + k]! * p.positions[i * 3 + 1]! + m[8 + k]! * p.positions[i * 3 + 2]! + m[12 + k]!);
      for (let t = 0; t < p.indices.length; t += 3) {
        const corner = (n: number): Corner => {
          const q = world(p.indices[t + n]!);
          return [q[2]!, q[1]!, q[0]! * side];
        };
        const tri: Triangle = [corner(0), corner(1), corner(2)];
        if (Math.min(...tri.map((c) => c[2])) > 0.05) out.push(tri);
      }
    }
    return out;
  };
};

const area = ([a, b, c]: Triangle): number => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);

/** How far out a part reaches at a spot on the side, or null where it has nothing. */
const reach = (part: readonly Triangle[], along: number, up: number): number | null => {
  let far: number | null = null;
  for (const tri of part) {
    const whole = area(tri);
    if (Math.abs(whole) < 1e-7) continue;
    const spot: Corner = [along, up, 0];
    const u = area([spot, tri[1], tri[2]]) / whole;
    const v = area([tri[0], spot, tri[2]]) / whole;
    const w = 1 - u - v;
    if (u < 0 || v < 0 || w < 0) continue;
    const out = u * tri[0][2] + v * tri[1][2] + w * tri[2][2];
    if (far === null || out > far) far = out;
  }
  return far;
};

/**
 * How far the hull must stay behind the paint, metres. Rounding far along a
 * course moves a triangle's depth by several millimetres on the tiers with
 * the near plane at 0.1 m, and a closer hull breaks through.
 */
const CLEAR_M = 0.015;

describe("the coach's launch", () => {
  const files = ['neutral', 'female', 'male'].flatMap((f) => [`coach-launch-${f}`, `coach-launch-${f}.lod1`]);

  it.each(files)('%s: above the water the hull stays clear of the stripe, the name or the boot top', async (file) => {
    for (const side of [1, -1] as const) {
      const part = await sideOf(file, side);
      const hull = part('Launch_Hull');
      for (const paint of ['Launch_Stripe', 'Launch_Name', 'Launch_Boot']) {
        const triangles = part(paint);
        expect(triangles.length, paint).toBeGreaterThan(0);
        // Every 3 cm along and 1 cm up: a gap is as narrow as a facet of the hull.
        const corners = triangles.flat();
        const [from, to] = [Math.min(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[0]))];
        const [low, high] = [Math.max(0, Math.min(...corners.map((c) => c[1]))), Math.max(...corners.map((c) => c[1]))];
        const hidden: string[] = [];
        for (let along = from; along <= to; along += 0.03) {
          for (let up = low; up <= high; up += 0.01) {
            // Not at its edge, where paint and hull meet.
            const inside = [-0.006, 0.006].every((d) => reach(triangles, along, up + d) !== null);
            const over = inside ? reach(triangles, along, up) : null;
            const under = over === null ? null : reach(hull, along, up);
            if (over !== null && under !== null && over - under < CLEAR_M) hidden.push(`${along.toFixed(2)}, ${up.toFixed(2)}`);
          }
        }
        expect(hidden, `${paint}, side ${side}`).toEqual([]);
      }
    }
  });
});
