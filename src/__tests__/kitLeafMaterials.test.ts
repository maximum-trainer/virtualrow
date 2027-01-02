import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EVERGREEN_KIT_IDS, LEAF_CODE_EVERGREEN } from '../lib/scenery/vegetationPalette';
import { decodeSceneryGlb, kitBaseId } from '../lib/scenery/glbDecodeWorker';

/**
 * #1185 FR3 — the engine decodes the cypress's leaf material as evergreen
 * foliage. The kit's own leaf tags are tested where the kit is built
 * (maximum-trainer/virtualrow-assets, kitLeafMaterials.test.ts).
 */

const ROOT = path.resolve(__dirname, '../..');
const TIER_E = path.join(ROOT, 'public/assets/scenery/tier-e');

interface Material {
  name?: string;
  extras?: { leaf?: unknown };
}

const readJson = (file: string): { materials?: Material[] } => {
  const bytes = fs.readFileSync(file);
  const len = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + len).toString('utf8')) as { materials?: Material[] };
};

describe('the cypress is foliage (#1185 FR3, AC)', () => {
  it.each(['e10-italian-cypress.glb', 'e10-italian-cypress.lod0_hq.glb'])(
    '%s carries a bark and a leaf material, and decodes to LEAF_CODE_EVERGREEN vertices',
    async (file) => {
      const materials = readJson(path.join(TIER_E, file)).materials ?? [];
      expect(materials.some((m) => m.name?.startsWith('bark:'))).toBe(true);
      expect(materials.some((m) => m.extras?.leaf === true)).toBe(true);
      const id = file.replace(/\.glb$/, '');
      const decoded = await decodeSceneryGlb(new Uint8Array(fs.readFileSync(path.join(TIER_E, file))), 'vegetation', id);
      let evergreen = 0;
      for (let v = 2; v < decoded.uvs.length; v += 3) if (decoded.uvs[v] === LEAF_CODE_EVERGREEN) evergreen += 1;
      expect(evergreen).toBeGreaterThan(0);
    },
  );

  it('an HQ rung keeps its species: a pine HQ is evergreen too', () => {
    expect(kitBaseId('e07-eastern-white-pine.lod0_hq')).toBe('e07-eastern-white-pine');
    expect(kitBaseId('e07-eastern-white-pine.lod1')).toBe('e07-eastern-white-pine');
    expect(kitBaseId('e07-eastern-white-pine.far')).toBe('e07-eastern-white-pine'); // #1184 FR1
    expect(EVERGREEN_KIT_IDS).toContain(kitBaseId('e28-mediterranean-stone-pine.lod0_hq'));
  });
});

