import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { glbRung, gltfStats, parseGlbJson, scanKit, summarise } from '../gfx-quality/assetStats.mjs';

/** A GLB with only a JSON chunk, enough for the stats. */
const glb = (json) => {
  let body = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (body.length % 4)) % 4;
  body = Buffer.concat([body, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + body.length, 8);
  header.writeUInt32LE(body.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([header, body]);
};

const TREE = {
  accessors: [{ count: 300 }, { count: 120 }, { count: 9 }],
  meshes: [
    {
      primitives: [
        { indices: 0, attributes: { POSITION: 1 }, material: 0 },
        { attributes: { POSITION: 2, COLOR_0: 1 }, material: 1 },
        { mode: 1, attributes: { POSITION: 2 } },
      ],
    },
  ],
  materials: [
    { pbrMetallicRoughness: { baseColorFactor: [0.5, 0.4, 0.3, 1], baseColorTexture: { index: 0 } }, normalTexture: { index: 1 } },
    { pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.2, 1] } },
    { pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.2, 1] } },
  ],
  images: [{}, {}],
};

describe('gltfStats', () => {
  it('counts triangles from indices or positions, skipping non-triangle modes', () => {
    const s = gltfStats(TREE, 1234);
    expect(s.triangles).toBe(100 + 3);
    expect(s.primitives).toBe(3);
    expect(s.materials).toBe(3);
    expect(s.texturedMaterials).toBe(1);
    expect(s.normalMapped).toBe(1);
    expect(s.distinctBaseColours).toBe(2);
    expect(s.vertexColour).toBe(true);
    expect(s.bytes).toBe(1234);
  });

  it('reads an empty document as zeros', () => {
    expect(gltfStats({})).toMatchObject({ triangles: 0, materials: 0, distinctBaseColours: 0 });
  });

  it('round-trips the JSON chunk of a GLB and refuses anything else', () => {
    expect(parseGlbJson(glb(TREE)).materials).toHaveLength(3);
    expect(() => parseGlbJson(Buffer.from('not a glb at all, really'))).toThrow(/not a GLB/);
  });
});

describe('glbRung', () => {
  it('names the LOD rung from the file name', () => {
    expect(glbRung('e01-oak.glb')).toBe('base');
    expect(glbRung('e01-oak.lod1.glb')).toBe('lod1');
    expect(glbRung('e01-oak.lod0_hq.glb')).toBe('lod0_hq');
    expect(glbRung('e01-oak.far.glb')).toBe('far');
  });
});

describe('summarise and scanKit', () => {
  let root;
  afterEach(() => root && fs.rmSync(root, { recursive: true, force: true }));

  it('sums a tier per rung and reports the textured share', () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-'));
    fs.mkdirSync(path.join(root, 'tier-e'));
    fs.writeFileSync(path.join(root, 'tier-e', 'e01.glb'), glb(TREE));
    fs.writeFileSync(path.join(root, 'tier-e', 'e01.lod1.glb'), glb({ ...TREE, materials: [] }));
    fs.writeFileSync(path.join(root, 'tier-e', 'broken.glb'), Buffer.from('nope'));
    fs.writeFileSync(path.join(root, 'palette.json'), '{}');
    const kit = scanKit(root);
    expect(Object.keys(kit)).toEqual(['tier-e']);
    expect(kit['tier-e'].rungs.base.files).toBe(2);
    expect(kit['tier-e'].rungs.lod1.triangles).toBe(103);
    expect(kit['tier-e'].all.texturedShare).toBeCloseTo(1 / 3, 6);
    expect(kit['tier-e'].errors).toEqual(['broken.glb']);
  });

  it('summarises nothing as zeros', () => {
    expect(summarise([])).toMatchObject({ files: 0, triangles: 0, texturedShare: 0, meanTriangles: 0 });
  });
});
