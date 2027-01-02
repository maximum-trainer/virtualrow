import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Turin's Murazzi (`d-it-03-arcaded-embankment`, scripts/scenery_kit/tier_d.py):
 * the arcade's cut missed the wall, and the model shipped as two blank stone
 * boxes of 12 triangles each (144 with the steps) — a windowless slab on the Po
 * (2027-01-01). With six arches cut into the water face it has far more.
 */
const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as {
  models: Record<string, { triangles: number; lod0_hq?: { triangles: number } }>;
};

describe('the arcaded embankment', () => {
  const entry = Object.entries(manifest.models).find(([id]) => id.includes('d-it-03-arcaded-embankment'))?.[1];

  it('has its arches cut, not two plain boxes', () => {
    expect(entry).toBeDefined();
    expect(entry!.triangles).toBeGreaterThan(144 * 2);
    expect(entry!.lod0_hq!.triangles).toBeGreaterThan(entry!.triangles);
  });

  it('darkens the back of its niches, so the arches read from the river', () => {
    // Lit like the wall, the cut arches barely showed (Turin, 2027-01-01).
    const glb = readFileSync(join(process.cwd(), 'public/assets/scenery/tier-d/d-it-03-arcaded-embankment.glb'));
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')) as {
      materials: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
    };
    const lum = json.materials.map((m) => {
      const [r = 1, g = 1, b = 1] = m.pbrMetallicRoughness?.baseColorFactor ?? [];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    });
    expect(Math.min(...lum)).toBeLessThan(Math.max(...lum) * 0.4);
  });

  it('stays a light bank model', () => {
    expect(entry!.triangles).toBeLessThan(2000);
  });
});
