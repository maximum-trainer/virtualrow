// `foliage-cards` — the leaf-card trees `TREE_CARD_IDS` promises the engine
// are on disk, with every rung their CAD twin has, and decode as cards.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TREE_CARD_IDS } from '../lib/scenery/treeCardIds';
import { loadGlb } from '../lib/scenery/glbLoader';

const ROOT = path.resolve(__dirname, '../..');
const CARDS = path.join(ROOT, 'public/assets/flora/tree-cards');
const TIER_E = path.join(ROOT, 'public/assets/scenery/tier-e');
const RUNGS = ['', '.lod1', '.lod0_hq', '.far'];

interface GltfJson {
  images?: { uri?: string }[];
  materials?: { name?: string; extras?: { leaf?: boolean; card?: boolean } }[];
}

const json = (file: string): GltfJson => {
  const bytes = fs.readFileSync(file);
  const len = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + len).toString('utf8')) as GltfJson;
};

describe('TREE_CARD_IDS (foliage-cards)', () => {
  const ids = [...TREE_CARD_IDS];

  it('lists the deciduous and conifer kit trees, each a tier-e id', () => {
    expect(ids.length).toBeGreaterThanOrEqual(30);
    for (const id of ids) expect(fs.existsSync(path.join(TIER_E, `${id}.glb`)), id).toBe(true);
  });

  it('carries every rung the CAD tree has, so the LOD ladder is the same', () => {
    for (const id of ids) {
      for (const rung of RUNGS) {
        const cad = fs.existsSync(path.join(TIER_E, `${id}${rung}.glb`));
        expect(fs.existsSync(path.join(CARDS, `${id}${rung}.glb`)), `${id}${rung}`).toBe(cad);
      }
    }
  });

  it('tags the leaves as cards on the shared atlas, in the CAD tree’s leaf colours', () => {
    for (const id of ids) {
      const cards = json(path.join(CARDS, `${id}.glb`));
      const cad = json(path.join(TIER_E, `${id}.glb`));
      expect(cards.images?.map((i) => i.uri)).toEqual(['../leaf-cards.png']);
      const leaves = (cards.materials ?? []).filter((m) => m.extras?.leaf === true);
      expect(leaves.length, id).toBeGreaterThan(0);
      for (const m of leaves) expect(m.extras?.card, `${id} ${m.name}`).toBe(true);
      const cadLeaves = new Set((cad.materials ?? []).filter((m) => m.name?.startsWith('leaf:')).map((m) => m.name));
      for (const m of leaves) expect(cadLeaves.has(m.name), `${id} ${m.name}`).toBe(true);
    }
    expect(fs.existsSync(path.join(ROOT, 'public/assets/flora/leaf-cards.png'))).toBe(true);
  });

  it('decodes a card tree with its card leaves flagged and its atlas UVs', async () => {
    const model = await loadGlb(new Uint8Array(fs.readFileSync(path.join(CARDS, 'e04-english-oak.glb'))));
    const cards = model.primitives.filter((p) => p.leafCard === true);
    expect(cards.length).toBeGreaterThan(0);
    for (const p of cards) {
      expect(p.leafRole).toBe('leaf');
      expect(p.uvs?.length).toBe((p.positions.length / 3) * 2);
      expect(p.baseColorTexture?.uri).toBe('../leaf-cards.png');
    }
    const bark = model.primitives.find((p) => p.leafRole === 'wood');
    expect(bark?.baseColorTexture?.uri).toBe('../leaf-cards.png');
  });
});
