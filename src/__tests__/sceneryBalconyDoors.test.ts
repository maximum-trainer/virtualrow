import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

/**
 * A balcony door stands on its balcony. `_house_balconies` and `_balcon_filant`
 * (`scripts/scenery_kit/tier_d_osm.py`) once hung their doors 0.45 m below the
 * slab, so the glass showed under it from the street (2026-12-28). This holds
 * the `-balconies` and `-filant` models to it: under a slab (a downward stone
 * face reaching 0.5 m or more out from the wall) no glass lies in the 0.6 m
 * below it.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const DIRS = ['scenery/tier-d-osm', 'buildings/facades'].map((dir) => path.join(ROOT, 'public/assets', dir));
/** `OSM_COM_GLAZE` (#2048A8) and `OSM_RES_TRIM` (#F2ECDC) in linear light, as the GLB stores them. */
const GLAZE = [0.0144, 0.0648, 0.3916];
const TRIM = [0.8879, 0.8388, 0.7157];
/** `FRAME_STL` (#5A6068): the closed railing panel the balconies once had, drawn as a blue box in the city's light. */
const FRAME_STL = [0.1022, 0.117, 0.1413];
const BALCONIED = /^d-osm-residential-medium.*-(balconies|filant)\.(lod0_hq\.)?glb$/;

type V = [number, number, number];
type Slab = { y: number; x0: number; x1: number; z0: number; z1: number };

const read = (document: Document): { glass: V[]; slabs: Slab[]; span: number } => {
  const glass: V[] = [];
  const down: V[][] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      if (!position) continue;
      const colour = primitive.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const isGlass = GLAZE.every((v, i) => Math.abs(v - (colour[i] ?? 0)) < 0.01);
      const isTrim = TRIM.every((v, i) => Math.abs(v - (colour[i] ?? 0)) < 0.02);
      const indices = primitive.getIndices();
      const count = indices ? indices.getCount() : position.getCount();
      const at = (k: number): V => {
        const [x = 0, y = 0, z = 0] = position.getElement(indices ? indices.getScalar(k) : k, []);
        return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
      };
      for (let t = 0; t + 2 < count; t += 3) {
        const tri = [at(t), at(t + 1), at(t + 2)];
        for (const v of tri) {
          lo = Math.min(lo, v[1]);
          hi = Math.max(hi, v[1]);
        }
        if (isGlass) glass.push(...tri);
        if (!isTrim) continue;
        const [a, b, c] = tri as [V, V, V];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const nx = u[1]! * w[2]! - u[2]! * w[1]!;
        const ny = u[2]! * w[0]! - u[0]! * w[2]!;
        const nz = u[0]! * w[1]! - u[1]! * w[0]!;
        if (ny / (Math.hypot(nx, ny, nz) || 1) < -0.9) down.push(tri);
      }
    }
  }
  const span = hi - lo;
  const scale = span > 100 ? 1 : 1000; // the kit is in mm, a few files in m
  const slabs = down
    .map((tri) => ({ y: tri[0]![1], x0: Math.min(...tri.map((v) => v[0])), x1: Math.max(...tri.map((v) => v[0])), z0: Math.min(...tri.map((v) => v[2])), z1: Math.max(...tri.map((v) => v[2])) }))
    .filter((s) => s.z1 - s.z0 >= 500 / scale);
  return { glass, slabs, span: scale };
};

describe('the balconied blocks\' doors', () => {
  it('stand on their balconies, no glass hanging under a slab', { timeout: 300_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const hanging: string[] = [];
    let checked = 0;
    for (const dir of DIRS) {
      for (const name of fs.readdirSync(dir).filter((f) => BALCONIED.test(f))) {
        checked += 1;
        const { glass, slabs, span: scale } = read(await io.read(path.join(dir, name)));
        const under = glass.filter((v) => slabs.some((s) => v[0] > s.x0 && v[0] < s.x1 && v[2] > s.z0 && v[2] < s.z1 && v[1] < s.y - 50 / scale && v[1] > s.y - 600 / scale));
        if (under.length > 0) hanging.push(`${path.basename(dir)}/${name}: ${under.length}`);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(40);
    expect(hanging).toEqual([]);
  });

  it('stand behind open iron railings, not a closed panel', { timeout: 300_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const panelled: string[] = [];
    for (const dir of DIRS) {
      for (const name of fs.readdirSync(dir).filter((f) => BALCONIED.test(f))) {
        const doc = await io.read(path.join(dir, name));
        const panel = doc.getRoot().listMaterials().some((m) => FRAME_STL.every((v, i) => Math.abs(v - (m.getBaseColorFactor()[i] ?? 0)) < 0.01));
        if (panel) panelled.push(`${path.basename(dir)}/${name}`);
      }
    }
    expect(panelled).toEqual([]);
  });
});
