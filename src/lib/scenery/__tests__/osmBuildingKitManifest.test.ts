import { HOUSE_BALCONY_BASES } from '../houseBalconies';
import { FILANT_BASES } from '../balconFilant';
import { RISALIT_BASES } from '../blockRisalits';
import { DORMER_BALCONY_BASES } from '../dormerBalconies';
import { LOW_BOW_BASES } from '../lowBowFronts';
import { NARROW_IDS } from '../narrowFronts';
import { ONE_STOREY_IDS } from '../oneStoreyShops';
import { BLOCK_FACADES, BLOCK_FACADE_BASE } from '../blockFacades';
import { ARCADE_BASES } from '../houseArcades';
import { VERANDA_BASES } from '../lowVerandas';
import { MASONRY_FRONTS } from '../masonryCommercial';
import { MANSARD_TOWER_BASE } from '../mansardTowers';
import { LOFT_FRONTS } from '../commercialLofts';
import { HOUSE_TURRET_BASES } from '../houseTurrets';
import { STEPPED_BLOCK_ID, STEPPED_ID } from '../steppedGables';
import { APARTMENT_VARIANTS } from '../apartmentVariants';
import { HOUSE_PORCH_BASES as PORCH_SHUTTER_BASES } from '../housePorches';
import { SHOP_FRONTS } from '../shopFronts';
import { BLOCK_SHOP_BASES } from '../blockShops';
import { BLOCK_ORIEL_BASES } from '../blockOriels';
import { HOUSE_DORMER_BASES } from '../houseDormers';
import { STOREY_LOW_BASES } from '../storeyFit';
import { SHOP_VARIANT_BASES, SHOP_VARIANTS } from '../shopVariants';
import { COMMERCIAL_LOFT_BASES } from '../commercialLofts';
import { HOUSE_PORCH_BASES } from '../housePorches';
import { HOUSE_SHOP_BASES } from '../houseShops';
import { HOUSE_SHUTTER_BASES } from '../houseShutters';
import { INDUSTRIAL_VARIANTS } from '../industrialVariants';
import { HALF_TIMBER_BASES } from '../halfTimber';
import { DECKER_BASES } from '../tripleDeckers';
import { TURRET_BASES } from '../cornerTurrets';
import { MANSARD_GABLE_BASES } from '../mansardGables';
import { CORNICE_BASES } from '../corniceFronts';
import { NARROW_ROW_IDS } from '../narrowRows';
import { OUTBUILDING_IDS } from '../outbuildings';
import { MILL_BASE } from '../industrialMills';
import { IRONWORK_BASES, IRONWORK_ORIEL_BASES } from '../ironBalconies';
import { RUSTIC_BASES } from '../rusticBases';
import { FIRE_ESCAPE_ID } from '../fireEscapes';
import { GALLERY_PIECES } from '../courtyardGalleries';
import { describe, expect, it } from 'vitest';
import { APRON_ID } from '../townAprons';
import { ROOF_PLANTS } from '../roofClutter';
import fs from 'node:fs';
import path from 'node:path';

import { OSM_BUILDING_KIT_IDS } from '../osmBuildingKit';
import { ROOF_FORMS, ROOF_VARIANT_BASES, roofVariantId } from '../regionalRoofs';
import { ORIEL_BASES } from '../orielFronts';
import { MASONRY_COMMERCIAL_BASES } from '../masonryCommercial';
import { SETBACK_BASES } from '../blockSetbacks';
import { ROOF_GARDEN_BASES } from '../roofGardens';
import { BALCONY_BASES } from '../blockBalconies';
import { RIBBON_BASES } from '../blockRibbons';
import { CROSS_BASES } from '../houseCrossgables';
import rawManifest from '../../../../public/assets/scenery/manifest.json';
import type { SceneryManifest } from '../../utils/sceneryManifest';

// #890 FR3 D3b — the 18 kit ids enumerated in `osmBuildingKit.ts` must line up
// with the GLBs shipped under `public/assets/scenery/tier-d-osm/`. A drift
// between the catalogue and the files on disk means the renderer swap would
// look up an id nothing serves (or vice versa), so freeze the correspondence
// here rather than in review.

const ROOT = path.resolve(__dirname, '../../../..');
const KIT_DIR = path.join(ROOT, 'public', 'assets', 'scenery', 'tier-d-osm');
const manifest = rawManifest as unknown as SceneryManifest;

