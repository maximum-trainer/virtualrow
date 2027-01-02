import { describe, it, expect } from 'vitest';
import { BACKDROP_STRIP_IDS } from '../lib/renderer/plan/sceneryDrawDistance';
import fs from 'node:fs';
import path from 'node:path';

import rawManifest from '../../public/assets/scenery/manifest.json';
import type { SceneryManifest, SceneryManifestEntry } from '../lib/utils/sceneryManifest';
import { CLIFF_ROCK_MODELS } from '../lib/scenery/cliffs';
import { HERO_HQ_IDS } from '../lib/scenery/heroHqIds';

// #890 NFR3/AC7, AC11 and #891 AC2-AC4: the kit's shape, size caps and licences
// are enforced here rather than by review, so a regenerate or a dropped-in
// third-party model cannot quietly break them.

const ROOT = path.resolve(__dirname, '../..');
const PUBLIC = path.join(ROOT, 'public');
const manifest = rawManifest as unknown as SceneryManifest;

/** #890 D5-a, the HD rower cap (#672 D4-a). */
const LOD0_CAP_BYTES = 450 * 1024;
const LOD1_CAP_BYTES = 150 * 1024;
/**
 * #973 D4-b set the HQ near-rung at 1,200 KB. #1015 moved `--detail high`
 * into the HQ rung (drawn on extra-high inside 40 m) and raised the cap to
 * fit it: f45-treeline-strip binds at 2,216 KB.
 */
const LOD0_HQ_CAP_BYTES = 2400 * 1024;

/**
 * Every GLB the app serves, wherever it lives: the flag-gated kit variants
 * under `backdrop/`, the building sets under `buildings/` and the card trees
 * under `flora/` need a licence row and drawable geometry as much as the kit.
 */
const GLB_ROOTS = ['assets'];
/** What `manifest.json` lists: the kit itself. */
const KIT_ROOTS = ['assets/scenery', 'assets/boat'];

const glbsOnDisk = (roots: readonly string[] = GLB_ROOTS): string[] =>
  roots.flatMap((dir) =>
    fs
      .readdirSync(path.join(PUBLIC, dir), { recursive: true })
      .map((entry) => path.join(dir, entry.toString()).split(path.sep).join('/'))
      .filter((entry) => entry.endsWith('.glb')),
  ).sort();

const entries = Object.entries(manifest.models);
const scenery = entries.filter(([, m]) => m.path.startsWith('assets/scenery/'));

const isCount = (n: unknown): boolean => Number.isInteger(n) && (n as number) > 0;

const shapeProblems = (id: string, m: SceneryManifestEntry): string[] => {
  const problems: string[] = [];
  if (!/^assets\/(scenery|boat)\/[a-z0-9/-]+\.glb$/.test(m.path)) problems.push(`${id}: path ${m.path}`);
  if (path.posix.basename(m.path, '.glb') !== id) problems.push(`${id}: id is not the file name`);
  if (!isCount(m.bytes)) problems.push(`${id}: bytes`);
  if (!isCount(m.triangles)) problems.push(`${id}: triangles`);
  if (typeof m.compressed !== 'boolean') problems.push(`${id}: compressed`);
  if (m.lod1) {
    if (m.lod1.path !== m.path.replace(/\.glb$/, '.lod1.glb')) problems.push(`${id}: lod1 path`);
    if (!isCount(m.lod1.bytes) || !isCount(m.lod1.triangles)) problems.push(`${id}: lod1 counts`);
  }
  if (m.lod0_hq) {
    if (m.lod0_hq.path !== m.path.replace(/\.glb$/, '.lod0_hq.glb')) problems.push(`${id}: lod0_hq path`);
    if (!isCount(m.lod0_hq.bytes) || !isCount(m.lod0_hq.triangles)) problems.push(`${id}: lod0_hq counts`);
    // #973 FR3 — triangle ordering lod1 ≤ lod0 ≤ lod0_hq.
    if (m.lod0_hq.triangles < m.triangles) problems.push(`${id}: lod0_hq triangles < lod0`);
    if (m.lod1 && m.lod1.triangles > m.triangles) problems.push(`${id}: lod1 triangles > lod0`);
  }
  if (m.far) {
    // #1184 FR1 — the far tree rung: beside its model, a crown of at most 24 triangles plus a trunk.
    if (m.far.path !== m.path.replace(/\.glb$/, '.far.glb')) problems.push(`${id}: far path`);
    if (!isCount(m.far.bytes) || !isCount(m.far.triangles)) problems.push(`${id}: far counts`);
    // `treeline-far` — a treeline strip's is a row of such crowns, one per 8 m of its 100 m.
    // `building-far` — an OSM building's is a few blocks, 40 triangles in all; a church's, its tower a block of its own, 60.
    const farCap = BACKDROP_STRIP_IDS.has(id) ? 400 : id.startsWith('d-osm-church') ? 60 : id.startsWith('d-osm-') ? 40 : 32;
    if (m.far.triangles > farCap) problems.push(`${id}: far rung has ${m.far.triangles} triangles (cap ${farCap})`);
    if (m.far.triangles > (m.lod1?.triangles ?? m.triangles)) problems.push(`${id}: far triangles > lod1`);
  }
  return problems;
};

