import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { OSM_BUILDING_KIT_IDS } from '../osmBuildingKit';
import rawManifest from '../../../../public/assets/scenery/manifest.json';
import type { SceneryManifest } from '../../utils/sceneryManifest';

// #890 FR3 D3b — the 18 kit ids enumerated in `osmBuildingKit.ts` must line up
// with the GLBs shipped under `public/assets/scenery/tier-d-osm/`. A drift
// between the catalogue and the files on disk means the renderer swap would
// look up an id nothing serves (or vice versa), so freeze the correspondence
// here rather than in review.

const ROOT = path.resolve(__dirname, '../../../..');
const KIT_DIR = path.join(ROOT, 'public', 'assets', 'scenery', 'tier-d-osm');
const manifest = rawManifest as unknown as SceneryManifest;

describe('osmBuildingKit <-> tier-d-osm/ (#890 FR3)', () => {
  it('ships a GLB for every enumerated kit id', () => {
    const files = fs
      .readdirSync(KIT_DIR)
      .filter((f) => f.endsWith('.glb') && !f.endsWith('.lod1.glb'))
      .map((f) => f.replace(/\.glb$/, ''))
      .sort();
    expect(files).toEqual([...OSM_BUILDING_KIT_IDS].sort());
  });

  it('lists every kit id in the scenery manifest, under tier-d-osm/', () => {
    for (const id of OSM_BUILDING_KIT_IDS) {
      const entry = manifest.models[id];
      expect(entry, id).toBeDefined();
      expect(entry.path).toBe(`assets/scenery/tier-d-osm/${id}.glb`);
    }
  });
});
