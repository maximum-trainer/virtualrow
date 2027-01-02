/**
 * `town-aprons` (docs/graphics-roadmap.md) — the paving round a town
 * building.
 *
 * A shop row or a city block stood straight on the lawn, grass up to the
 * shopfront, which read as a model set on a board. In a town the ground at
 * a building's foot is paved: a pavement in front, a yard behind. Here a
 * town building (commercial, apartments, a residential block; not a house
 * with a garden, a works or a church) stands on the kit's apron slab,
 * stretched to its footprint plus `APRON_MARGIN_M`, one per footprint (a
 * repeated row shares one). Touching neighbours' aprons would share a
 * plane, so each sits a hash-picked centimetre or few higher. Pure.
 */
import { hashBuildingId } from './buildingPalette';

export const APRON_ID = 'd-osm-apron';
/** The apron model's half size (m) as authored. */
export const APRON_HALF_M = 5;
/** Paving beyond the walls on every side (m). */
export const APRON_MARGIN_M = 2;

const TOWN_PREFIXES = ['d-osm-commercial-', 'd-osm-apartments-', 'd-osm-residential-medium', 'd-osm-residential-large'];

/** Whether the kit building `assetId` stands on paving. */
export const takesApron = (assetId: string): boolean => TOWN_PREFIXES.some((p) => assetId.startsWith(p));

/** The apron's lift (m) above the building's footing for the building `id`: 2–6 cm in 1 cm steps. */
export const apronLift = (id: number): number => 0.02 + (hashBuildingId(id ^ 0x3c6ef372) % 5) * 0.01;

/**
 * `wide-aprons` — at 2 m the paving was a thin grey hem with lawn between
 * every two blocks. At 4.5 m the aprons of a street's neighbours meet, so the
 * ground between town buildings reads as pavement and yard.
 */
export const WIDE_APRON_MARGIN_M = 4.5;

/** The apron's XZ stretch for a footprint `halfAlong` by `halfAcross` metres. */
export const apronScale = (halfAlong: number, halfAcross: number, margin = APRON_MARGIN_M): [number, number] => [
  (halfAlong + margin) / APRON_HALF_M,
  (halfAcross + margin) / APRON_HALF_M,
];

/**
 * `lone-aprons` — the apron is a town's paving, but it followed the model
 * alone: a lone two-storey house in an open field stood on a paved square
 * in the lawn. An apron is kept only where another building stands within
 * `NEIGHBOUR_GAP_M` of its own, wall to wall (footprint radii apart).
 */
export const NEIGHBOUR_GAP_M = 12;

/** A building's centre and footprint radius (m). */
export interface Reach {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

/**
 * Whether each of `owners` (an apron's building) has another of `buildings`
 * within `gap` of it, wall to wall. A building at the owner's own centre is
 * the owner itself and does not count. A grid of `cell` metres keeps it near
 * linear.
 */
export const hasNeighbour = (owners: readonly Reach[], buildings: readonly Reach[], gap = NEIGHBOUR_GAP_M): boolean[] => {
  const maxR = buildings.reduce((m, b) => Math.max(m, b.r), 0);
  const cell = Math.max(1, gap + 2 * maxR);
  const grid = new Map<string, Reach[]>();
  const key = (cx: number, cz: number): string => `${cx},${cz}`;
  for (const b of buildings) {
    const k = key(Math.floor(b.x / cell), Math.floor(b.z / cell));
    const list = grid.get(k);
    if (list) list.push(b);
    else grid.set(k, [b]);
  }
  return owners.map((o) => {
    const cx = Math.floor(o.x / cell);
    const cz = Math.floor(o.z / cell);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        for (const b of grid.get(key(cx + dx, cz + dz)) ?? []) {
          const d = Math.hypot(b.x - o.x, b.z - o.z);
          if (d < 0.5) continue;
          if (d - b.r - o.r < gap) return true;
        }
      }
    }
    return false;
  });
};
