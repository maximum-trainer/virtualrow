/**
 * `terrain-heightmap` — everything the layout placed beyond the bank stood on
 * the terrain's drawn ground instead of the flat land the layouts assume.
 */
import { GROUND_HAZE_END_M } from '../renderer/plan/groundPlane';
import { BRIDGE_SPANS } from './bridgeSpans.generated';
import { faceTest } from './cliffs';
import { silhouetteRowOf } from './distantSilhouettes';
import { BUILT_IN_FOOTPRINT_LOOKUP } from './sceneryFootprints';
import { BANK_JOIN_METRES, type Terrain } from './terrain';
import { BANK_STRIP_METRES } from './bankFooting';
import { bankSurfaceY } from './terrainShore';

/** A model on a slope is let into the ground at most this far, so its low side does not hang in the air, metres. */
export const TERRAIN_SINK_MAX_M = 0.45;

type Ground = Pick<Terrain, 'groundHeightAt' | 'shoreAt' | 'onYard'>;

/** What a piece on a building stands on: the building's centre and reach, and metres over its foot. */
export interface StandsOn {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly overM: number;
}

interface Standing {
  readonly position: [number, number, number];
  readonly rotationY: number;
  readonly scale: number;
  readonly scaleXZ?: [number, number];
  /** A roof piece, or a terrace: it goes up the slope with its building. */
  readonly standsOn?: StandsOn;
}

/** Whether (x, z) is where the terrain, not the bank strip alone, is the ground. */
export const onTerrain = (terrain: Ground, x: number, z: number): boolean => {
  const beside = terrain.shoreAt(x, z);
  return beside.shoreM > BANK_STRIP_METRES - BANK_JOIN_METRES || (beside.shoreM > 0 && terrain.groundHeightAt(x, z) > bankSurfaceY(beside) + 0.05);
};

/** The height a model reaching `radius` metres from (x, z) stands at. */
export const standingHeight = (terrain: Pick<Terrain, 'groundHeightAt' | 'onYard'>, x: number, z: number, radius: number): number => {
  const middle = terrain.groundHeightAt(x, z);
  if (terrain.onYard?.(x, z)) return middle;
  let low = middle;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) low = Math.min(low, terrain.groundHeightAt(x + dx * radius, z + dz * radius));
  return Math.max(low, middle - TERRAIN_SINK_MAX_M);
};

/** Cars, hedges, fences and benches lie along the ground: they lean with it along their own length, a tile's end meeting the next. */
const LIES_ALONG = /^(s\d\d-(car|van)-|s15-shrub-|f5[1-4]-garden-|f37-park-bench)/;
/** …but no more than this, metres a metre. */
export const LEAN_MAX = 0.6;
/** What leans is let into a slope across it by this much of its reach only. */
const LEANING_REACH_M = 0.5;

/** Metres a model turned by `rotationY` climbs for each metre along its own x, over `half` metres either way. */
export const leanAlong = (terrain: Pick<Ground, 'groundHeightAt'>, x: number, z: number, rotationY: number, half: number): number => {
  const [dx, dz] = [Math.cos(rotationY) * half, -Math.sin(rotationY) * half];
  const rise = (terrain.groundHeightAt(x + dx, z + dz) - terrain.groundHeightAt(x - dx, z - dz)) / (2 * half);
  return Math.max(-LEAN_MAX, Math.min(LEAN_MAX, rise));
};

