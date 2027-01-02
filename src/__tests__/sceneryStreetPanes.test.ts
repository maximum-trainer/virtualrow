import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

/**
 * A window pane drawn as one face (`_pane` in `scripts/scenery_kit/tier_d_osm.py`)
 * draws only from the side its winding faces. The bay windows' fronts and the
 * cross gables' attic windows were wound into the building (+z, the street
 * front being -z), so the renderer culled them and the bays stood blind up
 * the street (2026-12-28). This holds the models built with them (`-oriel`,
 * `-cross`) to it: a glass triangle in the frontmost 1.2 m that faces +z
 * must be the back of a closed pane box, with a glass face pointing out (-z)
 * just in front of it. (Across the whole kit the test is too coarse: glass
 * boxes on a slope or a roof, and the facade rung's stripped panes, look the
 * same.)
 */
const ROOT = path.resolve(__dirname, '..', '..');
const DIRS = ['scenery/tier-d-osm', 'buildings/facades'].map((dir) => path.join(ROOT, 'public/assets', dir));
/** `OSM_COM_GLAZE` (#2048A8) in linear light, as the GLB stores it. */
const GLAZE = [0.0144, 0.0648, 0.3916];

type Tri = { c: [number, number, number]; nz: number };

const glassTriangles = (document: Document): { tris: Tri[]; minZ: number; maxZ: number } => {
  const tris: Tri[] = [];
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      if (!position) continue;
      const colour = primitive.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const glass = GLAZE.every((v, i) => Math.abs(v - (colour[i] ?? 0)) < 0.01);
      const indices = primitive.getIndices();
      const count = indices ? indices.getCount() : position.getCount();
      const at = (k: number): [number, number, number] => {
        const e = position.getElement(indices ? indices.getScalar(k) : k, []);
        const [x = 0, y = 0, z = 0] = e;
        return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
      };
      for (let t = 0; t + 2 < count; t += 3) {
        const a = at(t);
        const b = at(t + 1);
        const c = at(t + 2);
        minZ = Math.min(minZ, a[2], b[2], c[2]);
        maxZ = Math.max(maxZ, a[2], b[2], c[2]);
        if (!glass) continue;
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
        const len = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
        tris.push({ c: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3], nz: n[2]! / len });
      }
    }
  }
  return { tris, minZ, maxZ };
};

describe('the buildings\' street-front panes', () => {
  it('face the street, or are the back of a pane box that does', { timeout: 300_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const inward: string[] = [];
    let checked = 0;
    for (const dir of DIRS) {
      for (const name of fs.readdirSync(dir).filter((f) => /^d-osm-.*-(oriel|cross)\.(lod0_hq\.)?glb$/.test(f))) {
        checked += 1;
        const { tris, minZ, maxZ } = glassTriangles(await io.read(path.join(dir, name)));
        const scale = maxZ - minZ > 100 ? 1 : 1000; // the kit is in mm, a few files in m
        const near = 400 / scale;
        const mid = minZ + 1200 / scale;
        const out = tris.filter((t) => t.nz < -0.9);
        const lone = tris.filter((t) => t.nz > 0.9 && t.c[2] < mid
          && !out.some((o) => o.c[2] < t.c[2] && t.c[2] - o.c[2] < near && Math.abs(o.c[0] - t.c[0]) < near * 3 && Math.abs(o.c[1] - t.c[1]) < near * 3));
        if (lone.length > 0) inward.push(`${path.basename(dir)}/${name}: ${lone.length}`);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(18);
    expect(inward).toEqual([]);
  });
});
