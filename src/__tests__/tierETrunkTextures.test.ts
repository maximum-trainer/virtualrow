/**
 * #916 FR1 — every trunk-bearing tier-E tree GLB (and its LOD1) carries a
 * textured primitive with TEXCOORD_0 and a baseColorTexture that points at
 * the shared bark KTX2 of the kit tree's family.
 *
 * The GLB is written by scripts/build_scenery.py; this test is the contract
 * between that script and src/lib/scenery/barkMaterials.ts, so a regenerated
 * kit without UVs or without the right bark reference fails here before the
 * renderer sees it.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { KIT_TREE_BARK } from '../lib/scenery/barkMaterials';

const TIER_E_DIR = path.resolve(__dirname, '..', '..', 'public', 'assets', 'scenery', 'tier-e');

interface GltfPrimitive {
  attributes: Record<string, number>;
  material?: number;
}
interface GltfMesh { primitives: GltfPrimitive[] }
interface GltfTexture { source?: number; extensions?: { KHR_texture_basisu?: { source?: number } } }
interface GltfImage { uri?: string; mimeType?: string; bufferView?: number }
interface GltfMaterial {
  pbrMetallicRoughness?: {
    baseColorTexture?: { index: number };
  };
}
interface Gltf {
  meshes?: GltfMesh[];
  materials?: GltfMaterial[];
  textures?: GltfTexture[];
  images?: GltfImage[];
  extensionsRequired?: string[];
}

const parseGlbJson = (file: string): Gltf => {
  const buf = fs.readFileSync(file);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const magic = dv.getUint32(0, true);
  expect(magic).toBe(0x46546c67); // 'glTF'
  const jsonLen = dv.getUint32(12, true);
  const jsonType = dv.getUint32(16, true);
  expect(jsonType).toBe(0x4e4f534a); // 'JSON'
  const json = new TextDecoder().decode(buf.subarray(20, 20 + jsonLen));
  return JSON.parse(json) as Gltf;
};

/** Returns the primitives of the model whose attributes carry TEXCOORD_0. */
const texturedPrimitives = (g: Gltf): GltfPrimitive[] =>
  (g.meshes ?? []).flatMap((m) => m.primitives).filter((p) => p.attributes['TEXCOORD_0'] !== undefined);

describe('#916 FR1 — tier-E trunks reference the bark KTX2 set', () => {
  for (const [id, family] of Object.entries(KIT_TREE_BARK)) {
    if (!family) continue; // trunkless kits (reeds, grass tile, leaf litter)
    for (const suffix of ['.glb', '.lod1.glb']) {
      const file = path.join(TIER_E_DIR, `${id}${suffix}`);
      if (!fs.existsSync(file)) continue; // smaller kits have no LOD1
      it(`${id}${suffix} has a textured trunk primitive → ${family}`, () => {
        const g = parseGlbJson(file);
        expect(g.extensionsRequired).toContain('KHR_texture_basisu');

        const prims = texturedPrimitives(g);
        expect(prims.length).toBeGreaterThan(0);

        // At least one textured primitive's material's baseColorTexture must
        // point at an image whose uri is the shared bark KTX2 for this family.
        const expectedUri = `../../flora/bark/${family}.ktx2`;
        const matched = prims.some((prim) => {
          const mat = prim.material !== undefined ? g.materials?.[prim.material] : undefined;
          const texInfo = mat?.pbrMetallicRoughness?.baseColorTexture;
          if (!texInfo) return false;
          const tex = g.textures?.[texInfo.index];
          const source = tex?.extensions?.KHR_texture_basisu?.source ?? tex?.source;
          const image = source !== undefined ? g.images?.[source] : undefined;
          return image?.uri === expectedUri;
        });
        expect(matched, `${id}${suffix}: no primitive references ${expectedUri}`).toBe(true);
      });
    }
  }
});
