import { describe, expect, it } from 'vitest';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';
import { isShownHill, offShownHills, onTerrain, poolsOnTerrain, standOnTerrain, standingHeight, TERRAIN_SINK_MAX_M } from '../terrainStanding';

/** Land rising half a metre a metre away from a river along x = 0, 20 m wide. */
const terrain = {
  groundHeightAt: (x: number) => Math.max(0, (Math.abs(x) - 70) * 0.5),
  shoreAt: (x: number) => ({ shoreM: Math.abs(x) - 10, progress: 0, side: 'left' as const, relief: 0 }),
};
const at = (x: number) => ({ position: [x, 1, 5] as [number, number, number], rotationY: 0, scale: 0.001 });

describe('poolsOnTerrain on a cliff', () => {
  it('drops the sprites on its face, each with its own metadata, and the pool with none left', () => {
    const cliffs = [{ x: 200, z: 5, yaw: 0, length: 30, depth: 8, base: 0, top: 20 }];
    const pools = [{ positions: Float32Array.from([200, 1, 5, 300, 1, 5]), metadata: Uint32Array.from([7, 8]) }, { positions: Float32Array.from([200, 1, 5]) }];
    const out = poolsOnTerrain(pools, { ...terrain, cliffs });
    expect(out).toHaveLength(1);
    expect(Array.from(out[0]!.positions)).toEqual([300, terrain.groundHeightAt(300), 5]);
    expect(Array.from(out[0]!.metadata!)).toEqual([8]);
  });
});

describe('isShownHill', () => {
  it('knows a venue’s ridge beside the real one, and no pier or arch of its', () => {
    expect(isShownHill('r-13-prygl-wooded-ridge', 40, 0, terrain)).toBe(true);
    expect(isShownHill('r-13-prygl-wooded-ridge', 40, 0, { groundHeightAt: () => 2 })).toBe(false);
    expect(isShownHill('r-13-prygl-passenger-pier', 40, 0, terrain)).toBe(false);
    expect(isShownHill('r-1-route-9-arch-bridge', 40, 0, terrain)).toBe(false);
  });
});

describe('standOnTerrain', () => {
  it('stands a tree beyond the bank on the drawn ground, within half a metre', () => {
    const [group] = standOnTerrain([{ id: 'e01-oak-broad', instances: [at(200)] }], terrain, 0.001);
    const y = group!.instances[0]!.position[1];
    expect(Math.abs(y - terrain.groundHeightAt(200))).toBeLessThanOrEqual(0.5);
    expect(y).toBeLessThanOrEqual(terrain.groundHeightAt(200));
  });

  it('leaves the bank strip, bridges and the horizon silhouettes alone', () => {
    const groups = [
      { id: 'e01-oak-broad', instances: [at(40)] },
      { id: 'c01-bridge-arch-masonry', instances: [at(200)] },
      { id: 'm-01@far', instances: [at(4000)] },
    ];
    for (const g of standOnTerrain(groups, terrain, 0.001)) expect(g.instances[0]!.position[1]).toBe(1);
    expect(onTerrain(terrain, 40, 0)).toBe(false);
  });

  it('stands what is on a steep shore on the mesh, however near the water', () => {
    const steep = { ...terrain, groundHeightAt: (x: number) => (Math.abs(x) - 10) * 0.6 };
    expect(onTerrain(steep, 40, 0)).toBe(true);
    expect(onTerrain(steep, 5, 0)).toBe(false);
    expect(standOnTerrain([{ id: 'e01-oak-broad', instances: [at(40)] }], steep, 0.001)[0]!.instances[0]!.position[1]).toBeGreaterThan(17);
  });

  it('lets a wide model into a slope by no more than the limit', () => {
    expect(standingHeight(terrain, 200, 0, 0)).toBe(65);
    expect(standingHeight(terrain, 200, 0, 0.4)).toBeCloseTo(64.8);
    expect(standingHeight(terrain, 200, 0, 30)).toBeCloseTo(65 - TERRAIN_SINK_MAX_M);
  });

  it('leans a car or a hedge along the slope, its wheels on the ground at both ends', () => {
    // The land climbs half a metre a metre towards +x; turned half round, the car points down it.
    for (const [rotationY, climb] of [[0, 0.5], [Math.PI, -0.5], [Math.PI / 2, 0]] as const) {
      const [group] = standOnTerrain([{ id: 's01-car-hatch-silver', instances: [{ ...at(200), rotationY }] }], terrain, 0.001);
      const car: { position: number[]; climb?: number } = group!.instances[0]!;
      expect(car.climb).toBeCloseTo(climb);
      expect(terrain.groundHeightAt(200) - car.position[1]!).toBeLessThan(0.3);
    }
    expect(standOnTerrain([{ id: 'e01-oak-broad', instances: [at(200)] }], terrain, 0.001)[0]!.instances[0]).not.toHaveProperty('climb');
  });

  it('takes a roof piece or a terrace up the slope with its building', () => {
    const house = { ...at(200), scaleXZ: [0.001, 0.001] as [number, number] };
    const radius = BUILT_IN_FOOTPRINT_LOOKUP('d-osm-apartments-large')!.radius;
    const plant = { ...at(206), standsOn: { x: 200, z: 5, radius, overM: 27 } };
    const [houses, plants] = standOnTerrain([{ id: 'd-osm-apartments-large', instances: [house] }, { id: 'd-osm-roof-plant-a', instances: [plant] }], terrain, 0.001);
    expect(plants!.instances[0]!.position[1] - houses!.instances[0]!.position[1]).toBeCloseTo(27);
    // On the bank strip both keep the height the layout gave them.
    const low = { ...at(40), standsOn: { x: 40, z: 5, radius, overM: 27 } };
    expect(standOnTerrain([{ id: 'd-osm-roof-plant-a', instances: [low] }], terrain, 0.001)[0]!.instances[0]!.position[1]).toBe(1);
  });

  it('drops the horizon silhouettes only where the land is drawn out there', () => {
    const groups = [{ id: 'm-01@far', instances: [at(4000), at(9000)] }, { id: 'e01-oak-broad', instances: [at(200)] }];
    const land = (reachM: number) => ({ mesh: { reachM }, meshHeightAt: (x: number) => (x < 5000 ? 100 : null) });
    expect(offShownHills(groups, land(1700))).toEqual(groups);
    expect(offShownHills(groups, land(5000)).map((g) => g.instances.map((i) => i.position[0]))).toEqual([[9000], [200]]);
  });

  it('lifts sprite pools too, in a copy', () => {
    const pool = { positions: new Float32Array([200, 0, 0, 30, 0.5, 0]) };
    const [lifted] = poolsOnTerrain([pool], terrain);
    expect([...lifted!.positions]).toEqual([200, 65, 0, 30, 0.5, 0]);
    expect(pool.positions[1]).toBe(0);
  });
});
