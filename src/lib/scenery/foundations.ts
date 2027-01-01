/**
 * `terrain-heightmap` — masonry under the buildings on a slope: a house
 * stands level at the height of its middle, so on a hillside its downhill
 * side would hang in the air. A foundation from the kit reaches down from
 * the floor to the lowest ground under the walls.
 */
import { BUILT_IN_FOOTPRINT_LOOKUP } from './sceneryFootprints';
import type { Terrain } from './terrain';
import { onTerrain } from './terrainStanding';

export const FOUNDATION_MODEL = 'f56-foundation';
/** The kit's block, metres a side. */
const BLOCK_M = 10;
/** A gap under a wall smaller than this is left to the grass, metres. */
export const FOUNDATION_MIN_M = 0.3;
/** It reaches this far into the ground, metres. */
const FOOT_M = 0.5;
/** It stands this far out from the walls all round, metres. */
const LEDGE_M = 0.15;

/** The kit's buildings, their aprons and raised terraces; roof pieces, masts, trees, fences and what stands on water need none. */
const BUILDING_ID = /^(d-osm-(?!roof-)|s14-terrace-|d-(?!.*(roof-plant|tree|turbine|lock|reed|gantry))|b0[1236]-|g(01|07|09|10|11|13)-)/;

interface Placed {
  readonly position: readonly [number, number, number];
  readonly rotationY: number;
  readonly scale: number;
  readonly scaleXZ?: readonly [number, number];
}

export interface FoundationInstance {
  readonly position: [number, number, number];
  readonly rotationY: number;
  readonly scale: number;
  readonly scaleXZ: [number, number];
  readonly scaleY: number;
}

/** Foundations as instances of {@link FOUNDATION_MODEL}, scales against the model in metres; `groups` already stand on the terrain. */
export const foundationsOn = (
  groups: readonly { readonly id: string; readonly instances: readonly Placed[] }[],
  terrain: Pick<Terrain, 'groundHeightAt' | 'shoreAt'>,
  assetScale: number,
): FoundationInstance[] =>
  groups.flatMap(({ id, instances }) => {
    const footprint = BUILDING_ID.test(id) ? BUILT_IN_FOOTPRINT_LOOKUP(id) : null;
    if (!footprint) return [];
    return instances.flatMap((instance): FoundationInstance[] => {
      const [x, y, z] = instance.position;
      if (!onTerrain(terrain, x, z)) return [];
      const [kx, kz] = instance.scaleXZ ?? [instance.scale, instance.scale];
      const [sx, sz] = [kx / assetScale, kz / assetScale];
      const [cos, sin] = [Math.cos(instance.rotationY), Math.sin(instance.rotationY)];
      const world = (lx: number, lz: number): [number, number] => [x + lx * cos + lz * sin, z - lx * sin + lz * cos];
      const [cx, cz] = [footprint.centreX * sx, footprint.centreZ * sz];
      const [hx, hz] = [(footprint.extentX * sx) / 2 + LEDGE_M, (footprint.extentZ * sz) / 2 + LEDGE_M];
      let low = y;
      for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) low = Math.min(low, terrain.groundHeightAt(...world(cx + i * hx, cz + j * hz)));
      if (y - low < FOUNDATION_MIN_M) return [];
      const [px, pz] = world(cx, cz);
      return [{
        position: [px, low - FOOT_M, pz],
        rotationY: instance.rotationY,
        scale: 1,
        scaleXZ: [(2 * hx) / BLOCK_M, (2 * hz) / BLOCK_M],
        scaleY: (y - low + FOOT_M) / BLOCK_M,
      }];
    });
  });