/** The kit groups with every model beyond the bank on the terrain. Bridges and the horizon's silhouettes keep their own height. */
export const standOnTerrain = <I extends Standing, G extends { readonly id: string; instances: I[] }>(
  groups: readonly G[],
  terrain: Ground,
  assetScale: number,
): G[] =>
  groups.map((group) => {
    if (group.id in BRIDGE_SPANS || silhouetteRowOf(group.id) !== null) return group;
    const footprint = BUILT_IN_FOOTPRINT_LOOKUP(group.id)?.radius ?? 1;
    return {
      ...group,
      instances: group.instances.map((instance) => {
        const [x, , z] = instance.position;
        const under = instance.standsOn;
        if (!onTerrain(terrain, under?.x ?? x, under?.z ?? z)) return instance;
        if (under) return { ...instance, position: [x, standingHeight(terrain, under.x, under.z, under.radius) + under.overM, z] satisfies [number, number, number] };
        const radius = (footprint * Math.max(...(instance.scaleXZ ?? [instance.scale]))) / assetScale;
        const leans = LIES_ALONG.test(group.id) && radius > 0;
        const position: [number, number, number] = [x, standingHeight(terrain, x, z, leans ? Math.min(radius, LEANING_REACH_M) : radius), z];
        return leans ? { ...instance, position, climb: leanAlong(terrain, x, z, instance.rotationY, radius) } : { ...instance, position };
      }),
    };
  });

/**
 * The kit groups without the horizon's silhouettes where the land itself is
 * drawn that far out. Within the ground's own haze they stay: there the mesh
 * is gone before it reaches them.
 */
export const offShownHills = <I extends Standing, G extends { readonly id: string; instances: I[] }>(
  groups: readonly G[],
  terrain: Pick<Terrain, 'meshHeightAt'> & { readonly mesh: Pick<Terrain['mesh'], 'reachM'> },
): G[] =>
  terrain.mesh.reachM <= GROUND_HAZE_END_M
    ? [...groups]
    : groups.flatMap((group) => {
        if (silhouetteRowOf(group.id) === null) return [group];
        const instances = group.instances.filter((i) => terrain.meshHeightAt(i.position[0], i.position[2]) === null);
        return instances.length > 0 ? [{ ...group, instances }] : [];
      });

/** The venue models made to stand for a hill of the place itself. */
const HILL_STAND_IN = /^r-.*-(ridge|bluff|hill|hillside)$/;
/** The land shows that hill where it rises this far over the water, within this of the model, metres. */
const HILL_SHOWN_M = 5;
const HILL_NEAR_M = 150;

/** Whether a venue model at (x, z) stands for a hill the land itself shows there. */
export const isShownHill = (id: string, x: number, z: number, terrain: Pick<Terrain, 'groundHeightAt'>): boolean =>
  HILL_STAND_IN.test(id) &&
  [0.33, 0.66, 1].some((r) => Array.from({ length: 12 }, (_, k) => (k * Math.PI) / 6).some((a) =>
    terrain.groundHeightAt(x + Math.cos(a) * r * HILL_NEAR_M, z + Math.sin(a) * r * HILL_NEAR_M) > HILL_SHOWN_M));

/** Sprite pools (x, y, z triples) beyond the bank on the terrain, without what would stand in a cliff's face. */
export const poolsOnTerrain = <P extends { readonly positions: Float32Array; readonly metadata?: Uint32Array }>(
  pools: readonly P[],
  terrain: Ground & Partial<Pick<Terrain, 'cliffs'>>,
): P[] => {
  const onFace = terrain.cliffs?.length ? faceTest(terrain.cliffs) : () => false;
  return pools.flatMap((pool) => {
    const stays = (_: unknown, i: number): boolean => !onFace(pool.positions[i * 3]!, pool.positions[i * 3 + 2]!, 0);
    const kept = Array.from({ length: pool.positions.length / 3 }, (_, i) => i).filter(stays);
    if (kept.length === 0 && pool.positions.length > 0) return [];
    const positions = Float32Array.from(kept.flatMap((i) => [...pool.positions.subarray(i * 3, i * 3 + 3)]));
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i]!;
      const z = positions[i + 2]!;
      if (onTerrain(terrain, x, z)) positions[i + 1] = terrain.groundHeightAt(x, z);
    }
    return { ...pool, positions, ...(pool.metadata ? { metadata: pool.metadata.filter(stays) } : {}) };
  });
};
