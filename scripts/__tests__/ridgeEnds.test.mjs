// `kit-ridges` (docs/graphics-roadmap.md) — each backdrop ridge must fall to
// the ground at both ends of its crest. A crest that stopped at half its
// height ended in a vertical cliff, which the horizon showed as a streaked
// grey slab, and the smooth normals across its edge as slanted grey beams
// (reports/gfx/surv9-10).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, '..', '..', 'public', 'assets', 'backdrop', 'ridges');

/** The highest point near either end of the crest, as a share of the ridge's height. */
const endHeightShare = async (file) => {
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const { MeshoptDecoder } = await import('meshoptimizer');
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(file);
  const points = doc
    .getRoot()
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .flatMap((p) => {
      const a = p.getAttribute('POSITION');
      return Array.from({ length: a.getCount() }, (_, i) => a.getElement(i, []));
    });
  const lo = [0, 1, 2].map((k) => Math.min(...points.map((v) => v[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...points.map((v) => v[k])));
  // The mesh is the CAD's, z up (a root node turns it y up); the crest runs along x.
  const span = hi[0] - lo[0];
  const height = hi[2] - lo[2];
  const ends = points.filter((v) => Math.min(v[0] - lo[0], hi[0] - v[0]) <= span * 0.04);
  return Math.max(...ends.map((v) => v[2] - lo[2])) / height;
};

describe('kit-ridges backdrop hills', () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.glb')).sort();

  it('ships every rung', () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
  });

  it.each(files)('%s falls to the ground at both ends of its crest', async (name) => {
    expect(await endHeightShare(path.join(dir, name))).toBeLessThan(0.15);
  });
});
