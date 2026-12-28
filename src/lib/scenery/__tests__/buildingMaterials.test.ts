import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILDING_MATERIAL_SIZE,
  BUILDING_MATERIAL_SLICES,
  FACADE_BIT,
  MATERIAL_SOURCES,
  ROOF_BIT,
  buildingMaterialBytes,
  buildingMaterialFor,
  buildingMaterialUrls,
  materialAtlasUv,
  packBuildingLook,
} from '../buildingMaterials';
import { buildingIdFor, buildingPaletteFor } from '../buildingPalette';

const ROOT = join(__dirname, '../../../..');

describe('building materials (#846 FR1, FR2, FR7)', () => {
  it('has one slice per profile, each two facades and two roofs', () => {
    expect(BUILDING_MATERIAL_SLICES).toHaveLength(4);
    for (const s of BUILDING_MATERIAL_SLICES) {
      expect(s.facades).toHaveLength(2);
      expect(s.roofs).toHaveLength(2);
    }
  });

  it('carries the six facade materials and three roofs of the realism pass (FR7)', () => {
    const facades = new Set(BUILDING_MATERIAL_SLICES.flatMap((s) => s.facades));
    const roofs = new Set(BUILDING_MATERIAL_SLICES.flatMap((s) => s.roofs));
    for (const f of ['brick', 'stone', 'render', 'timber', 'concrete', 'glass-office'] as const) expect(facades.has(f)).toBe(true);
    for (const r of ['tile', 'slate', 'flat-membrane'] as const) expect(roofs.has(r)).toBe(true);
    for (const m of [...facades, ...roofs]) expect(MATERIAL_SOURCES[m]).toMatch(/^[a-z0-9_]+$/);
  });

  it('is at least 512 texels a slice and within the 2 MB budget at BC7 (FR1, NFR2)', () => {
    expect(BUILDING_MATERIAL_SIZE).toBeGreaterThanOrEqual(512);
    expect(buildingMaterialBytes()).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it('ships every slice as KTX2 and PNG, both maps (FR1)', () => {
    for (let i = 0; i < BUILDING_MATERIAL_SLICES.length; i += 1) {
      const { albedo, normal } = buildingMaterialUrls(i);
      for (const base of [albedo, normal]) {
        const rel = base.slice(base.indexOf('assets/'));
        for (const ext of ['.ktx2', '.png']) expect(existsSync(join(ROOT, 'public', rel + ext))).toBe(true);
      }
    }
  });

  it('records where every tile came from, CC0 (LICENSES.md)', () => {
    const sources = JSON.parse(readFileSync(join(ROOT, 'public/assets/buildings/sources.json'), 'utf-8'));
    expect(sources.licence).toBe('CC0 1.0');
    expect(sources.tiles).toHaveLength(16);
    const licences = readFileSync(join(ROOT, 'LICENSES.md'), 'utf-8');
    expect(licences).toContain('public/assets/buildings/');
  });
});

describe('buildingMaterialFor (#846 FR8)', () => {
  it('picks a facade and a roof per building, deterministically, using both tiles across a street', () => {
    const street = Array.from({ length: 20 }, (_, i) => buildingMaterialFor(buildingIdFor({ x: 30, z: -18 * i })));
    expect(new Set(street.map((m) => m.facade)).size).toBe(2);
    expect(new Set(street.map((m) => m.roof)).size).toBe(2);
    expect(buildingMaterialFor(42)).toEqual(buildingMaterialFor(42));
  });

  it('shows at least four distinct materials on a 20-building street (AC-R2)', () => {
    const street = Array.from({ length: 20 }, (_, i) => buildingIdFor({ x: -30, z: -18 * i }));
    const looks = new Set(
      street.map((id) => {
        const slot = buildingPaletteFor(id, 'residential');
        const m = buildingMaterialFor(id);
        return `${slot}:${BUILDING_MATERIAL_SLICES[0]!.facades[m.facade]}:${BUILDING_MATERIAL_SLICES[0]!.roofs[m.roof]}`;
      }),
    );
    expect(looks.size).toBeGreaterThanOrEqual(4);
  });

  it('packs the palette slot with the facade and roof bits above it', () => {
    const id = 1234;
    const packed = packBuildingLook(7, id);
    const m = buildingMaterialFor(id);
    expect(packed & 0xff).toBe(7);
    expect(Boolean(packed & FACADE_BIT)).toBe(m.facade === 1);
    expect(Boolean(packed & ROOF_BIT)).toBe(m.roof === 1);
  });
});

describe('materialAtlasUv (#846 FR1)', () => {
  it('puts facades on the left half, roofs on the right, tile 0 on top, and wraps', () => {
    expect(materialAtlasUv(false, 0, 0.25, 0.5)).toEqual([0.125, 0.25]);
    expect(materialAtlasUv(true, 1, 0.25, 0.5)).toEqual([0.625, 0.75]);
    const [u, v] = materialAtlasUv(false, 1, 3.5, -0.25);
    expect(u).toBeCloseTo(0.25, 9);
    expect(v).toBeCloseTo(0.875, 9);
  });
});

describe('kit material atlas (#1194 FR5)', () => {
  it('gives every material its own tile of the 4×4 atlas', async () => {
    const { MATERIAL_ATLAS_TILE } = await import('../buildingMaterials');
    const tiles = Object.values(MATERIAL_ATLAS_TILE);
    expect(new Set(tiles).size).toBe(tiles.length);
    for (const t of tiles) {
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(16);
    }
    // Slice 0 (residential) top-left facade is brick; its top-right roof is tile.
    expect(MATERIAL_ATLAS_TILE.brick).toBe(0);
    expect(MATERIAL_ATLAS_TILE.tile).toBe(1);
    // Slice 1 (commercial) sits in the top-right quadrant: stone at column 2.
    expect(MATERIAL_ATLAS_TILE.stone).toBe(2);
  });

  it('clads a building in its tagged material, else one of its profile\'s by id', async () => {
    const { kitMaterialFor } = await import('../buildingMaterials');
    expect(kitMaterialFor({ profile: 'house', id: 1, material: 'Brick', roofMaterial: 'slate' })).toEqual({ facade: 'brick', roof: 'slate' });
    expect(kitMaterialFor({ profile: 'commercial', id: 1, material: 'glass', roofShape: 'flat' })).toEqual({ facade: 'glass-office', roof: 'flat-membrane' });
    expect(kitMaterialFor({ profile: 'church', id: 7 }).roof).toBe('slate');
    const looks = new Set(Array.from({ length: 40 }, (_, id) => kitMaterialFor({ profile: 'house', id }).facade));
    expect(looks.size).toBeGreaterThan(1);
    expect(kitMaterialFor({ profile: 'house', id: 5 })).toEqual(kitMaterialFor({ profile: 'house', id: 5 }));
  });

  it('packs facade and roof tiles into the paint lane the shader unpacks', async () => {
    const { packKitMaterial, MATERIAL_ATLAS_TILE, KIT_MATERIAL_WGSL } = await import('../buildingMaterials');
    const code = packKitMaterial({ facade: 'stone', roof: 'slate' });
    expect((code % 32) - 1).toBe(MATERIAL_ATLAS_TILE.stone);
    expect(Math.floor(code / 32) - 1).toBe(MATERIAL_ATLAS_TILE.slate);
    expect(Math.floor(packKitMaterial({ facade: 'concrete', roof: null }) / 32)).toBe(0);
    expect(KIT_MATERIAL_WGSL).toContain('fn kitAtlasUv');
  });
});

// `kit-textured` — the authored kit buildings (boathouses, quays, the
// regional tier-d set, masonry landmarks) wear the material atlas too,
// each in the material its recipe paints it as.
describe('kit-textured: the authored kit buildings', () => {
  it('clads each listed building, and only with the flag; the bridges always', async () => {
    const { kitModelMaterial, KIT_MODEL_MATERIAL } = await import('../buildingMaterials');
    expect(kitModelMaterial('d-gb-01-terrace-brick', true)).toEqual({ facade: 'brick', roof: 'slate' });
    expect(kitModelMaterial('b05-quay-wall-stone', true)).toEqual({ facade: 'stone', roof: null });
    expect(kitModelMaterial('d-gb-01-terrace-brick', false)).toBeNull();
    expect(kitModelMaterial('c01-bridge-arch-masonry', false)).toEqual({ facade: 'stone', roof: null });
    expect(kitModelMaterial('c03-bridge-truss-steel', true)).toBeNull();
    expect(kitModelMaterial('e04-english-oak', true)).toBeNull();
    // Every listed id is a model the kit ships.
    const { readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const shipped = new Set(['a', 'b', 'c', 'd', 'g'].flatMap((t) => readdirSync(join(process.cwd(), 'public/assets/scenery', `tier-${t}`)).map((f) => f.replace(/\..*$/, ''))));
    for (const id of Object.keys(KIT_MODEL_MATERIAL)) expect(shipped, id).toContain(id);
  });
});
