/**
 * `regional-roofs` (docs/graphics-roadmap.md) — the two commonest OSM-kit
 * homes (`d-osm-house-small`, `d-osm-residential-small`) under their
 * region's roof forms.
 *
 * The kit had one shape per size, so every small home in the world stood
 * under the same 45-degree gable. The generator now builds four more roofs
 * on the same walls (`HOME_ROOF_VARIANTS`, scripts/scenery_kit/tier_d_osm.py):
 * a hip, a low hip with wide eaves, a steep gable with dormers, a
 * gambrel, and a hip with a front veranda. Each climate weights them, and a building picks by its id hash;
 * an OSM `roof:shape` wins where it names one of them. Pure.
 */
import { hashBuildingId } from './buildingPalette';
import { terraceId } from './osmTerraces';
import type { TreeClimate } from './treeClimate';

export const ROOF_FORMS = ['gable', 'hip', 'low', 'steep', 'gambrel', 'veranda'] as const;
export type RoofForm = (typeof ROOF_FORMS)[number];

const HOME_VARIANTS: Readonly<Partial<Record<RoofForm, string>>> = { hip: 'hip', low: 'low', steep: 'steep', gambrel: 'gambrel', veranda: 'veranda' };
/**
 * Each kit model with roof variants: the suffix of its variant for each
 * form the region picks; a form it has no variant for is the base model.
 * The three-storey block has its own: a flat roof terrace where homes are
 * low, a mansard where they are steep or barn-roofed, a gable; its base is
 * a hip.
 */
const VARIANTS: Readonly<Record<string, Readonly<Partial<Record<RoofForm, string>>>>> = {
  'd-osm-house-small': HOME_VARIANTS,
  'd-osm-residential-small': HOME_VARIANTS,
  'd-osm-residential-medium': { gable: 'gable', low: 'flat', steep: 'mansard', gambrel: 'mansard' },
};

/** The kit models that have roof variants. */
export const ROOF_VARIANT_BASES: ReadonlySet<string> = new Set(Object.keys(VARIANTS));
/** The homes whose terrace rows have them too. */
const ROW_VARIANT_BASES: ReadonlySet<string> = new Set(['d-osm-house-small', 'd-osm-residential-small']);

type Weights = Readonly<Partial<Record<RoofForm, number>>>;

/** Each climate's roof forms, by weight. */
export const REGIONAL_ROOF_WEIGHTS: Readonly<Record<TreeClimate, Weights>> = {
  oceanic: { gable: 5, hip: 2, steep: 1, gambrel: 1 },
  continental: { steep: 4, gable: 3, hip: 2 },
  boreal: { gable: 4, steep: 3, gambrel: 1 },
  mediterranean: { low: 6, hip: 2 },
  'na-east': { gable: 4, gambrel: 2, hip: 2, steep: 1 },
  'na-south': { hip: 4, gable: 3, veranda: 3, low: 1 },
  'na-west': { low: 4, hip: 3, gable: 1 },
  'na-pacific': { gable: 4, hip: 2, steep: 1 },
  tropical: { low: 4, hip: 3, veranda: 3 },
  australia: { hip: 5, veranda: 4, gable: 1, low: 1 },
  'east-asia': { hip: 4, low: 3 },
  'southern-africa': { hip: 3, low: 2, veranda: 2, gable: 1 },
  arid: { low: 5, hip: 1 },
  'south-america': { low: 4, hip: 3 },
  other: { gable: 3, hip: 2, steep: 1, low: 1, gambrel: 1 },
};

/** OSM `roof:shape` values that name one of the forms. */
const ROOF_SHAPE_FORM: Readonly<Record<string, RoofForm>> = {
  gabled: 'gable',
  hipped: 'hip',
  half_hipped: 'hip',
  pyramidal: 'hip',
  gambrel: 'gambrel',
  mansard: 'gambrel',
};

/** The roof form a home wears: its `roof:shape` tag's, else its region's pick by id. */
export const roofFormFor = (climate: TreeClimate, id: number, roofShape?: string, maxForms = Infinity): RoofForm => {
  const weights = REGIONAL_ROOF_WEIGHTS[climate];
  // A tier's cap: only the climate's `maxForms` most-weighted forms (each
  // form is more models to draw), in their weights; a tagged roof outside
  // them takes the hashed pick. Uncapped, a tagged roof is always kept.
  const kept = new Set(
    ROOF_FORMS.map((f) => [f, weights[f] ?? 0] as const)
      .filter(([, w]) => w > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, Math.max(1, maxForms))
      .map(([f]) => f),
  );
  const tagged = roofShape ? ROOF_SHAPE_FORM[roofShape.toLowerCase()] : undefined;
  if (tagged && (maxForms === Infinity || kept.has(tagged))) return tagged;
  const entries = ROOF_FORMS.map((f) => [f, weights[f] ?? 0] as const).filter(([f, w]) => w > 0 && kept.has(f));
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let x = ((hashBuildingId(id ^ 0x68e31da4) % 10007) / 10007) * total;
  for (const [f, w] of entries) {
    x -= w;
    if (x < 0) return f;
  }
  return entries[entries.length - 1]![0];
};

/** The kit model a home of `assetId` draws with under `form`. */
export const roofVariantId = (assetId: string, form: RoofForm): string => {
  const suffix = VARIANTS[assetId]?.[form];
  return suffix ? `${assetId}-${suffix}` : assetId;
};

/**
 * The kit model for `count` of a home in a row, `rows` rows deep, under
 * `form`: a row of one of the homes with variants takes one roof down its
 * length (`terrace` in scripts/scenery_kit/tier_d_osm.py, `-x2-d2-hip`).
 */
export const roofedTerraceId = (kit: string, count: number, rows: number, form: RoofForm): string => {
  if (count * rows === 1) return roofVariantId(kit, form);
  const row = terraceId(kit, count, rows);
  // A row has no veranda (one porch down a terrace is not a row of homes): it takes the hip.
  const rowForm = form === 'veranda' ? 'hip' : form;
  return ROW_VARIANT_BASES.has(kit) && rowForm !== 'gable' ? `${row}-${rowForm}` : row;
};
