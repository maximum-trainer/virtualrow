import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { TREE_SPECIES_SCALE } from '../lib/scenery/treeSpeciesScale';

/**
 * `modelHeightM` is what every planted tree is scaled by, so it has to be the
 * height of the GLB that ships: a rebuilt kit tree left with its old height
 * is planted at the wrong size. Reads each tier-e GLB (the kit authors in
 * millimetres, Y up) and holds the table to it within 10 %.
 */
const ROOT = path.resolve(__dirname, '..', '..');

describe('TREE_SPECIES_SCALE modelHeightM', () => {
  it('is the height of the shipped tier-e GLB', { timeout: 120_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const off: string[] = [];
    for (const [id, entry] of Object.entries(TREE_SPECIES_SCALE)) {
      const file = path.join(ROOT, 'public/assets/scenery/tier-e', `${id}.glb`);
      if (!fs.existsSync(file)) continue;
      const document = await io.read(file);
      const { min, max } = getBounds(document.getRoot().listScenes()[0]!);
      const heightM = (max[1] - min[1]) / 1000;
      if (Math.abs(heightM - entry.modelHeightM) / heightM > 0.1) off.push(`${id}: table ${entry.modelHeightM}, GLB ${heightM.toFixed(2)}`);
    }
    expect(off, off.join('; ')).toEqual([]);
  });
});