describe('scenery manifest shape (#891 AC4)', () => {
  it('gives every entry a well-formed path, id, size and triangle count', () => {
    expect(entries.flatMap(([id, m]) => shapeProblems(id, m))).toEqual([]);
  });

  it('totals the LOD0 bytes of every model', () => {
    expect(manifest.totalBytes).toBe(entries.reduce((sum, [, m]) => sum + m.bytes, 0));
  });

  it('lists exactly the GLBs on disk, at their size on disk', () => {
    const listed = entries
      .flatMap(([, m]) => [m.path, ...(m.lod1 ? [m.lod1.path] : []), ...(m.lod0_hq ? [m.lod0_hq.path] : []), ...(m.far ? [m.far.path] : [])])
      .sort();
    expect(listed).toEqual(glbsOnDisk(KIT_ROOTS));
    for (const [id, m] of entries) {
      expect(fs.statSync(path.join(PUBLIC, m.path)).size, id).toBe(m.bytes);
    }
  });
});

describe('scenery size caps (#890 NFR3 / AC7, #891 AC2)', () => {
  it('keeps every scenery LOD0 within 450 KB', () => {
    const over = scenery.filter(([, m]) => m.bytes > LOD0_CAP_BYTES).map(([id, m]) => `${id} ${m.bytes}`);
    expect(over).toEqual([]);
  });

  it('keeps every scenery LOD1 within 150 KB', () => {
    const over = scenery
      .filter(([, m]) => m.lod1 && m.lod1.bytes > LOD1_CAP_BYTES)
      .map(([id, m]) => `${id} ${m.lod1?.bytes}`);
    expect(over).toEqual([]);
  });

  // #973 FR3 / AC1 — HQ sits above today's LOD0 but inside the near-cone budget.
  it('keeps every scenery HQ rung within 2,400 KB', () => {
    const over = scenery
      .filter(([, m]) => m.lod0_hq && m.lod0_hq.bytes > LOD0_HQ_CAP_BYTES)
      .map(([id, m]) => `${id} ${m.lod0_hq?.bytes}`);
    expect(over).toEqual([]);
  });
});

describe('scenery HQ hero subset (#973 D11-a / FR6)', () => {
  // The hero list enumerates models the engine will draw from HQ geometry
  // inside 40 m on high/extra-high. Each must exist in the kit so the
  // Phase 2 authoring run has a concrete target; the HQ GLB itself may
  // arrive later, but the LOD0 it lives beside cannot be missing.
  it('names only ids that ship a LOD0 in the kit', () => {
    const unknown = HERO_HQ_IDS.filter((id) => !(id in manifest.models));
    expect(unknown, 'hero ids that have no LOD0 on disk').toEqual([]);
  });
});

