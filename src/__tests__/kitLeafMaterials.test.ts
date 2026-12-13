import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONIFER_BG_RANGE,
  CONIFER_KIT_IDS,
  DECIDUOUS_BG_RANGE,
  EVERGREEN_KIT_IDS,
  LEAF_CODE_EVERGREEN,
  isLeafColour,
} from '../lib/scenery/vegetationPalette';
import { decodeSceneryGlb, kitBaseId } from '../lib/scenery/glbDecodeWorker';
// @ts-expect-error — a build script, plain ESM with no types.
import { KIT_WOOD_HEX, NON_TREE_IDS, isKitLeaf, kitIdOf, tagGlb } from '../../scripts/tag-leaf-materials.mjs';

/**
 * #1185 FR2, FR3, FR4 — the tier-e kit says which of its materials are
 * leaves, the cypress has some, and conifer needles are green, not teal.
 */

const ROOT = path.resolve(__dirname, '../..');
const TIER_E = path.join(ROOT, 'public/assets/scenery/tier-e');

interface Material {
  name?: string;
  extras?: { leaf?: unknown };
  pbrMetallicRoughness?: { baseColorFactor?: number[] };
}

const readJson = (file: string): { materials?: Material[] } => {
  const bytes = fs.readFileSync(file);
  const len = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + len).toString('utf8')) as { materials?: Material[] };
};

const glbs = fs.readdirSync(TIER_E).filter((f) => f.endsWith('.glb')).sort();
const isTree = (id: string): boolean =>
  !(NON_TREE_IDS as string[]).includes(id) && !id.includes('bare-winter');
const rgb = (m: Material): [number, number, number] => {
  const f = m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1];
  return [f[0] ?? 1, f[1] ?? 1, f[2] ?? 1];
};

describe('tier-e leaf tags (#1185 FR2)', () => {
  it('every tree GLB tags every material, with at least one leaf', () => {
    const untagged: string[] = [];
    const leafless: string[] = [];
    for (const file of glbs) {
      const id = kitIdOf(file) as string;
      if (!isTree(id)) continue;
      const materials = readJson(path.join(TIER_E, file)).materials ?? [];
      for (const m of materials) if (typeof m.extras?.leaf !== 'boolean') untagged.push(`${file} ${m.name ?? '?'}`);
      if (!materials.some((m) => m.extras?.leaf === true)) leafless.push(file);
    }
    expect(untagged).toEqual([]);
    expect(leafless).toEqual([]);
  });

  it('names agree with the tag: leaf: is a leaf, bark: and trunk: are wood', () => {
    for (const file of glbs) {
      for (const m of readJson(path.join(TIER_E, file)).materials ?? []) {
        if (typeof m.extras?.leaf !== 'boolean') continue;
        expect(m.name?.startsWith(m.extras.leaf ? 'leaf:' : 'bark:') || m.name?.startsWith(m.extras.leaf ? 'leaf:' : 'trunk:'), `${file} ${m.name}`).toBe(true);
      }
    }
  });

  it("the tagger's wood colours match the scenery kit's KIT_WOOD_HEX", () => {
    // #1141 FR2 — the kit's colours live in `scripts/scenery_kit/palette.py`.
    const py = fs.readFileSync(path.join(ROOT, 'scripts/scenery_kit/palette.py'), 'utf8');
    const value = (name: string): string => {
      const m = new RegExp(`${name}\\s*=\\s*"(#[0-9A-Fa-f]{6})"`).exec(py);
      if (!m?.[1]) throw new Error(`${name} not found`);
      return m[1].toUpperCase();
    };
    const set = /KIT_WOOD_HEX = \{([^}]*)\}/.exec(py)?.[1] ?? '';
    const fromPy = set.split(',').map((s) => value(s.trim())).sort();
    expect([...(KIT_WOOD_HEX as string[])].sort()).toEqual(fromPy);
  });

  it('tags a flat leaf colour bluer than the old heuristic allowed as a leaf, and a woodland trunk as wood', () => {
    // b > g / 1.05: the colour test calls this bark.
    expect(isLeafColour([0.2, 0.36, 0.35])).toBe(false);
    expect(isKitLeaf('e07-eastern-white-pine', 'flat:#335E5C')).toBe(true);
    expect(isKitLeaf('e31-woodland-block-coniferous', 'flat:#4A423A')).toBe(false);
    expect(isKitLeaf('e04-english-oak', 'bark:#5A4A3A')).toBe(false);
    expect(isKitLeaf('e22-weeping-willow-bare-winter', 'flat:#9A8A66')).toBe(false);
  });

  it('is idempotent: a tagged kit is left byte-for-byte alone', () => {
    for (const file of glbs.slice(0, 12)) {
      expect(tagGlb(kitIdOf(file), new Uint8Array(fs.readFileSync(path.join(TIER_E, file))))).toBeNull();
    }
  });
});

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

describe('leaf palette bands (#1185 FR4, test case 3)', () => {
  const band = (id: string): readonly [number, number] | null => {
    if (CONIFER_KIT_IDS.includes(id)) return CONIFER_BG_RANGE;
    if (EVERGREEN_KIT_IDS.includes(id) || id.includes('autumn') || !isTree(id)) return null;
    return DECIDUOUS_BG_RANGE;
  };

  it('conifer needles sit at blue/green 0.45-0.70 and summer deciduous leaves at 0.30-0.65', () => {
    const out: string[] = [];
    for (const file of glbs) {
      const id = kitIdOf(file) as string;
      const range = band(id);
      if (!range) continue;
      for (const m of readJson(path.join(TIER_E, file)).materials ?? []) {
        if (m.extras?.leaf !== true) continue;
        const [, g, b] = rgb(m);
        const ratio = b / g;
        if (ratio < range[0] || ratio > range[1]) out.push(`${file} ${m.name} b/g ${ratio.toFixed(3)}`);
      }
    }
    expect(out).toEqual([]);
  });

  it('checks every conifer in the kit', () => {
    for (const id of CONIFER_KIT_IDS) expect(glbs).toContain(`${id}.glb`);
  });
});
