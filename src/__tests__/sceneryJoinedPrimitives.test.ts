import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

/**
 * CadQuery writes a primitive per B-rep face, and each costs accessors,
 * buffer views and JSON: the fern clump was 55 KB for 96 triangles. The
 * engine merges per node at load (#1187), so primitives that could be one
 * draw nothing different as many. `join-scenery-primitives.mjs` (in
 * `build:assets`) joins them; this holds every shipped kit, backdrop and
 * building file to it: no
 * mesh carries two primitives that share a material, attribute set and mode.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const ROOTS = ['scenery', 'backdrop', 'buildings'].map((dir) => path.join(ROOT, 'public/assets', dir));

const glbsUnder = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? glbsUnder(p) : p.endsWith('.glb') ? [p] : [];
  });

describe('the shipped scenery kit', () => {
  it('joins every mesh\'s primitives that share a material', { timeout: 300_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const split: string[] = [];
    for (const file of ROOTS.flatMap(glbsUnder)) {
      const document = await io.read(file);
      for (const mesh of document.getRoot().listMeshes()) {
        const seen = new Set<string>();
        for (const primitive of mesh.listPrimitives()) {
          const key = [
            primitive.getMaterial()?.getName() ?? '',
            document.getRoot().listMaterials().indexOf(primitive.getMaterial()!),
            primitive.getMode(),
            primitive.listSemantics().sort().join(','),
            primitive.getIndices() ? 'indexed' : 'flat',
          ].join('|');
          if (seen.has(key)) {
            split.push(path.relative(ROOT, file));
            break;
          }
          seen.add(key);
        }
      }
    }
    expect([...new Set(split)], `${new Set(split).size} files keep joinable primitives apart`).toEqual([]);
  });
});
