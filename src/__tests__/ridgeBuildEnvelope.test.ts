import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { RIDGE_IDS } from '../lib/renderer/engine/sceneryFolder';

/**
 * `kit-ridges` swaps the backdrop hills' ellipsoids for ridgelines
 * (`backdrop/ridges/`, `SCENERY_RIDGES=1 scripts/build_scenery.py`). It is a
 * change of shape, not of size: the far row falls back to these hills on
 * land with no relief data (`FALLBACK_FAR_ROW_MODELS`, #1181 FR6), so a
 * ridge built taller and narrower than its kit model stood as an alpine
 * range over a flat Dutch canal (gfx lab, course 277, 2026-12-21).
 */
const KIT = join(process.cwd(), 'public/assets/scenery/tier-f');
const RIDGES = join(process.cwd(), 'public/assets/backdrop/ridges');
/** The kit is authored in millimetres. */
const SLACK_MM = 50;
/** A ridge may be a little narrower than its kit model, not much. */
const MIN_WIDTH_SHARE = 0.9;

const boundsOf = async (file: string): Promise<{ width: number; top: number }> => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(file);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]!;
  const { min, max } = getBounds(scene);
  return { width: max[0] - min[0], top: max[1] };
};

describe('kit-ridges builds keep their kit model’s size', () => {
  const builds = readdirSync(RIDGES).filter((f) => f.endsWith('.glb'));

  it('ships a ridge build for every ridge id', () => {
    for (const id of RIDGE_IDS) expect(builds).toContain(`${id}.glb`);
  });

  for (const file of builds) {
    it(`${file} stands no taller, and not much narrower, than the kit's`, async () => {
      const kit = await boundsOf(join(KIT, file));
      const ridge = await boundsOf(join(RIDGES, file));
      expect(ridge.top).toBeLessThanOrEqual(kit.top + SLACK_MM);
      expect(ridge.width).toBeGreaterThanOrEqual(kit.width * MIN_WIDTH_SHARE);
    });
  }
});
