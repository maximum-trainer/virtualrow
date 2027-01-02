/**
 * `trees-clear-buildings` — no kit tree stands inside a building.
 *
 * Bank, park, woodland and floor trees are placed without looking at the
 * map's buildings, so on a dense street a tree could grow through a block's
 * roof (more often since `footprint-fit` draws each block over its real
 * outline). This drops the trees whose trunk stands inside a building's box,
 * widened by `TREE_WALL_MARGIN_M` so a trunk is not set in the wall. A crown
 * may still reach over the eaves, as a street tree's does.
 */

/** A building's footprint box: centre, half sides, yaw of `halfWidth` against +X. */
export interface TreeClearBox {
  readonly x: number;
  readonly z: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
  readonly yaw?: number | undefined;
}

/**
 * Every tier-e kit plant: the species of every region (not only the base
 * set the landform lift knows), autumn and bare forms, woodland blocks, reeds.
 */
export const isKitPlant = (id: string): boolean => /^e\d\d-/.test(id);

/** How far outside a wall a trunk must stand (m). */
export const TREE_WALL_MARGIN_M = 1;

const CELL_M = 32;
const key = (i: number, j: number): string => `${i},${j}`;

/**
 * A test for whether a trunk at (x, z) stands inside one of `boxes`
 * (widened by `margin`). Boxes are bucketed on a grid once.
 */
export const insideAnyBuilding = (boxes: readonly TreeClearBox[], margin = TREE_WALL_MARGIN_M): ((x: number, z: number) => boolean) => {
  const grid = new Map<string, TreeClearBox[]>();
  for (const b of boxes) {
    const r = Math.hypot(b.halfWidth, b.halfDepth) + margin;
    for (let i = Math.floor((b.x - r) / CELL_M); i <= Math.floor((b.x + r) / CELL_M); i += 1) {
      for (let j = Math.floor((b.z - r) / CELL_M); j <= Math.floor((b.z + r) / CELL_M); j += 1) {
        const k = key(i, j);
        const cell = grid.get(k);
        if (cell) cell.push(b);
        else grid.set(k, [b]);
      }
    }
  }
  return (x, z) => {
    const cell = grid.get(key(Math.floor(x / CELL_M), Math.floor(z / CELL_M)));
    if (!cell) return false;
    return cell.some((b) => {
      const yaw = b.yaw ?? 0;
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      const dx = x - b.x;
      const dz = z - b.z;
      return Math.abs(dx * c + dz * s) <= b.halfWidth + margin && Math.abs(-dx * s + dz * c) <= b.halfDepth + margin;
    });
  };
};

/**
 * The instance groups without the plants (`isTree` ids) standing inside a
 * building, and how many were dropped. Other groups pass through.
 */
export const clearTreesFromBuildings = <G extends { readonly id: string; readonly instances: readonly { readonly position: readonly [number, number, number] }[] }>(
  groups: readonly G[],
  boxes: readonly TreeClearBox[],
  isTree: (id: string) => boolean = isKitPlant,
): { groups: G[]; removed: number } => {
  if (boxes.length === 0) return { groups: groups.slice(), removed: 0 };
  const inside = insideAnyBuilding(boxes);
  let removed = 0;
  const out = groups.map((g) => {
    if (!isTree(g.id)) return g;
    const kept = g.instances.filter((t) => !inside(t.position[0], t.position[2]));
    removed += g.instances.length - kept.length;
    return kept.length === g.instances.length ? g : { ...g, instances: kept };
  });
  return { groups: out, removed };
};
