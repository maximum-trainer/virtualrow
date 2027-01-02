/**
 * `town-aprons` × `terrain-heightmap` — a town building's apron is paving at
 * the height of its floor. On a hillside the terrain stands the building level
 * at its middle and a foundation fills the gap under its downhill side
 * (`foundations.ts`); the apron, wider than the building, then hung over the
 * slope on a plinth of its own (half of Prague's, four in five on course 237).
 * Paving laid round a house is left out where the hill does not let it lie
 * level (`laidLevel`), so the apron goes there too, and the hill's grass comes
 * up to the wall. Pure.
 */
import { FOUNDATION_MIN_M } from './foundations';
import { BUILT_IN_FOOTPRINT_LOOKUP } from './sceneryFootprints';
import type { Terrain } from './terrain';
import { onTerrain } from './terrainStanding';
import { APRON_ID } from './townAprons';

interface Placed {
  readonly position: readonly [number, number, number];
  readonly rotationY: number;
  readonly scale: number;
  readonly scaleXZ?: readonly [number, number] | undefined;
}

/** How far the apron hangs over the lowest ground under it, metres (`groups` already stand on the terrain). */
const hangOf = (instance: Placed, terrain: Pick<Terrain, 'groundHeightAt'>, assetScale: number): number => {
  const footprint = BUILT_IN_FOOTPRINT_LOOKUP(APRON_ID);
  if (!footprint) return 0;
  const [x, y, z] = instance.position;
  const [kx, kz] = instance.scaleXZ ?? [instance.scale, instance.scale];
  const [sx, sz] = [kx / assetScale, kz / assetScale];
  const [cos, sin] = [Math.cos(instance.rotationY), Math.sin(instance.rotationY)];
  const [cx, cz] = [footprint.centreX * sx, footprint.centreZ * sz];
  const [hx, hz] = [(footprint.extentX * sx) / 2, (footprint.extentZ * sz) / 2];
  let low = y;
  for (const i of [-1, 0, 1]) {
    for (const j of [-1, 0, 1]) {
      const [lx, lz] = [cx + i * hx, cz + j * hz];
      low = Math.min(low, terrain.groundHeightAt(x + lx * cos + lz * sin, z - lx * sin + lz * cos));
    }
  }
  return y - low;
};

/** The kit groups without the aprons that would hang over the terrain as far as a foundation fills; a group left empty goes. */
export const apronsLyingLevel = <I extends Placed, G extends { readonly id: string; readonly instances: readonly I[] }>(
  groups: readonly G[],
  terrain: Pick<Terrain, 'groundHeightAt' | 'shoreAt'>,
  assetScale: number,
): G[] =>
  groups.flatMap((group) => {
    if (group.id !== APRON_ID) return [group];
    const instances = group.instances.filter((i) => !onTerrain(terrain, i.position[0], i.position[2]) || hangOf(i, terrain, assetScale) < FOUNDATION_MIN_M);
    return instances.length > 0 ? [{ ...group, instances }] : [];
  });
