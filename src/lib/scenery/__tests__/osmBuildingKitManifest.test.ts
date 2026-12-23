import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { OSM_BUILDING_KIT_IDS } from '../osmBuildingKit';
import { ROOF_FORMS, ROOF_VARIANT_BASES, roofVariantId } from '../regionalRoofs';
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
      // `building-far`: `.far.glb` is the far box of the same id.
      // #1015: `.lod0_hq.glb` is the near-cone HQ rung (#973), same id as
      // the main rung, not its own kit entry.
      .filter((f) => f.endsWith('.glb') && !f.endsWith('.lod1.glb') && !f.endsWith('.lod0_hq.glb') && !f.endsWith('.far.glb'))
      .map((f) => f.replace(/\.glb$/, ''))
      .sort();
    // `regional-roofs` — and the roof-form variants of the commonest homes.
    const variants = [...new Set([...ROOF_VARIANT_BASES].flatMap((base) => ROOF_FORMS.map((f) => roofVariantId(base, f))))].filter((id) => !OSM_BUILDING_KIT_IDS.includes(id));
    expect(files).toEqual([...OSM_BUILDING_KIT_IDS, ...variants].sort());
  });

  it('lists every kit id in the scenery manifest, under tier-d-osm/', () => {
    for (const id of OSM_BUILDING_KIT_IDS) {
      const entry = manifest.models[id];
      expect(entry, id).toBeDefined();
      expect(entry!.path).toBe(`assets/scenery/tier-d-osm/${id}.glb`);
    }
  });
});
