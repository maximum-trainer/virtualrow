import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, getBounds, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { BUILDING_FAR_PATHS } from '../lib/scenery/buildingFarPaths.generated';
import { sceneryAssetDirFor } from '../lib/renderer/engine/sceneryFolder';
import { terraceOf } from '../lib/scenery/osmTerraces';
import { loaderDistanceRules } from '../lib/renderer/engine/assetStreaming';

/**
 * `building-far` — every OSM kit building and every terrace row, in every
 * folder that ships it, has a far rung (`scripts/build-scenery-far.mjs
 * --buildings`): a handful of boxes with roofs, at most 40 triangles (a
 * church, whose tower stays a box of its own, at most 60), standing on LOD0's
 * footprint to within 0.5 m and reaching its height to within 1 m. A model
 * with no far rung draws its full mesh out to the horizon.
 */

const ROOT = path.resolve(__dirname, '..', '..');
const DIRS = ['scenery/tier-d-osm', 'buildings/facades', 'buildings/terraces'];
/** The kit is authored in millimetres. */
const MM = 1000;

const mainRungs = DIRS.flatMap((dir) =>
  fs
    .readdirSync(path.join(ROOT, 'public', 'assets', dir))
    .filter((f) => /^d-osm-.*\.glb$/.test(f) && !/\.(lod1|lod0_hq|far|far-[a-z]+)\.glb$/.test(f))
    .map((f) => ({ dir, id: f.replace(/\.glb$/, '') })),
);

const triangleCount = (doc: Document): number =>
  doc
    .getRoot()
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .reduce((n, p) => n + Math.floor((p.getIndices()?.getCount() ?? p.getAttribute('POSITION')?.getCount() ?? 0) / 3), 0);

describe('building-far: a far rung for every OSM kit building and row', () => {
  it('finds the kit in all three folders', () => {
    for (const dir of DIRS) expect(mainRungs.some((r) => r.dir === dir), dir).toBe(true);
  });

  it('gives each one a far rung, listed for the streamer', () => {
    const missing = mainRungs.filter(({ dir, id }) => !fs.existsSync(path.join(ROOT, 'public', 'assets', dir, `${id}.far.glb`)));
    expect(missing.map(({ dir, id }) => `${dir}/${id}`)).toEqual([]);
    const unlisted = mainRungs.filter(({ dir, id }) => !BUILDING_FAR_PATHS.has(`${dir}/${id}`));
    expect(unlisted.map(({ dir, id }) => `${dir}/${id}`)).toEqual([]);
  });

  // The streamer keys a far rung by `<folder>/<id>` (`ownFarWanted`); a row's
  // manifest entry is its kit building's, but its folder, and so its far rung, is its own.
  it('asks for a row\'s own far rung, in the terraces folder', () => {
    const rows = mainRungs.filter((r) => r.dir === 'buildings/terraces');
    expect(rows.length).toBeGreaterThan(0);
    for (const { id } of rows) {
      expect(terraceOf(id), id).toBeTruthy();
      expect(sceneryAssetDirFor(id, false, new Set()), id).toBe('buildings/terraces');
      expect(BUILDING_FAR_PATHS.has(`buildings/terraces/${id}`), id).toBe(true);
    }
    // The tree far band (`hasFar`, which reads the kit building's manifest
    // entry) never takes a building, so no row asks for a file it lacks.
    const rules = loaderDistanceRules(true, { meshMetres: 400, farMetres: 3000, farStartMetres: 340 });
    for (const { id } of mainRungs) expect(rules.farBand(id), id).toBeNull();
  });

  it('keeps each far rung small and on its building\'s footprint and height', { timeout: 300_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const bad: string[] = [];
    for (const { dir, id } of mainRungs) {
      const farFile = path.join(ROOT, 'public', 'assets', dir, `${id}.far.glb`);
      if (!fs.existsSync(farFile)) {
        bad.push(`${dir}/${id}: none`);
        continue;
      }
      const lod0 = await io.read(path.join(ROOT, 'public', 'assets', dir, `${id}.glb`));
      const far = await io.read(farFile);
      const church = /church/.test(id);
      const tris = triangleCount(far);
      if (tris > (church ? 60 : 40)) bad.push(`${dir}/${id}: ${tris} triangles`);
      const a = getBounds(lod0.getRoot().listScenes()[0]!);
      const b = getBounds(far.getRoot().listScenes()[0]!);
      for (const axis of [0, 2]) {
        const off = Math.max(Math.abs(a.min[axis]! - b.min[axis]!), Math.abs(a.max[axis]! - b.max[axis]!)) / MM;
        if (off > 0.5) bad.push(`${dir}/${id}: footprint ${'xyz'[axis]} off by ${off.toFixed(2)} m`);
      }
      const dh = Math.abs(a.max[1]! - a.min[1]! - (b.max[1]! - b.min[1]!)) / MM;
      if (dh > 1) bad.push(`${dir}/${id}: height off by ${dh.toFixed(2)} m`);
      // A church keeps its tower as a box of its own.
      if (church && far.getRoot().listMaterials().filter((m) => m.getName().startsWith('wall:far-')).length < 2) {
        bad.push(`${dir}/${id}: one box, no tower`);
      }
    }
    expect(bad).toEqual([]);
  });
});