describe('osmBuildingKit <-> tier-d-osm/ (#890 FR3)', () => {
  it('ships a GLB for every enumerated kit id', () => {
    const files = fs
      .readdirSync(KIT_DIR)
      // `building-far`: `.far.glb` is the far box of the same id.
      // #1015: `.lod0_hq.glb` is the near-cone HQ rung (#973), same id as
      // the main rung, not its own kit entry.
      .filter((f) => f.endsWith('.glb') && !f.endsWith('.lod1.glb') && !f.endsWith('.lod0_hq.glb') && !f.endsWith('.far.glb'))
      .map((f) => f.replace(/\.glb$/, ''))
      .sort();
    // `regional-roofs` — and the roof-form variants of the commonest homes.
    const variants = [...new Set([...ROOF_VARIANT_BASES].flatMap((base) => ROOF_FORMS.map((f) => roofVariantId(base, f))))].filter((id) => !OSM_BUILDING_KIT_IDS.includes(id));
    // `oriel-fronts` — and the blocks with bay windows.
    const oriels = [...ORIEL_BASES].map((base) => `${base}-oriel`);
    const masonry = [...MASONRY_COMMERCIAL_BASES].map((base) => `${base}-masonry`);
    const setbacks = [...SETBACK_BASES].map((base) => `${base}-setback`);
    const balconies = [...BALCONY_BASES].map((base) => `${base}-balconies`);
    const ribbons = [...RIBBON_BASES].map((base) => `${base}-ribbons`);
    const crosses = [...CROSS_BASES].map((base) => `${base}-cross`);
    const houseBalconies = [...HOUSE_BALCONY_BASES].map((base) => `${base}-balconies`);
    const blockOriels = [...BLOCK_ORIEL_BASES].map((base) => `${base}-oriel`);
    const houseDormers = [...HOUSE_DORMER_BASES].map((base) => `${base}-dormers`);
    const storeyLows = [...STOREY_LOW_BASES].map((base) => `${base}-low`);
    const industrial = Object.entries(INDUSTRIAL_VARIANTS).map(([base, suffix]) => `${base}-${suffix}`);
    const shutters = [...HOUSE_SHUTTER_BASES].map((base) => `${base}-shutters`);
    const houseShops = [...HOUSE_SHOP_BASES].map((base) => `${base}-shop`);
    const porches = [...HOUSE_PORCH_BASES].map((base) => `${base}-porch`);
    const lofts = [...COMMERCIAL_LOFT_BASES].map((base) => `${base}-loft`);
    const shops = [...SHOP_VARIANT_BASES].flatMap((base) => SHOP_VARIANTS.map((v) => `${base}-${v}`));
    // `roof-clutter` — and the pieces stood on flat roofs.
    expect(files).toEqual([...OSM_BUILDING_KIT_IDS, ...variants, ...oriels, ...masonry, ...setbacks, ...balconies, ...ribbons, ...crosses, ...houseBalconies, ...blockOriels, ...houseDormers, ...storeyLows, ...shops, ...lofts, ...porches, ...houseShops, ...shutters, ...industrial, ...[...HALF_TIMBER_BASES].map((b) => `${b}-timber`), ...[...DECKER_BASES].map((b) => `${b}-decker`), ...[...TURRET_BASES].map((b) => `${b}-turret`), ...[...MANSARD_GABLE_BASES].map((b) => `${b}-gable`), ...[...RISALIT_BASES].map((b) => `${b}-risalit`), ...[...CORNICE_BASES].map((b) => `${b}-cornice`), ...NARROW_ROW_IDS, ...OUTBUILDING_IDS, `${MILL_BASE}-mill`, ...[...IRONWORK_BASES, ...IRONWORK_ORIEL_BASES].map((b) => `${b}-ironwork`), ...[...RUSTIC_BASES].map((b) => `${b}-rustic`), ...[...ROOF_GARDEN_BASES].map((b) => `${b}-garden`), ...[...FILANT_BASES].map((b) => `${b}-filant`), ...[...DORMER_BALCONY_BASES].map((b) => `${b}-dormers-balconies`), ...[...LOW_BOW_BASES].map((b) => `${b}-oriel`), ...[...PORCH_SHUTTER_BASES].map((b) => `${b}-porch-shutters`), ...SHOP_FRONTS.map((f) => `d-osm-commercial-small-${f}`), ...[...BLOCK_SHOP_BASES].map((b) => `${b}-shop`), ...NARROW_IDS, ...ONE_STOREY_IDS, ...BLOCK_FACADES.map((f) => `${BLOCK_FACADE_BASE}-${f}`), ...[...ARCADE_BASES].map((b) => `${b}-arcade`), ...[...VERANDA_BASES].map((b) => `${b}-veranda`), ...MASONRY_FRONTS, `${MANSARD_TOWER_BASE}-tower`, ...LOFT_FRONTS, ...[...HOUSE_TURRET_BASES].map((b) => `${b}-turret`), STEPPED_ID, STEPPED_BLOCK_ID, ...Object.values(APARTMENT_VARIANTS).flat(), ...ROOF_PLANTS, FIRE_ESCAPE_ID, GALLERY_PIECES.medium.id, GALLERY_PIECES.large.id, APRON_ID].sort());
  });

  it('lists every kit id in the scenery manifest, under tier-d-osm/', () => {
    for (const id of OSM_BUILDING_KIT_IDS) {
      const entry = manifest.models[id];
      expect(entry, id).toBeDefined();
      expect(entry!.path).toBe(`assets/scenery/tier-d-osm/${id}.glb`);
    }
  });
});