/** Backticked `public/...` paths in the table rows of LICENSES.md. */
const licensedPaths = (markdown: string): { path: string; thirdParty: boolean }[] => {
  const thirdPartyAt = markdown.indexOf('## Third party');
  const rows: { path: string; thirdParty: boolean }[] = [];
  for (const match of markdown.matchAll(/^\|\s*`(public\/[^`]+)`/gm)) {
    rows.push({ path: match[1]!, thirdParty: thirdPartyAt >= 0 && (match.index ?? 0) > thirdPartyAt });
  }
  return rows;
};

describe('asset licences (#890 AC11, #891 AC3)', () => {
  const rows = licensedPaths(fs.readFileSync(path.join(ROOT, 'LICENSES.md'), 'utf8'));

  it('reads own-work and third-party rows from the file', () => {
    expect(rows.filter((r) => !r.thirdParty).length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.thirdParty).length).toBeGreaterThan(0);
  });

  it('covers every shipped GLB with a licence row', () => {
    const uncovered = glbsOnDisk().filter((glb) => !rows.some((r) => `public/${glb}`.startsWith(r.path)));
    expect(uncovered).toEqual([]);
  });

  it('names only paths that exist', () => {
    expect(rows.filter((r) => !fs.existsSync(path.join(ROOT, r.path))).map((r) => r.path)).toEqual([]);
  });

  it('parses a third-party row only from below its heading', () => {
    const sample = '| `public/a/` | x |\n## Third party\n| `public/b/` | y |\n';
    expect(licensedPaths(sample)).toEqual([
      { path: 'public/a/', thirdParty: false },
      { path: 'public/b/', thirdParty: true },
    ]);
  });
});

/** The JSON chunk of a GLB: what a primitive carries is listed there even when the buffers are meshopt-compressed. */
const glbJson = (file: string): { meshes?: { primitives: { attributes: Record<string, number>; indices?: number }[] }[]; accessors?: { count: number }[] } => {
  const bytes = fs.readFileSync(path.join(PUBLIC, file));
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString('utf8'));
};

describe('scenery geometry the engine can draw (#449 FR5, AC9)', () => {
  it('gives every primitive of every shipped GLB indices, a position and a normal', () => {
    // The mesh decoder refuses a primitive without them, so a model missing
    // one fails to load on the ride rather than here.
    const missing = glbsOnDisk().filter((file) =>
      (glbJson(file).meshes ?? []).some((mesh) =>
        mesh.primitives.some(
          (primitive) =>
            primitive.indices === undefined || !('POSITION' in primitive.attributes) || !('NORMAL' in primitive.attributes),
        ),
      ),
    );
    expect(missing).toEqual([]);
  });
});

/**
 * The HQ near-rung of the rowing furniture, boathouses and the two generic
 * bridges carries authored detail (planks, balusters, glazing bars, braces)
 * that LOD0 does not. A regenerate that drops `--lod hq`, or loses the
 * `_hq_*` detail in `build_scenery.py`, falls back to the LOD0 box at a finer
 * tessellation, which these floors catch.
 */
const HQ_DETAIL_FLOORS: Record<string, number> = {
  'a03-pontoon-floating-dock': 4000,
  'a04-launch-dock-fixed': 3000,
  'a05-stakeboat-platform': 1700,
  'a06-finish-tower': 1400,
  'a07-distance-marker-post': 450,
  'a09-gazebo-hexagonal': 7500,
  'a11-bank-railing': 4500,
  'b01-boathouse-new-england': 4200,
  'b02-boathouse-uk-victorian': 5000,
  'b03-clubhouse-modern': 1100,
  'c01-bridge-arch-masonry': 5000,
  'c02-bridge-road-concrete': 3100,
};

describe('HQ near-rung detail', () => {
  it('keeps the authored detail on the models a rower passes closest', () => {
    const thin = Object.entries(HQ_DETAIL_FLOORS)
      .map(([id, floor]) => ({ id, floor, triangles: manifest.models[id]?.lod0_hq?.triangles ?? 0 }))
      .filter(({ floor, triangles }) => triangles < floor);
    expect(thin).toEqual([]);
  });

  it('joins the faces of a detailed HQ model into one primitive per material', () => {
    // CadQuery writes a primitive per face; unjoined, a detailed model spends
    // more bytes on accessors than on geometry.
    const fragmented = Object.keys(HQ_DETAIL_FLOORS)
      .map((id) => manifest.models[id]?.lod0_hq?.path)
      .filter((file): file is string => !!file)
      .map((file) => ({
        file,
        primitives: (glbJson(file).meshes ?? []).reduce((sum, mesh) => sum + mesh.primitives.length, 0),
      }))
      .filter(({ primitives }) => primitives > 16);
    expect(fragmented).toEqual([]);
  });
});

// `terrain-cliffs` — worn stone, not folded card: neighbouring faces share
// their corners, so the light runs over them, and only real edges are creased.
describe('the cliffs\' rock is shaded smooth', () => {
  it.each([...CLIFF_ROCK_MODELS])('%s, on every rung', (id) => {
    const model = manifest.models[id]!;
    for (const file of [model.path, model.lod0_hq!.path, model.lod1!.path]) {
      const { meshes = [], accessors = [] } = glbJson(file);
      const parts = meshes.flatMap((mesh) => mesh.primitives);
      const count = (of: (part: (typeof parts)[number]) => number | undefined): number => parts.reduce((sum, part) => sum + accessors[of(part)!]!.count, 0);
      // Three corners a triangle would be flat all over.
      expect(count((part) => part.attributes['POSITION']) / (count((part) => part.indices) / 3), file).toBeLessThan(2.2);
    }
  });
});
