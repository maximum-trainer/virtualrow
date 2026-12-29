import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeModelGlb } from '../lib/scenery/glbDecodeWorker';

/**
 * The light models that basic, low and medium draw, and high for the coach
 * (`scripts/build-light-boats.mjs`): every part the picker recolours, in the
 * same place, for less than the first crews cost. The full ones are trimmed of
 * what no view shows, so high and up cost what the first crews did.
 */
const read = async (name: string) => {
  const { primitives } = await decodeModelGlb(new Uint8Array(readFileSync(`public/assets/boat/${name}.glb`)), true);
  const parts = new Map<string, { triangles: number; lo: number[]; hi: number[]; colour: string }>();
  for (const p of primitives) {
    const part = parts.get(p.nodeName ?? '') ?? { triangles: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], colour: '' };
    const m = p.nodeWorldMatrix!;
    for (let i = 0; i < p.positions.length; i += 3) for (let k = 0; k < 3; k += 1) {
      const q = m[k]! * p.positions[i]! + m[4 + k]! * p.positions[i + 1]! + m[8 + k]! * p.positions[i + 2]! + m[12 + k]!;
      part.lo[k] = Math.min(part.lo[k]!, q);
      part.hi[k] = Math.max(part.hi[k]!, q);
    }
    part.triangles += p.indices.length / 3;
    part.colour = Array.from(p.baseColor).map((c) => c.toFixed(2)).join();
    parts.set(p.nodeName ?? '', part);
  }
  return { parts, triangles: primitives.reduce((n, p) => n + p.indices.length / 3, 0) };
};

describe('the light crews and coach', () => {
  it.each(['scull-puppet', 'coach-launch'].flatMap((m) => ['neutral', 'female', 'male'].map((f) => `${m}-${f}`)))('%s: every part, in place, on 15,000 triangles at most, 33,000 in full', async (name) => {
    const [full, light] = [await read(name), await read(`${name}.lod1`)];
    expect(light.triangles).toBeLessThan(15_000);
    expect(full.triangles).toBeLessThan(33_000);
    expect([...light.parts.keys()].sort()).toEqual([...full.parts.keys()].sort());
    for (const [node, a] of full.parts) {
      const b = light.parts.get(node)!;
      expect(b.triangles, node).toBeGreaterThan(0);
      expect(b.colour, node).toBe(a.colour);
      for (let k = 0; k < 3; k += 1) {
        expect(Math.abs(a.lo[k]! - b.lo[k]!), node).toBeLessThan(0.012);
        expect(Math.abs(a.hi[k]! - b.hi[k]!), node).toBeLessThan(0.012);
      }
    }
  });
});
