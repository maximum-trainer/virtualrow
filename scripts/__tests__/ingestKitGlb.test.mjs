// Phase 5 — the ingest tool: an external GLB (a CC0 library model, a
// photogrammetry scan, an image-to-3D result) normalised into the kit's
// conventions, so the rest of the pipeline (compress, AO bake, palette snap,
// manifest) takes it like a CAD model.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { getBounds } from '@gltf-transform/functions';
import { ALLOWED_LICENCES, ingestKitGlb, kitMaterial } from '../ingest-kit-glb.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ingest-'));

/** A 2 × 1 × 4 m box (x, y, z), Z up as many DCC exports are, with a red-brown texture. */
const sourceGlb = async (dir) => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const p = [];
  const idx = [];
  const corners = [];
  for (const x of [-1, 1]) for (const y of [-0.5, 0.5]) for (const z of [0, 4]) corners.push([x + 10, y + 3, z]);
  const faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  for (const f of faces) {
    const base = p.length / 3;
    for (const c of f) p.push(...corners[c]);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const png = await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 200, g: 100, b: 50, alpha: 1 } } }).png().toBuffer();
  const tex = doc.createTexture('albedo').setImage(new Uint8Array(png)).setMimeType('image/png');
  const mat = doc.createMaterial('painted').setBaseColorTexture(tex).setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0.3).setRoughnessFactor(0.1);
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(p)).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array((p.length / 3) * 2)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buffer))
    .setMaterial(mat);
  const node = doc.createNode('box').setMesh(doc.createMesh('box').addPrimitive(prim));
  doc.createScene('s').addChild(node);
  const file = path.join(dir, 'source.glb');
  await new NodeIO().write(file, doc);
  return file;
};

const read = (file) => new NodeIO().read(file);

describe('ingestKitGlb', () => {
  const licence = { licence: 'CC0-1.0', source: 'https://example.org/box', author: 'Test Author' };

  it('writes the kit model and its HQ rung in millimetres, Y up, centred, standing on y = 0', async () => {
    const dir = tmp();
    const input = await sourceGlb(dir);
    const out = await ingestKitGlb({ input, id: 'b99-test-box', tier: 'tier-b', outRoot: dir, up: 'z', ...licence });
    for (const file of [out.glb, out.hq]) {
      const doc = await read(file);
      const { min, max } = getBounds(doc.getRoot().listScenes()[0]);
      // Z up in the source: its 4 m height becomes the kit's Y, in mm.
      expect(max[1] - min[1]).toBeCloseTo(4000, 0);
      expect(min[1]).toBeCloseTo(0, 3);
      expect((min[0] + max[0]) / 2).toBeCloseTo(0, 3);
      expect((min[2] + max[2]) / 2).toBeCloseTo(0, 3);
      expect(max[0] - min[0]).toBeCloseTo(2000, 0);
    }
    expect(path.relative(dir, out.glb)).toBe(path.join('public', 'assets', 'scenery', 'tier-b', 'b99-test-box.glb'));
    expect(path.relative(dir, out.hq)).toBe(path.join('public', 'assets', 'scenery', 'tier-b', 'b99-test-box.lod0_hq.glb'));
  });

  it('scales to a height in metres when given one', async () => {
    const dir = tmp();
    const input = await sourceGlb(dir);
    const out = await ingestKitGlb({ input, id: 'b99-test-box', tier: 'tier-b', outRoot: dir, up: 'z', heightM: 6, ...licence });
    const { min, max } = getBounds((await read(out.glb)).getRoot().listScenes()[0]);
    expect(max[1] - min[1]).toBeCloseTo(6000, 0);
    expect(max[0] - min[0]).toBeCloseTo(3000, 0);
  });

  it('flattens textures into the material colour and keeps the art direction\'s material rules', async () => {
    const dir = tmp();
    const input = await sourceGlb(dir);
    const out = await ingestKitGlb({ input, id: 'b99-test-box', tier: 'tier-b', outRoot: dir, up: 'z', ...licence });
    const doc = await read(out.glb);
    expect(doc.getRoot().listTextures()).toHaveLength(0);
    const [mat] = doc.getRoot().listMaterials();
    expect(mat.getName()).toBe('mat_0');
    const [r, g, b] = mat.getBaseColorFactor();
    // sRGB 200/100/50 as linear.
    expect(r).toBeCloseTo(0.578, 2);
    expect(g).toBeCloseTo(0.127, 2);
    expect(b).toBeCloseTo(0.0319, 2);
    expect(mat.getMetallicFactor()).toBe(0);
    expect(mat.getRoughnessFactor()).toBeGreaterThanOrEqual(0.4);
    const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
    expect(prim.getAttribute('TEXCOORD_0')).toBeNull();
    expect(prim.getAttribute('NORMAL')).not.toBeNull();
  });

  it('records where the model came from, under which licence, beside the kit\'s sources', async () => {
    const dir = tmp();
    const input = await sourceGlb(dir);
    const out = await ingestKitGlb({ input, id: 'b99-test-box', tier: 'tier-b', outRoot: dir, up: 'z', ...licence });
    expect(path.relative(dir, out.record)).toBe(path.join('assets-src', 'scenery', 'licences', 'b99-test-box.json'));
    const record = JSON.parse(fs.readFileSync(out.record, 'utf8'));
    expect(record).toMatchObject({ id: 'b99-test-box', licence: 'CC0-1.0', source: 'https://example.org/box', author: 'Test Author', up: 'z' });
    expect(record.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a model without an allowed licence, or without a source', async () => {
    const dir = tmp();
    const input = await sourceGlb(dir);
    await expect(ingestKitGlb({ input, id: 'b99-x', tier: 'tier-b', outRoot: dir, licence: 'CC-BY-NC-4.0', source: 's', author: 'a' })).rejects.toThrow(/licence/);
    await expect(ingestKitGlb({ input, id: 'b99-x', tier: 'tier-b', outRoot: dir, licence: 'CC0-1.0', author: 'a' })).rejects.toThrow(/source/);
    // CC-BY needs its author named.
    await expect(ingestKitGlb({ input, id: 'b99-x', tier: 'tier-b', outRoot: dir, licence: 'CC-BY-4.0', source: 's' })).rejects.toThrow(/author/);
    expect(fs.existsSync(path.join(dir, 'public'))).toBe(false);
    expect(ALLOWED_LICENCES).toContain('CC0-1.0');
  });

  it('refuses an id that is not a kit id, or a tier folder that does not exist in the kit', async () => {
    const dir = tmp();
    const input = await sourceGlb(dir);
    await expect(ingestKitGlb({ input, id: 'Box', tier: 'tier-b', outRoot: dir, ...licence })).rejects.toThrow(/id/);
    await expect(ingestKitGlb({ input, id: 'b99-x', tier: 'tier-zz', outRoot: dir, ...licence })).rejects.toThrow(/tier/);
  });
});

describe('kitMaterial', () => {
  it('law: metalness is binary and roughness in [0.4, 1], whatever the source says', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (metal, rough) => {
        const m = kitMaterial({ metallic: metal, roughness: rough });
        expect([0, 1]).toContain(m.metallic);
        expect(m.roughness).toBeGreaterThanOrEqual(m.metallic === 1 ? 0 : 0.4);
        expect(m.roughness).toBeLessThanOrEqual(1);
      }),
    );
  });
});
