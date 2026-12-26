import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import rawManifest from '../../../../public/assets/scenery/manifest.json';
import type { SceneryManifest } from '../../utils/sceneryManifest';
import {
  BARK_FAMILIES,
  BARK_SET_BUDGET_BYTES,
  KIT_TREE_BARK,
  barkFamilyFor,
  barkKtx2Path,
  barkPngPath,
} from '../barkMaterials';

const ROOT = join(__dirname, '../../../..');
const BARK_DIR = join(ROOT, 'public/assets/flora/bark');
const manifest = rawManifest as unknown as SceneryManifest;

describe('bark families (#916 FR2)', () => {
  it('lists the four families #847 D3-a calls for', () => {
    expect([...BARK_FAMILIES].sort()).toEqual(['birch', 'coniferous', 'deciduous', 'palm']);
  });

  it('points each family at a .ktx2 and a .png beside it', () => {
    for (const family of BARK_FAMILIES) {
      expect(barkKtx2Path(family)).toBe(`assets/flora/bark/${family}.ktx2`);
      expect(barkPngPath(family)).toBe(`assets/flora/bark/${family}.png`);
    }
  });
});

describe('kit tree bark mapping (#916 FR2)', () => {
  const kitTreeIds = Object.keys(manifest.models)
    .filter((id) => manifest.models[id]!.path.startsWith('assets/scenery/tier-e/'))
    .filter((id) => /^e\d/.test(id));

  it('covers every tier-e kit tree', () => {
    const missing = kitTreeIds.filter((id) => !(id in KIT_TREE_BARK));
    expect(missing).toEqual([]);
  });

  it('names a family or null — never anything else', () => {
    for (const id of kitTreeIds) {
      const family = barkFamilyFor(id);
      if (family !== null) expect(BARK_FAMILIES).toContain(family);
    }
  });

  it('leaves trunkless entries unmapped', () => {
    expect(barkFamilyFor('e11-reed-bed-clump')).toBeNull();
    expect(barkFamilyFor('e13-mown-bank-grass')).toBeNull();
    expect(barkFamilyFor('e14-autumn-leaf-litter')).toBeNull();
  });

  it('puts the obvious specimens in the right family', () => {
    expect(barkFamilyFor('e04-english-oak')).toBe('deciduous');
    expect(barkFamilyFor('e06-white-birch')).toBe('birch');
    expect(barkFamilyFor('e08-scots-pine')).toBe('coniferous');
    expect(barkFamilyFor('e15-palm')).toBe('palm');
  });

  it('returns null for an unknown kit id, not undefined', () => {
    expect(barkFamilyFor('e99-not-a-tree')).toBeNull();
  });
});

describe('bark assets on disk (#916 FR2, #847 NFR2)', () => {
  it('ships a .ktx2 and .png for every family, and a sources.json', () => {
    const files = new Set(readdirSync(BARK_DIR));
    for (const family of BARK_FAMILIES) {
      expect(files, family).toContain(`${family}.ktx2`);
      expect(files, family).toContain(`${family}.png`);
    }
    expect(files).toContain('sources.json');
  });

  it('keeps the whole KTX2 set within #847 NFR2 (1 MB)', () => {
    const total = BARK_FAMILIES.map((f) => statSync(join(BARK_DIR, `${f}.ktx2`)).size).reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(BARK_SET_BUDGET_BYTES);
  });

  it('sources.json declares a CC0 licence and totals bytes correctly', () => {
    const json = JSON.parse(readFileSync(join(BARK_DIR, 'sources.json'), 'utf8')) as {
      licence: string;
      families: { family: string; ktx2_bytes: number }[];
      total_ktx2_bytes: number;
    };
    expect(json.licence).toBe('CC0 1.0');
    const listed = [...json.families].map((f) => f.family).sort();
    expect(listed).toEqual([...BARK_FAMILIES].slice().sort());
    const summed = json.families.reduce((a, f) => a + f.ktx2_bytes, 0);
    expect(summed).toBe(json.total_ktx2_bytes);
  });

  it('each KTX2 starts with the KTX 2.0 identifier', () => {
    // «AB 4B 54 58 20 32 30 BB 0D 0A 1A 0A» = "«KTX 20»␍␊␚␊" — the KTX2 magic.
    const magic = Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const family of BARK_FAMILIES) {
      const head = readFileSync(join(BARK_DIR, `${family}.ktx2`)).subarray(0, 12);
      expect(head.equals(magic), family).toBe(true);
    }
  });
});

describe('BARK_TEXTURE_MEAN (bark-natural)', () => {
  it('is each family texture averaged in linear light', async () => {
    const { BARK_FAMILIES, BARK_TEXTURE_MEAN, barkPngPath } = await import('../barkMaterials');
    const sharp = (await import('sharp')).default;
    const lin = (c: number): number => {
      const x = c / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    for (const family of BARK_FAMILIES) {
      const { data, info } = await sharp(`public/${barkPngPath(family)}`).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const n = info.width * info.height;
      const sum = [0, 0, 0];
      for (let i = 0; i < n; i += 1) for (let c = 0; c < 3; c += 1) sum[c]! += lin(data[i * 3 + c]!);
      for (let c = 0; c < 3; c += 1) expect(BARK_TEXTURE_MEAN[family][c]).toBeCloseTo(sum[c]! / n, 3);
    }
  });
});
