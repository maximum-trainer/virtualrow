import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

/**
 * `osm-lod1` — a mapped city draws thousands of OSM buildings between 120 m
 * and the far rung, so every heavier one has a middle-distance rung: each
 * kit building, facade-set building and row (terrace) whose LOD0 has at
 * least 700 triangles ships a `.lod1.glb` of at most 40 % of them
 * (`scripts/scenery_kit/lod1_reduce.py`), with LOD0's footprint within
 * 0.3 m and its height within 0.5 m, so the handover neither shrinks the
 * building nor lifts its roof. A row has no manifest entry of its own, so
 * the loader (`assetStreaming`, through `hasLod1Rung` in `sceneryLod`)
 * fetches its LOD1 by the row file alone: every row ships one.
 */

const ROOT = path.resolve(__dirname, '..', '..');
const SETS = ['public/assets/scenery/tier-d-osm', 'public/assets/buildings/facades', 'public/assets/buildings/terraces'];
const MIN_TRIANGLES = 700;
const MAX_SHARE = 0.4;
/** The kit ships in millimetres (the engine scales it). */
const FOOTPRINT_MM = 300;
const HEIGHT_MM = 500;

interface Gltf {
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number }[] }[];
  accessors?: { count: number }[];
}
const readJson = (file: string): Gltf => {
  const b = fs.readFileSync(file);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as Gltf;
};
const triangles = (doc: Gltf): number =>
  (doc.meshes ?? []).reduce(
    (t, m) =>
      t +
      m.primitives.reduce((u, p) => u + Math.floor((doc.accessors?.[p.indices ?? p.attributes['POSITION'] ?? -1]?.count ?? 0) / 3), 0),
    0,
  );

const models = SETS.flatMap((dir) =>
  fs
    .readdirSync(path.join(ROOT, dir))
    .filter((f) => /^d-osm-[a-z0-9-]+\.glb$/.test(f) && !/\.(lod1|lod0_hq|far)\.glb$/.test(f))
    .map((f) => ({ dir, id: f.replace(/\.glb$/, '') })),
);
const heavy = models.filter(({ dir, id }) => triangles(readJson(path.join(ROOT, dir, `${id}.glb`))) >= MIN_TRIANGLES);

describe('OSM building LOD1 (`osm-lod1`)', () => {
  it('finds the kit, the facade set and the rows', () => {
    for (const dir of SETS) expect(heavy.filter((m) => m.dir === dir).length).toBeGreaterThan(10);
  });

  it('every building and row of 700 triangles or more has a LOD1 of at most 40 % of them', () => {
    const missing = heavy.filter(({ dir, id }) => !fs.existsSync(path.join(ROOT, dir, `${id}.lod1.glb`))).map((m) => `${m.dir}/${m.id}`);
    expect(missing).toEqual([]);
    const over = heavy.flatMap(({ dir, id }) => {
      const lod0 = triangles(readJson(path.join(ROOT, dir, `${id}.glb`)));
      const lod1 = triangles(readJson(path.join(ROOT, dir, `${id}.lod1.glb`)));
      return lod1 > MAX_SHARE * lod0 ? [`${dir}/${id} ${lod1}/${lod0}`] : [];
    });
    expect(over).toEqual([]);
  });

  it('every row has a LOD1: the loader asks for it by the row file alone', () => {
    const rows = models.filter((m) => m.dir.endsWith('terraces'));
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.filter(({ dir, id }) => !fs.existsSync(path.join(ROOT, dir, `${id}.lod1.glb`))).map((m) => m.id)).toEqual([]);
  });

  it('keeps LOD0 footprint within 0.3 m and height within 0.5 m', { timeout: 120_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const bounds = async (file: string) => getBounds((await io.read(file)).getRoot().listScenes()[0]!);
    const moved: string[] = [];
    for (const { dir, id } of heavy) {
      const lodFile = path.join(ROOT, dir, `${id}.lod1.glb`);
      if (!fs.existsSync(lodFile)) continue;
      const a = await bounds(path.join(ROOT, dir, `${id}.glb`));
      const b = await bounds(lodFile);
      // glTF is Y up: x and z are the footprint, y the height.
      const footprint = Math.max(...[0, 2].flatMap((k) => [Math.abs(a.min[k]! - b.min[k]!), Math.abs(a.max[k]! - b.max[k]!)]));
      const height = Math.max(Math.abs(a.min[1]! - b.min[1]!), Math.abs(a.max[1]! - b.max[1]!));
      if (footprint > FOOTPRINT_MM || height > HEIGHT_MM) moved.push(`${dir}/${id} footprint ${footprint.toFixed(0)} mm height ${height.toFixed(0)} mm`);
    }
    expect(moved).toEqual([]);
  });
});
