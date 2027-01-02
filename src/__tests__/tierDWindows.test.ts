import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isKitWindowColour } from '../lib/renderer/engine/sceneryMeshBuffers';

/**
 * The hand-authored tier-D buildings drew their windows only in the HQ rung,
 * so the LOD0 the renderer draws was a windowless box (Hamburg's riverside
 * villa, reports/gfx/hh2). `_lod0_fenestrate` in `scripts/scenery_kit/core.py`
 * now lays panes on their bare walls in the window sentinel blue, which the
 * shader frames and glazes. Mirrors `_NO_WINDOWS` there.
 */
const NO_WINDOWS = new Set([
  'd-us-05-water-tower', 'd-us-06-highway-sign-gantry', 'd-gb-06-regatta-marquee',
  'd-nl-02-polder-windmill', 'd-nl-04-canal-lock', 'd-nl-05-wind-turbine',
  'd-nl-06-reed-bank-edge', 'd-it-03-arcaded-embankment', 'd-it-04-orchard-tree-row',
  // No wall of it is a plain box tall enough for a storey of windows, and a
  // stone barn has few anyway.
  'd-gb-05-stone-barn',
]);

const DIR = join(process.cwd(), 'public/assets/scenery/tier-d');

const materialColours = (file: string): [number, number, number][] => {
  const bytes = readFileSync(file);
  const length = bytes.readUInt32LE(12);
  const json: unknown = JSON.parse(bytes.subarray(20, 20 + length).toString('utf8'));
  const materials = (json as { materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[] }).materials ?? [];
  return materials.map((m) => {
    const c = m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
    return [c[0] ?? 1, c[1] ?? 1, c[2] ?? 1];
  });
};

describe('tier-D buildings at LOD0', () => {
  const models = readdirSync(DIR).filter((f) => f.endsWith('.glb') && !/\.(lod1|lod0_hq|far)\.glb$/.test(f));

  it('carry window glass the shader can see, but for the structures that have none', () => {
    const windowless = models
      .map((f) => f.replace(/\.glb$/, ''))
      .filter((id) => !NO_WINDOWS.has(id))
      .filter((id) => !materialColours(join(DIR, `${id}.glb`)).some(([r, g, b]) => isKitWindowColour(r, g, b)));
    expect(windowless).toEqual([]);
  });

  it('glazes every floor of the panel slab, not only its top one', () => {
    // The LOD0 pass's 3.25 m storeys missed the slab's 3.1 m joints and left
    // seven of its eight floors blank (378 triangles, reports/gfx/cg4074);
    // its recipe now lays 320 panes itself (640 triangles of them).
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, { triangles: number }> };
    expect(manifest.models['d-ce-02-panelak-block']?.triangles).toBeGreaterThanOrEqual(378 + 600);
  });

  it('glazes every storey of the mid-rise office, not only its top one', () => {
    // Its dark GLAZE_MOD bands read as wall; the recipe now lays 260 panes
    // between the mullions (520 triangles) where it had 352 in all.
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, { triangles: number }> };
    expect(manifest.models['d-us-07-mid-rise-office']?.triangles).toBeGreaterThanOrEqual(352 + 300);
  });
});
